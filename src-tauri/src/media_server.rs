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

pub async fn start_media_server(state: MediaServerState) -> Result<u16, String> {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/file", get(serve_local_file))
        .route("/web-wallpaper/{id}/{*rel}", get(serve_web_wallpaper_file))
        .route("/live-wallpaper/frame", get(serve_live_frame))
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

async fn serve_live_frame() -> Response {
    let frame = tokio::task::spawn_blocking(|| crate::live_capture::capture_wallpaper_jpeg(1120))
        .await
        .ok()
        .flatten();

    match frame {
        Some(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "image/jpeg"),
                (header::CACHE_CONTROL, "no-store, no-cache, must-revalidate"),
            ],
            bytes,
        )
            .into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    }
}

async fn serve_local_file(Query(q): Query<FileQuery>, headers: HeaderMap) -> Response {
    let path = PathBuf::from(&q.path);
    stream_file_with_range(&path, &headers).await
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
                let max_chunk: u64 = 4 * 1024 * 1024; // 4 MB smooth streaming window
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
                        let mut buf = vec![0u8; length as usize];
                        if file.read_exact(&mut buf).await.is_ok() {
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
                                .body(Body::from(buf))
                                .unwrap_or_else(|_| {
                                    StatusCode::INTERNAL_SERVER_ERROR.into_response()
                                });
                        }
                    }
                }
            }
        }
    }

    // Full response for small files or initial range-less requests
    let mut buf = Vec::new();
    if file.read_to_end(&mut buf).await.is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, file_size.to_string())
        .header(header::CACHE_CONTROL, "public, max-age=3600")
        .body(Body::from(buf))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}
