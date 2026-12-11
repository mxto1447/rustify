use axum::{
    body::Body,
    extract::{Path as AxumPath, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, RwLock};
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone, Default)]
pub struct MediaServerState {
    pub wallpaper_folders: Arc<RwLock<HashMap<String, PathBuf>>>,
}

#[derive(Deserialize)]
struct FileQuery {
    path: String,
}

#[derive(Deserialize, Default)]
struct LiveFrameQuery {
    blur: Option<u32>,
    etag: Option<String>,
}

const STREAM_CHUNK_SIZE: usize = 32 * 1024; // 32 KB streaming chunks -> near-zero RAM footprint

pub async fn start_media_server(state: MediaServerState) -> Result<u16, String> {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any)
        .expose_headers(Any);

    let app = Router::new()
        .route("/file", get(serve_local_file))
        .route("/web-wallpaper/{id}/{*rel}", get(serve_web_wallpaper_file))
        .route("/live-wallpaper/frame", get(serve_live_frame))
        .route("/ytm-stream/{video_id}", get(serve_ytm_stream))
        .route("/ytm-embed", get(serve_ytm_embed))
        .layer(cors)
        .with_state(state);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("No se pudo iniciar servidor multimedia local: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();

    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    Ok(port)
}

async fn serve_live_frame(
    Query(q): Query<LiveFrameQuery>,
    headers: HeaderMap,
) -> Response {
    if !crate::perf::is_window_visible() {
        return StatusCode::NO_CONTENT.into_response();
    }

    let blur = q.blur.unwrap_or(14);
    let max_width = if blur >= 8 {
        320
    } else if blur >= 3 {
        420
    } else {
        640
    };
    let if_none_match = q.etag.or_else(|| {
        headers
            .get(header::IF_NONE_MATCH)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string())
    });

    let outcome = tokio::task::spawn_blocking(move || {
        crate::live_capture::capture_wallpaper_frame(max_width, blur, if_none_match.as_deref())
    })
    .await
    .unwrap_or(crate::live_capture::LiveFrameOutcome::Empty);

    match outcome {
        crate::live_capture::LiveFrameOutcome::Frame { bytes, etag } => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "image/jpeg")
            .header(header::CACHE_CONTROL, "no-store, no-cache, must-revalidate")
            .header(header::ETAG, etag)
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "etag")
            .body(Body::from(bytes))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        crate::live_capture::LiveFrameOutcome::Unchanged { etag } => Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, etag)
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "etag")
            .body(Body::empty())
            .unwrap_or_else(|_| StatusCode::NOT_MODIFIED.into_response()),
        crate::live_capture::LiveFrameOutcome::Empty => StatusCode::NO_CONTENT.into_response(),
    }
}

async fn serve_local_file(Query(q): Query<FileQuery>, headers: HeaderMap) -> Response {
    let path = PathBuf::from(&q.path);
    stream_file_with_range(&path, &headers).await
}

fn compute_upstream_range(client_range: Option<&str>, content_length: Option<u64>) -> Option<String> {
    const WINDOW_BYTES: u64 = 1024 * 1024;
    if let Some(raw) = client_range {
        if let Some(spec) = raw.strip_prefix("bytes=") {
            let parts: Vec<&str> = spec.split('-').collect();
            if parts.len() == 2 {
                if let Ok(start) = parts[0].trim().parse::<u64>() {
                    if !parts[1].trim().is_empty() {
                        return Some(raw.to_string());
                    }
                    if let Some(total) = content_length.filter(|&t| t > start) {
                        let end = (start + WINDOW_BYTES - 1).min(total - 1);
                        return Some(format!("bytes={}-{}", start, end));
                    }
                    return Some(raw.to_string());
                }
            }
        }
        return Some(raw.to_string());
    }
    None
}

async fn serve_ytm_stream(
    AxumPath(video_id): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let client_range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    for attempt in 0..2 {
        let Ok(resolved) = crate::youtube_music::resolve_audio_stream(&video_id).await else {
            return StatusCode::BAD_GATEWAY.into_response();
        };

        let mut req = crate::youtube_music::ytm_stream_client()
            .get(&resolved.url)
            .header("User-Agent", &resolved.user_agent);

        if let Some(range) = compute_upstream_range(client_range.as_deref(), resolved.content_length) {
            req = req.header(header::RANGE, range);
        }

        let Ok(upstream) = req.send().await else {
            if attempt == 0 {
                crate::youtube_music::invalidate_stream_cache(&video_id).await;
                continue;
            }
            return StatusCode::BAD_GATEWAY.into_response();
        };

        let code = upstream.status().as_u16();
        if (code == 403 || code == 410) && attempt == 0 {
            crate::youtube_music::invalidate_stream_cache(&video_id).await;
            continue;
        }

        let status = StatusCode::from_u16(code).unwrap_or(StatusCode::OK);
        let mut builder = Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, &resolved.mime_type)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CACHE_CONTROL, "no-store");

        if let Some(len) = upstream.headers().get(header::CONTENT_LENGTH) {
            builder = builder.header(header::CONTENT_LENGTH, len);
        }
        if let Some(cr) = upstream.headers().get(header::CONTENT_RANGE) {
            builder = builder.header(header::CONTENT_RANGE, cr);
        }

        let stream = futures_util::stream::unfold(upstream, |mut resp| async move {
            match resp.chunk().await {
                Ok(Some(chunk)) => Some((Ok::<_, std::io::Error>(chunk), resp)),
                _ => None,
            }
        });

        return builder
            .body(Body::from_stream(stream))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    StatusCode::BAD_GATEWAY.into_response()
}

const YTM_EMBED_HTML: &str = r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="referrer" content="strict-origin-when-cross-origin" />
  <style>
    html, body, #player { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
  </style>
</head>
<body>
  <div id="player"></div>
  <script>
    let player = null;
    let ready = false;
    let pendingLoad = null;
    let pendingVolume = 80;
    let pendingRate = 1;

    function postEvt(payload) {
      try {
        window.parent.postMessage(Object.assign({ type: "ytm-evt" }, payload), "*");
      } catch (_) {}
    }

    function onYouTubeIframeAPIReady() {
      player = new YT.Player("player", {
        width: "100%",
        height: "100%",
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          enablejsapi: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          origin: window.location.origin,
        },
        events: {
          onReady: function () {
            ready = true;
            try {
              player.setVolume(pendingVolume);
              player.setPlaybackRate(pendingRate);
            } catch (_) {}
            postEvt({ event: "ready" });
            if (pendingLoad) {
              const vid = pendingLoad;
              pendingLoad = null;
              player.loadVideoById(vid);
              player.playVideo();
            }
          },
          onStateChange: function (ev) {
            postEvt({
              event: "state",
              state: ev.data,
              currentTime: player && player.getCurrentTime ? player.getCurrentTime() : 0,
              duration: player && player.getDuration ? player.getDuration() : 0,
            });
          },
          onError: function (ev) {
            postEvt({ event: "error", code: ev.data });
          },
        },
      });
    }

    window.onYouTubeIframeAPIReady = onYouTubeIframeAPIReady;

    window.addEventListener("message", function (ev) {
      const msg = ev.data;
      if (!msg || msg.type !== "ytm-cmd") return;
      if (msg.action === "volume") {
        pendingVolume = msg.value;
        if (ready && player) try { player.setVolume(msg.value); } catch (_) {}
        return;
      }
      if (msg.action === "rate") {
        pendingRate = msg.value;
        if (ready && player) try { player.setPlaybackRate(msg.value); } catch (_) {}
        return;
      }
      if (msg.action === "load") {
        if (!ready || !player) {
          pendingLoad = msg.videoId;
        } else {
          player.setVolume(pendingVolume);
          player.setPlaybackRate(pendingRate);
          player.loadVideoById(msg.videoId);
          player.playVideo();
        }
        return;
      }
      if (!ready || !player) return;
      try {
        if (msg.action === "play") player.playVideo();
        else if (msg.action === "pause") player.pauseVideo();
        else if (msg.action === "stop") player.stopVideo();
        else if (msg.action === "seek") player.seekTo(msg.seconds, true);
      } catch (_) {}
    });

    setInterval(function () {
      if (!ready || !player || !player.getPlayerState) return;
      const st = player.getPlayerState();
      if (st === 1 || st === 3) {
        postEvt({
          event: "time",
          state: st,
          currentTime: player.getCurrentTime ? player.getCurrentTime() : 0,
          duration: player.getDuration ? player.getDuration() : 0,
        });
      }
    }, 250);
  </script>
  <script src="https://www.youtube.com/iframe_api"></script>
</body>
</html>
"#;

async fn serve_ytm_embed() -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(YTM_EMBED_HTML))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn serve_web_wallpaper_file(
    State(state): State<MediaServerState>,
    AxumPath((id, rel)): AxumPath<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let folder = {
        let map = state.wallpaper_folders.read().ok();
        map.and_then(|m| m.get(&id).cloned())
    };

    let Some(base_dir) = folder else {
        return StatusCode::NOT_FOUND.into_response();
    };

    // Sanitize relative path against traversal
    let rel_path = Path::new(&rel);
    let mut clean = PathBuf::new();
    for comp in rel_path.components() {
        match comp {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => {}
            _ => return StatusCode::FORBIDDEN.into_response(),
        }
    }

    let full_path = base_dir.join(clean);
    stream_file_with_range(&full_path, &headers).await
}

fn bounded_file_stream(file: File, remaining: u64) -> Body {
    let stream = futures_util::stream::unfold(
        (file, remaining, vec![0u8; STREAM_CHUNK_SIZE]),
        |(mut file, mut rem, mut buf)| async move {
            if rem == 0 {
                return None;
            }
            let to_read = (rem as usize).min(buf.len());
            match file.read(&mut buf[..to_read]).await {
                Ok(0) | Err(_) => None,
                Ok(n) => {
                    rem = rem.saturating_sub(n as u64);
                    let chunk = buf[..n].to_vec();
                    Some((Ok::<Vec<u8>, std::io::Error>(chunk), (file, rem, buf)))
                }
            }
        },
    );
    Body::from_stream(stream)
}

async fn stream_file_with_range(path: &Path, headers: &HeaderMap) -> Response {
    if !path.exists() || !path.is_file() {
        return StatusCode::NOT_FOUND.into_response();
    }

    let Ok(mut file) = File::open(path).await else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(meta) = file.metadata().await else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };

    let file_size = meta.len();
    let mime = mime_guess::from_path(path)
        .first_or_octet_stream()
        .to_string();

    if let Some(range_val) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some(spec) = range_val.strip_prefix("bytes=") {
            let parts: Vec<&str> = spec.split('-').collect();
            if parts.len() == 2 {
                let start: u64 = parts[0].parse().unwrap_or(0);
                let max_chunk: u64 = 1024 * 1024; // 1 MB window streamed in 32 KB chunks
                let requested_end: u64 = if parts[1].is_empty() {
                    (start + max_chunk).min(file_size.saturating_sub(1))
                } else {
                    parts[1]
                        .parse::<u64>()
                        .unwrap_or(file_size.saturating_sub(1))
                        .min(file_size.saturating_sub(1))
                };

                if start < file_size && start <= requested_end {
                    let length = requested_end - start + 1;
                    if file.seek(std::io::SeekFrom::Start(start)).await.is_ok() {
                        return Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header(header::CONTENT_TYPE, mime)
                            .header(header::ACCEPT_RANGES, "bytes")
                            .header(header::CONTENT_LENGTH, length.to_string())
                            .header(
                                header::CONTENT_RANGE,
                                format!("bytes {}-{}/{}", start, requested_end, file_size),
                            )
                            .header(header::CACHE_CONTROL, "public, max-age=3600")
                            .body(bounded_file_stream(file, length))
                            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
                    }
                }
            }
        }
    }

    // Stream full response in 32 KB chunks instead of loading entire files into RAM
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, file_size.to_string())
        .header(header::CACHE_CONTROL, "public, max-age=3600")
        .body(bounded_file_stream(file, file_size))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[cfg(test)]
mod tests {
    use super::{compute_upstream_range, serve_ytm_embed};
    use axum::http::{header, StatusCode};

    #[test]
    fn compute_upstream_range_respects_missing_and_open_ranges() {
        assert_eq!(compute_upstream_range(None, Some(2_500_000)), None);
        assert_eq!(
            compute_upstream_range(Some("bytes=0-"), Some(2_500_000)),
            Some("bytes=0-1048575".to_string())
        );
        assert_eq!(
            compute_upstream_range(Some("bytes=2000000-"), Some(2_500_000)),
            Some("bytes=2000000-2499999".to_string())
        );
        assert_eq!(
            compute_upstream_range(Some("bytes=0-65535"), Some(2_500_000)),
            Some("bytes=0-65535".to_string())
        );
    }

    #[tokio::test]
    async fn ytm_embed_html_contains_iframe_api() {
        let resp = serve_ytm_embed().await;
        assert_eq!(resp.status(), StatusCode::OK);
        let ct = resp
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        assert!(ct.contains("text/html"));
        let bytes = axum::body::to_bytes(resp.into_body(), 64 * 1024)
            .await
            .unwrap();
        let html = String::from_utf8(bytes.to_vec()).unwrap();
        assert!(html.contains("https://www.youtube.com/iframe_api"));
    }
}
