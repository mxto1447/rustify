use crate::config;
use crate::models::{AppSettings, WallpaperItem};
use axum::{
    body::Body,
    extract::{Path as AxumPath, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, RwLock};
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tower_http::cors::{AllowOrigin, Any, CorsLayer};

#[derive(Clone, Default)]
pub struct ProviderCreds {
    pub subsonic_url: String,
    pub subsonic_user: String,
    pub subsonic_password: String,
    pub jellyfin_url: String,
    pub jellyfin_api_key: String,
}

#[derive(Clone)]
pub struct MediaServerState {
    pub auth_token: Arc<String>,
    pub wallpaper_folders: Arc<RwLock<HashMap<String, PathBuf>>>,
    pub allowed_roots: Arc<RwLock<Vec<PathBuf>>>,
    pub allowed_files: Arc<RwLock<Vec<PathBuf>>>,
    pub provider_creds: Arc<RwLock<ProviderCreds>>,
}

impl Default for MediaServerState {
    fn default() -> Self {
        let mut bytes = [0u8; 24];
        rand::thread_rng().fill_bytes(&mut bytes);
        Self {
            auth_token: Arc::new(URL_SAFE_NO_PAD.encode(bytes)),
            wallpaper_folders: Arc::new(RwLock::new(HashMap::new())),
            allowed_roots: Arc::new(RwLock::new(Vec::new())),
            allowed_files: Arc::new(RwLock::new(Vec::new())),
            provider_creds: Arc::new(RwLock::new(ProviderCreds::default())),
        }
    }
}

fn canonical_or_clean(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

impl MediaServerState {
    pub fn sync_allowed_paths(&self, settings: &AppSettings, wallpaper_items: &[WallpaperItem]) {
        let mut roots: Vec<PathBuf> = Vec::new();
        let mut files: Vec<PathBuf> = Vec::new();

        roots.push(canonical_or_clean(&config::local_covers_dir()));

        for dir_str in &settings.local_music_dirs {
            let trimmed = dir_str.trim();
            if !trimmed.is_empty() {
                roots.push(canonical_or_clean(Path::new(trimmed)));
            }
        }

        if let Some(ref custom) = settings.wallpaper.custom_file_path {
            let trimmed = custom.trim();
            if !trimmed.is_empty() {
                files.push(canonical_or_clean(Path::new(trimmed)));
            }
        }

        if let Ok(mut map) = self.wallpaper_folders.write() {
            if !wallpaper_items.is_empty() {
                map.clear();
                map.reserve(wallpaper_items.len());
                for item in wallpaper_items {
                    let folder = PathBuf::from(&item.folder_path);
                    map.insert(item.id.clone(), folder.clone());
                    roots.push(canonical_or_clean(&folder));
                    if let Some(ref p) = item.preview_path {
                        files.push(canonical_or_clean(Path::new(p)));
                    }
                    if let Some(ref p) = item.animated_preview_path {
                        files.push(canonical_or_clean(Path::new(p)));
                    }
                }
            } else {
                for folder in map.values() {
                    roots.push(canonical_or_clean(folder));
                }
            }
        }

        if let Ok(mut guard) = self.allowed_roots.write() {
            *guard = roots;
        }
        if let Ok(mut guard) = self.allowed_files.write() {
            *guard = files;
        }
        if let Ok(mut guard) = self.provider_creds.write() {
            guard.subsonic_url = settings.subsonic_url.clone();
            guard.subsonic_user = settings.subsonic_user.clone();
            guard.subsonic_password = settings.subsonic_password.clone();
            guard.jellyfin_url = settings.jellyfin_url.clone();
            guard.jellyfin_api_key = settings.jellyfin_api_key.clone();
        }
    }

    pub fn is_authorized(&self, query_token: Option<&str>, headers: &HeaderMap) -> bool {
        let header_tok = headers
            .get("x-rustify-token")
            .and_then(|v| v.to_str().ok())
            .map(str::trim);
        let provided = query_token.map(str::trim).or(header_tok);
        matches!(provided, Some(tok) if tok == self.auth_token.as_str())
    }

    pub fn is_path_allowed(&self, path: &Path) -> bool {
        let Ok(canon) = std::fs::canonicalize(path) else {
            return false;
        };
        if let Ok(roots) = self.allowed_roots.read() {
            if roots.iter().any(|root| canon.starts_with(root)) {
                return true;
            }
        }
        if let Ok(files) = self.allowed_files.read() {
            if files.iter().any(|allowed| *allowed == canon) {
                return true;
            }
        }
        if let Ok(folders) = self.wallpaper_folders.read() {
            for folder in folders.values() {
                if let Ok(canon_folder) = std::fs::canonicalize(folder) {
                    if canon.starts_with(&canon_folder) {
                        return true;
                    }
                }
            }
        }
        false
    }
}

#[derive(Deserialize)]
struct FileQuery {
    path: String,
    token: Option<String>,
}

#[derive(Deserialize, Default)]
struct LiveFrameQuery {
    blur: Option<u32>,
    etag: Option<String>,
    token: Option<String>,
}

#[derive(Deserialize, Default)]
struct TokenQuery {
    token: Option<String>,
}

#[derive(Deserialize)]
struct RadioStreamQuery {
    url: String,
    token: Option<String>,
}

const STREAM_CHUNK_SIZE: usize = 32 * 1024; // 32 KB streaming chunks -> near-zero RAM footprint

fn is_allowed_origin(origin: &HeaderValue) -> bool {
    let Ok(raw) = origin.to_str() else {
        return false;
    };
    let lower = raw.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "http://tauri.localhost"
            | "https://tauri.localhost"
            | "tauri://localhost"
            | "http://localhost:1420"
            | "http://127.0.0.1:1420"
    ) || lower.starts_with("http://127.0.0.1:")
}

pub async fn start_media_server(state: MediaServerState) -> Result<u16, String> {
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin, _| is_allowed_origin(origin)))
        .allow_methods(Any)
        .allow_headers(Any)
        .expose_headers(Any);

    let app = Router::new()
        .route("/file", get(serve_local_file))
        .route("/web-wallpaper/{id}/{*rel}", get(serve_web_wallpaper_file))
        .route("/live-wallpaper/frame", get(serve_live_frame))
        .route("/ytm-stream/{video_id}", get(serve_ytm_stream))
        .route("/provider-stream/subsonic/{song_id}", get(serve_subsonic_stream))
        .route("/provider-stream/jellyfin/{item_id}", get(serve_jellyfin_stream))
        .route("/provider-stream/radio", get(serve_radio_stream))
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
    State(state): State<MediaServerState>,
    Query(q): Query<LiveFrameQuery>,
    headers: HeaderMap,
) -> Response {
    if !state.is_authorized(q.token.as_deref(), &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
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

async fn serve_local_file(
    State(state): State<MediaServerState>,
    Query(q): Query<FileQuery>,
    headers: HeaderMap,
) -> Response {
    if !state.is_authorized(q.token.as_deref(), &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let path = PathBuf::from(&q.path);
    if !state.is_path_allowed(&path) {
        return StatusCode::FORBIDDEN.into_response();
    }
    stream_file_with_range(&path, &headers).await
}

fn parse_byte_range(raw: &str, total: u64) -> Option<(u64, u64)> {
    let spec = raw.trim().strip_prefix("bytes=")?;
    let (start_s, end_s) = spec.split_once('-')?;
    let start_s = start_s.trim();
    let end_s = end_s.trim();
    if total == 0 {
        return None;
    }
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

async fn serve_ytm_stream(
    State(state): State<MediaServerState>,
    AxumPath(video_id): AxumPath<String>,
    Query(q): Query<TokenQuery>,
    headers: HeaderMap,
) -> Response {
    if !state.is_authorized(q.token.as_deref(), &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }

    let client_range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let spool = crate::youtube_music::get_or_start_spool(&video_id);

    // Wait until initial metadata & first bytes arrive (0ms if prefetched/cached!)
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(15);
    loop {
        let notified = spool.notify.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();

        let ready = spool
            .state
            .lock()
            .map(|s| s.ready || s.done || s.error.is_some())
            .unwrap_or(true);
        if ready {
            break;
        }
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return StatusCode::GATEWAY_TIMEOUT.into_response();
        }
        let _ = tokio::time::timeout(deadline - now, notified).await;
    }

    let (mime_type, codec_label, total_len, buffered_len, done, err, resolved) = {
        let Ok(st) = spool.state.lock() else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        (
            st.mime_type.clone(),
            st.codec_label.clone(),
            st.total_len,
            st.data.len() as u64,
            st.done,
            st.error.clone(),
            st.resolved.clone(),
        )
    };

    if buffered_len == 0 && err.is_some() {
        return StatusCode::BAD_GATEWAY.into_response();
    }

    // Determine exact byte range requested
    let (status, start, end_opt, content_len_opt, content_range_opt) = match (&client_range, total_len) {
        (Some(raw), Some(total)) => match parse_byte_range(raw, total) {
            Some((s, e)) => (
                StatusCode::PARTIAL_CONTENT,
                s,
                Some(e),
                Some(e - s + 1),
                Some(format!("bytes {}-{}/{}", s, e, total)),
            ),
            None => {
                return Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{}", total))
                    .body(Body::empty())
                    .unwrap_or_else(|_| StatusCode::RANGE_NOT_SATISFIABLE.into_response());
            }
        },
        (None, Some(total)) => (
            StatusCode::OK,
            0,
            Some(total.saturating_sub(1)),
            Some(total),
            None,
        ),
        _ => (StatusCode::OK, 0, None, None, None),
    };

    // Fast Path B: If player requests a range far ahead of current spool head (e.g. MP4 moov atom or scrub),
    // proxy that exact range directly so seeking & metadata parsing have ZERO stall!
    if !done && start > buffered_len + 512 * 1024 {
        if let Some(res) = resolved {
            let upstream_range = match end_opt {
                Some(e) => {
                    let cap_end = (start + 2 * 1024 * 1024 - 1).min(e);
                    format!("bytes={}-{}", start, cap_end)
                }
                None => format!("bytes={}-", start),
            };
            if let Ok(upstream) = crate::youtube_music::ytm_stream_client()
                .get(&res.url)
                .header("User-Agent", &res.user_agent)
                .header("Accept-Encoding", "identity")
                .header("Origin", "https://www.youtube.com")
                .header("Referer", "https://www.youtube.com/")
                .header(header::RANGE, upstream_range)
                .send()
                .await
            {
                let code = upstream.status().as_u16();
                if code == 206 || code == 200 {
                    let mut builder = Response::builder()
                        .status(StatusCode::from_u16(code).unwrap_or(StatusCode::PARTIAL_CONTENT))
                        .header(header::CONTENT_TYPE, &mime_type)
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(header::CACHE_CONTROL, "no-store")
                        .header("X-Rustify-Codec", &codec_label);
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
            }
        }
    }

    // Fast Path A: Stream directly out of the Sonora-style progressive RAM spooler!
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, &mime_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Rustify-Codec", &codec_label);

    if let Some(cl) = content_len_opt {
        builder = builder.header(header::CONTENT_LENGTH, cl.to_string());
    }
    if let Some(cr) = content_range_opt {
        builder = builder.header(header::CONTENT_RANGE, cr);
    }

    let stream = futures_util::stream::unfold(
        (spool, start as usize, end_opt.map(|e| (e + 1) as usize)),
        |(spool, mut cursor, limit_opt)| async move {
            const SLICE_SIZE: usize = 64 * 1024;
            loop {
                if let Some(limit) = limit_opt {
                    if cursor >= limit {
                        return None;
                    }
                }

                let next_chunk = {
                    let notified = spool.notify.notified();
                    tokio::pin!(notified);
                    notified.as_mut().enable();

                    let maybe_bytes = {
                        let Ok(st) = spool.state.lock() else {
                            return None;
                        };
                        let available = st.data.len();
                        if cursor < available {
                            let upper = match limit_opt {
                                Some(limit) => available.min(limit),
                                None => available,
                            };
                            let take_end = upper.min(cursor + SLICE_SIZE);
                            Some(Some(axum::body::Bytes::copy_from_slice(
                                &st.data[cursor..take_end],
                            )))
                        } else if st.done || st.error.is_some() {
                            Some(None)
                        } else {
                            None
                        }
                    };

                    match maybe_bytes {
                        Some(Some(bytes)) => Some(bytes),
                        Some(None) => return None,
                        None => {
                            // Wait for next downloaded chunk from background spooler
                            if tokio::time::timeout(std::time::Duration::from_secs(12), notified)
                                .await
                                .is_err()
                            {
                                return None;
                            }
                            None
                        }
                    }
                };

                if let Some(bytes) = next_chunk {
                    cursor += bytes.len();
                    return Some((Ok::<_, std::io::Error>(bytes), (spool, cursor, limit_opt)));
                }
            }
        },
    );

    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn proxy_audio_stream(upstream_url: &str, headers: &HeaderMap, extra_header: Option<(&str, &str)>) -> Response {
    let mut req = crate::youtube_music::ytm_stream_client().get(upstream_url);
    if let Some(range) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        req = req.header(header::RANGE, range);
    }
    if let Some((k, v)) = extra_header {
        req = req.header(k, v);
    }
    let Ok(upstream) = req.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::OK);
    let content_type = upstream
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("audio/mpeg")
        .to_string();
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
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
    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn serve_subsonic_stream(
    State(state): State<MediaServerState>,
    AxumPath(song_id): AxumPath<String>,
    Query(q): Query<TokenQuery>,
    headers: HeaderMap,
) -> Response {
    if !state.is_authorized(q.token.as_deref(), &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let creds = match state.provider_creds.read() {
        Ok(g) => g.clone(),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    let Ok(url) = crate::providers::subsonic_stream_url(
        &creds.subsonic_url,
        &creds.subsonic_user,
        &creds.subsonic_password,
        &song_id,
    ) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    proxy_audio_stream(&url, &headers, None).await
}

async fn serve_jellyfin_stream(
    State(state): State<MediaServerState>,
    AxumPath(item_id): AxumPath<String>,
    Query(q): Query<TokenQuery>,
    headers: HeaderMap,
) -> Response {
    if !state.is_authorized(q.token.as_deref(), &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let creds = match state.provider_creds.read() {
        Ok(g) => g.clone(),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    let Ok(url) = crate::providers::jellyfin_stream_url(
        &creds.jellyfin_url,
        &creds.jellyfin_api_key,
        &item_id,
    ) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    proxy_audio_stream(&url, &headers, Some(("X-Emby-Token", creds.jellyfin_api_key.as_str()))).await
}

fn extract_playlist_stream_url(body: &str) -> Option<String> {
    for raw in body.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(rest) = line.strip_prefix("File1=").or_else(|| line.strip_prefix("file1=")) {
            let candidate = rest.trim();
            if candidate.starts_with("http://") || candidate.starts_with("https://") {
                return Some(candidate.to_string());
            }
        }
        if line.starts_with("http://") || line.starts_with("https://") {
            return Some(line.to_string());
        }
    }
    None
}

async fn serve_radio_stream(
    State(state): State<MediaServerState>,
    Query(q): Query<RadioStreamQuery>,
    headers: HeaderMap,
) -> Response {
    if !state.is_authorized(q.token.as_deref(), &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let clean = q.url.trim();
    if !clean.starts_with("http://") && !clean.starts_with("https://") {
        return StatusCode::BAD_REQUEST.into_response();
    }

    let mut target_url = clean.to_string();
    for _hop in 0..2 {
        let Ok(upstream) = crate::youtube_music::ytm_stream_client()
            .get(&target_url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Rustify/2.1",
            )
            .header("Icy-MetaData", "0")
            .header("Accept", "*/*")
            .send()
            .await
        else {
            return StatusCode::BAD_GATEWAY.into_response();
        };

        if !upstream.status().is_success() {
            return StatusCode::BAD_GATEWAY.into_response();
        }

        let ct_raw = upstream
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("audio/mpeg")
            .to_string();
        let ct_lower = ct_raw.to_ascii_lowercase();

        // Automatically unwrap .pls / .m3u radio playlists to their actual audio stream URL
        if ct_lower.contains("mpegurl")
            || ct_lower.contains("scpls")
            || ct_lower.contains("text/plain")
            || target_url.to_ascii_lowercase().ends_with(".pls")
            || target_url.to_ascii_lowercase().ends_with(".m3u")
        {
            if let Ok(txt) = upstream.text().await {
                if let Some(real_url) = extract_playlist_stream_url(&txt) {
                    target_url = real_url;
                    continue;
                }
            }
            return StatusCode::BAD_GATEWAY.into_response();
        }

        let content_type = if ct_lower.starts_with("audio/") || ct_lower.starts_with("application/ogg") {
            ct_raw
        } else {
            "audio/mpeg".to_string()
        };

        let stream = futures_util::stream::unfold(upstream, |mut resp| async move {
            match resp.chunk().await {
                Ok(Some(chunk)) => Some((Ok::<_, std::io::Error>(chunk), resp)),
                _ => None,
            }
        });

        // Live Icecast/Shoutcast stream: NEVER advertise Accept-Ranges: bytes (prevents WebView2 stalls)
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CACHE_CONTROL, "no-store, no-cache")
            .body(Body::from_stream(stream))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    StatusCode::BAD_GATEWAY.into_response()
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
    let (Ok(canon_base), Ok(canon_full)) =
        (std::fs::canonicalize(&base_dir), std::fs::canonicalize(&full_path))
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !canon_full.starts_with(&canon_base) {
        return StatusCode::FORBIDDEN.into_response();
    }

    stream_file_with_range(&canon_full, &headers).await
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
    use super::*;

    #[test]
    fn parse_byte_range_handles_open_closed_suffix_and_bounds() {
        assert_eq!(parse_byte_range("bytes=0-", 2_500_000), Some((0, 2_499_999)));
        assert_eq!(parse_byte_range("bytes=2000000-", 2_500_000), Some((2_000_000, 2_499_999)));
        assert_eq!(parse_byte_range("bytes=0-65535", 2_500_000), Some((0, 65_535)));
        assert_eq!(parse_byte_range("bytes=-1000", 2_500_000), Some((2_499_000, 2_499_999)));
        assert_eq!(parse_byte_range("bytes=3000000-", 2_500_000), None);
    }

    #[test]
    fn media_server_enforces_token_and_path_whitelist() {
        let state = MediaServerState::default();
        let headers = HeaderMap::new();
        assert!(!state.is_authorized(None, &headers));
        assert!(!state.is_authorized(Some("wrong-token"), &headers));
        assert!(state.is_authorized(Some(state.auth_token.as_str()), &headers));

        let temp_root = std::env::temp_dir().join(format!("rustify-media-test-{}", std::process::id()));
        let allowed_dir = temp_root.join("music");
        let outside_dir = temp_root.join("secrets");
        let _ = std::fs::create_dir_all(&allowed_dir);
        let _ = std::fs::create_dir_all(&outside_dir);
        let ok_file = allowed_dir.join("song.mp3");
        let bad_file = outside_dir.join("tokens.json");
        std::fs::write(&ok_file, b"mp3").unwrap();
        std::fs::write(&bad_file, b"secret").unwrap();

        let mut settings = AppSettings::default();
        settings.local_music_dirs = vec![allowed_dir.to_string_lossy().to_string()];
        state.sync_allowed_paths(&settings, &[]);

        assert!(state.is_path_allowed(&ok_file));
        assert!(!state.is_path_allowed(&bad_file));

        let _ = std::fs::remove_dir_all(&temp_root);
    }
}
