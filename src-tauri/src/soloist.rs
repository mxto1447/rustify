use crate::config;
use crate::models::{NowPlayingState, QueueState, RgbColor, SoloistStatus, TrackInfo};
use futures_util::{SinkExt, StreamExt};
use reqwest::Client;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Emitter;
use tokio::io::AsyncBufReadExt;
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, watch, Mutex, Notify};
use tokio_tungstenite::{
    tungstenite::{protocol::WebSocketConfig, Message},
    MaybeTlsStream, WebSocketStream,
};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub const SOLOIST_DEVICE_NAME: &str = "Rustify Soloist";
const SOLOIST_CACHE_SIZE_MB: &str = "100";
const SOLOIST_WIN_CDN_URL: &str =
    "https://soloist-builds.spotifycdn.com/soloist_release_windows_x86_64.zip";

type WsSocket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

#[cfg(windows)]
struct JobGuard(isize);

#[cfg(windows)]
impl Drop for JobGuard {
    fn drop(&mut self) {
        if self.0 != 0 {
            unsafe {
                let _ = windows::Win32::Foundation::CloseHandle(
                    windows::Win32::Foundation::HANDLE(self.0 as *mut core::ffi::c_void),
                );
            }
        }
    }
}

#[cfg(windows)]
fn attach_kill_on_close_job(child: &Child) -> Option<JobGuard> {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    let raw_proc = child.raw_handle()?;
    unsafe {
        let job = CreateJobObjectW(None, None).ok()?;
        if job.is_invalid() {
            return None;
        }
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .is_err()
        {
            let _ = windows::Win32::Foundation::CloseHandle(job);
            return None;
        }
        if AssignProcessToJobObject(job, HANDLE(raw_proc)).is_err() {
            let _ = windows::Win32::Foundation::CloseHandle(job);
            return None;
        }
        Some(JobGuard(job.0 as isize))
    }
}

struct SoloistRuntime {
    child: Child,
    #[cfg(windows)]
    _job: Option<JobGuard>,
    exe_path: PathBuf,
    ws_port: u16,
    stop_tx: watch::Sender<bool>,
    cmd_tx: mpsc::UnboundedSender<Value>,
}

#[derive(Default, Clone)]
struct LiveSoloistSnapshot {
    paired: bool,
    is_active: bool,
    stream_quality: Option<String>,
    last_state_json: Option<Value>,
}

pub struct SoloistManager {
    runtime: Mutex<Option<SoloistRuntime>>,
    snapshot: Arc<Mutex<LiveSoloistSnapshot>>,
    rpc_serial: Mutex<()>,
    last_error: Arc<Mutex<Option<String>>>,
    http: Client,
    accent_cache: Arc<Mutex<HashMap<String, RgbColor>>>,
    app_handle: Arc<Mutex<Option<tauri::AppHandle>>>,
    starting: AtomicBool,
}

static CACHED_SOLOIST_EXE: RwLock<Option<PathBuf>> = RwLock::new(None);

fn data_dir() -> PathBuf {
    let dir = config::app_data_dir().join("soloist_data");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn cache_dir() -> PathBuf {
    let dir = config::app_data_dir().join("soloist_cache");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn builds_dir() -> PathBuf {
    let dir = config::app_data_dir().join("soloist").join("builds");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn reclaim_orphan_soloist(d_dir: &Path) {
    let pid_file = d_dir.join("soloist.pid");
    if let Ok(raw) = std::fs::read_to_string(&pid_file) {
        if let Ok(pid) = raw.trim().parse::<u32>() {
            if crate::perf::terminate_pid_if_matches(pid, "soloist.exe") {
                std::thread::sleep(Duration::from_millis(120));
            }
        }
    }
    let _ = std::fs::remove_file(d_dir.join("ws.port"));
    let _ = std::fs::remove_file(d_dir.join("ws.addr"));
}

pub fn discover_soloist_exe(custom_path: &str) -> Option<PathBuf> {
    let trimmed = custom_path.trim();
    if !trimmed.is_empty() {
        let p = PathBuf::from(trimmed);
        if p.is_file() {
            return Some(p);
        }
    }

    if let Ok(guard) = CACHED_SOLOIST_EXE.read() {
        if let Some(ref cached) = *guard {
            if cached.is_file() {
                return Some(cached.clone());
            }
        }
    }

    let mut build_roots = vec![builds_dir()];
    if let Some(local) = dirs::data_local_dir() {
        build_roots.push(
            local
                .join("paolino")
                .join("spotifast")
                .join("data")
                .join("soloist")
                .join("builds"),
        );
    }

    let mut candidates: Vec<(SystemTime, PathBuf)> = Vec::new();
    for root in build_roots {
        if root.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&root) {
                for entry in entries.flatten() {
                    let cand = entry.path().join("soloist.exe");
                    if cand.is_file() {
                        let mtime = std::fs::metadata(&cand)
                            .and_then(|m| m.modified())
                            .unwrap_or(SystemTime::UNIX_EPOCH);
                        candidates.push((mtime, cand));
                    }
                }
            }
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    if let Some((_, best)) = candidates.into_iter().next() {
        if let Ok(mut guard) = CACHED_SOLOIST_EXE.write() {
            *guard = Some(best.clone());
        }
        return Some(best);
    }

    if let Some(local) = dirs::data_local_dir() {
        let local_bin = local.join("soloist").join("soloist.exe");
        if local_bin.is_file() {
            if let Ok(mut guard) = CACHED_SOLOIST_EXE.write() {
                *guard = Some(local_bin.clone());
            }
            return Some(local_bin);
        }
    }

    let cfg_bin = config::app_data_dir().join("soloist").join("soloist.exe");
    if cfg_bin.is_file() {
        if let Ok(mut guard) = CACHED_SOLOIST_EXE.write() {
            *guard = Some(cfg_bin.clone());
        }
        return Some(cfg_bin);
    }

    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let cand = dir.join("soloist.exe");
            if cand.is_file() {
                if let Ok(mut guard) = CACHED_SOLOIST_EXE.write() {
                    *guard = Some(cand.clone());
                }
                return Some(cand);
            }
        }
    }

    None
}

pub async fn ws_connect(port: u16) -> Result<WsSocket, String> {
    let cfg = WebSocketConfig::default()
        .max_message_size(Some(4 * 1024 * 1024))
        .max_frame_size(Some(4 * 1024 * 1024));
    let (socket, _) = tokio_tungstenite::connect_async_with_config(
        format!("ws://127.0.0.1:{}", port),
        Some(cfg),
        false,
    )
    .await
    .map_err(|e| format!("No se pudo conectar al WebSocket de Soloist: {}", e))?;
    Ok(socket)
}

pub async fn ws_send_command(socket: &mut WsSocket, mut body: Value) -> Result<(), String> {
    body["type"] = json!("command");
    socket
        .send(Message::Text(body.to_string().into()))
        .await
        .map_err(|e| format!("Error enviando comando a Soloist: {}", e))
}

pub async fn ws_recv_json(socket: &mut WsSocket) -> Result<Value, String> {
    loop {
        match socket.next().await {
            Some(Ok(Message::Text(text))) => {
                return serde_json::from_str::<Value>(&text)
                    .map_err(|e| format!("JSON inválido de Soloist: {}", e));
            }
            Some(Ok(Message::Ping(p))) => {
                let _ = socket.send(Message::Pong(p)).await;
            }
            Some(Ok(Message::Close(_))) | None => {
                return Err("Soloist cerró la conexión WebSocket.".to_string());
            }
            Some(Err(e)) => {
                return Err(format!("Error WebSocket Soloist: {}", e));
            }
            _ => {}
        }
    }
}

pub async fn ws_rpc_on_port(
    port: u16,
    body: Value,
    expected_type: Option<&str>,
) -> Result<Value, String> {
    tokio::time::timeout(Duration::from_secs(5), async {
        let mut socket = ws_connect(port).await?;
        ws_send_command(&mut socket, body.clone()).await?;
        loop {
            let resp = ws_recv_json(&mut socket).await?;
            let kind = resp["type"].as_str().unwrap_or_default();
            if kind == "error" {
                let msg = resp["message"]
                    .as_str()
                    .or_else(|| resp["error"].as_str())
                    .unwrap_or("Soloist rechazó este comando.");
                return Err(format!("Soloist: {}", msg));
            }
            if expected_type == Some(kind)
                || (expected_type.is_none()
                    && kind == "command_result"
                    && resp["command"] == body["command"])
            {
                return Ok(resp);
            }
        }
    })
    .await
    .map_err(|_| "Soloist no respondió a tiempo.".to_string())?
}

pub fn repeat_commands(mode: &str) -> Vec<Value> {
    if mode == "track" {
        vec![
            json!({"command": "set_repeat_context", "enabled": false}),
            json!({"command": "set_repeat_track", "enabled": true}),
        ]
    } else {
        vec![
            json!({"command": "set_repeat_track", "enabled": false}),
            json!({"command": "set_repeat_context", "enabled": mode == "context"}),
        ]
    }
}

fn strip_ansi(line: &str) -> String {
    if !line.contains('\u{1b}') {
        return line.to_string();
    }
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
        } else if chars.clone().next() == Some('[') {
            chars.next();
            for ch in chars.by_ref() {
                if ('@'..='~').contains(&ch) {
                    break;
                }
            }
        }
    }
    out
}

fn entity_name(entity: &Value) -> String {
    entity
        .pointer("/decorations/identity/name")
        .or_else(|| entity.get("name"))
        .or_else(|| entity.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string()
}

fn entity_cover(entity: &Value) -> Option<String> {
    if let Some(arr) = entity
        .pointer("/decorations/visual_identity/cover")
        .and_then(|v| v.as_array())
    {
        let mut best: Option<(u32, String)> = None;
        for img in arr {
            if let Some(url) = img.get("url").and_then(|u| u.as_str()) {
                let rank = match img.get("size").and_then(|s| s.as_str()) {
                    Some("xlarge") => 4,
                    Some("large") => 3,
                    Some("default") => 2,
                    Some("small") => 1,
                    _ => 2,
                };
                if best.as_ref().map_or(true, |(r, _)| rank >= *r) {
                    best = Some((rank, url.to_string()));
                }
            }
        }
        if let Some((_, url)) = best {
            return Some(url);
        }
    }
    entity
        .get("cover_url")
        .or_else(|| entity.get("image_url"))
        .or_else(|| entity.pointer("/album/images/0/url"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

pub fn parse_soloist_item(entity: &Value) -> Option<TrackInfo> {
    if entity.is_null() {
        return None;
    }
    let title = entity_name(entity);
    if title.is_empty() {
        return None;
    }
    let uri = entity
        .get("uri")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let id = entity
        .get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            uri.rsplit(':')
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or(&title)
                .to_string()
        });

    let duration_ms = entity
        .pointer("/decorations/playback/duration_ms")
        .or_else(|| entity.get("duration_ms"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    let explicit = entity
        .pointer("/decorations/playback/content_ratings")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().any(|r| r.as_str() == Some("explicit")))
        .or_else(|| entity.get("explicit").and_then(|v| v.as_bool()))
        .unwrap_or(false);

    let artist = if let Some(creators) = entity
        .pointer("/decorations/creators")
        .and_then(|v| v.as_array())
    {
        creators
            .iter()
            .map(|c| entity_name(&c["entity"]))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(", ")
    } else {
        entity
            .get("artist")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string()
    };

    let album = if let Some(parent) = entity.pointer("/decorations/parent/entity") {
        entity_name(parent)
    } else {
        entity
            .get("album")
            .and_then(|v| v.as_str().or_else(|| v.get("name").and_then(|n| n.as_str())))
            .unwrap_or_default()
            .to_string()
    };

    let artist_id = entity
        .pointer("/decorations/creators/0/entity/uri")
        .and_then(|v| v.as_str())
        .and_then(|u| u.rsplit(':').next())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let album_id = entity
        .pointer("/decorations/parent/entity/uri")
        .and_then(|v| v.as_str())
        .and_then(|u| u.rsplit(':').next())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    Some(TrackInfo {
        id,
        uri,
        title,
        artist,
        album,
        duration_ms,
        cover_url: entity_cover(entity),
        source: "spotify_api".to_string(),
        local_path: None,
        explicit,
        artist_id,
        album_id,
    })
}

pub fn format_audio_quality(quality: &Value) -> Option<String> {
    let tier = quality["tier"].as_str()?;
    let label = match tier {
        "lossless" => match quality["source_bit_depth"].as_u64() {
            Some(bits) => format!("Lossless {}-bit", bits),
            None => "Lossless".to_string(),
        },
        "very_high" => "Muy alta 320k".to_string(),
        "high" => "Alta 160k".to_string(),
        "normal" => "Normal 96k".to_string(),
        "low" => "Baja 24k".to_string(),
        _ => return None,
    };
    Some(label)
}

pub fn parse_soloist_playback_state(
    state: &Value,
    accent: RgbColor,
    quality: Option<&str>,
) -> Option<NowPlayingState> {
    let active = state["is_active"].as_bool().unwrap_or(false);
    if !active {
        return None;
    }
    let track = parse_soloist_item(&state["item"])?;
    let duration_ms = track.duration_ms;

    let pos = &state["position"];
    let base_pos_ms = pos["position_ms"]
        .as_u64()
        .or_else(|| state["position_ms"].as_u64())
        .unwrap_or(0);
    let ts_ms = pos["timestamp_ms"].as_u64().unwrap_or(0);
    let speed = pos["speed"].as_f64().unwrap_or(0.0).clamp(0.0, 4.0);
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let elapsed = if ts_ms == 0 {
        0
    } else {
        now_ms.saturating_sub(ts_ms)
    };
    let mut progress_ms = base_pos_ms.saturating_add((elapsed as f64 * speed) as u64);
    if duration_ms > 0 {
        progress_ms = progress_ms.min(duration_ms);
    }

    let is_playing = active && state["status"].as_str() == Some("playing");
    let volume_percent = state["volume"].as_u64().unwrap_or(80).min(100) as u8;
    let shuffle = state
        .pointer("/options/shuffle")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let repeat_mode = state
        .pointer("/options/repeat")
        .and_then(|v| v.as_str())
        .unwrap_or("off")
        .to_string();

    let dev_label = match quality {
        Some(q) if !q.is_empty() => format!("Rustify Soloist · {}", q),
        _ => "Rustify Soloist".to_string(),
    };

    Some(NowPlayingState {
        is_playing,
        source: "spotify_api".to_string(),
        track: Some(track),
        progress_ms,
        duration_ms,
        volume_percent,
        shuffle,
        repeat_mode,
        is_liked: false,
        device_name: Some(dev_label),
        accent_color: accent,
        smtc_app_name: None,
    })
}

fn entity_small_cover(entity: &Value) -> Option<String> {
    if let Some(arr) = entity
        .pointer("/decorations/visual_identity/cover")
        .and_then(|v| v.as_array())
    {
        let mut best: Option<(u32, String)> = None;
        for img in arr {
            if let Some(url) = img.get("url").and_then(|u| u.as_str()) {
                let rank = match img.get("size").and_then(|s| s.as_str()) {
                    Some("small") => 4,
                    Some("default") => 3,
                    Some("large") => 2,
                    Some("xlarge") => 1,
                    _ => 2,
                };
                if best.as_ref().map_or(true, |(r, _)| rank >= *r) {
                    best = Some((rank, url.to_string()));
                }
            }
        }
        if let Some((_, url)) = best {
            return Some(url);
        }
    }
    entity_cover(entity)
}

impl SoloistManager {
    pub fn new() -> Arc<Self> {
        let http = Client::builder()
            .pool_max_idle_per_host(2)
            .pool_idle_timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| Client::new());
        Arc::new(Self {
            runtime: Mutex::new(None),
            snapshot: Arc::new(Mutex::new(LiveSoloistSnapshot::default())),
            rpc_serial: Mutex::new(()),
            last_error: Arc::new(Mutex::new(None)),
            http,
            accent_cache: Arc::new(Mutex::new(HashMap::new())),
            app_handle: Arc::new(Mutex::new(None)),
            starting: AtomicBool::new(false),
        })
    }

    pub async fn set_app_handle(&self, handle: tauri::AppHandle) {
        *self.app_handle.lock().await = Some(handle);
    }

    async fn emit_event(slot: &Mutex<Option<tauri::AppHandle>>, event: &str) {
        if let Some(ref handle) = *slot.lock().await {
            let _ = handle.emit(event, ());
        }
    }

    pub async fn download_official_build(&self) -> Result<PathBuf, String> {
        let resp = self
            .http
            .get(SOLOIST_WIN_CDN_URL)
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar Spotify Soloist: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!(
                "El servidor de Spotify Soloist respondió con {}",
                resp.status()
            ));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo descarga de Soloist: {}", e))?;
        if bytes.len() > 80 * 1024 * 1024 {
            return Err("El archivo descargado excede el tamaño permitido.".to_string());
        }

        let digest = format!("{:x}", Sha256::digest(&bytes));
        let target_dir = builds_dir().join(&digest);
        let exe_path = target_dir.join("soloist.exe");
        if exe_path.is_file() {
            return Ok(exe_path);
        }

        std::fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
        let zip_path = target_dir.join("soloist.zip");
        std::fs::write(&zip_path, &bytes).map_err(|e| e.to_string())?;

        let extract_dir = target_dir.clone();
        let zip_clone = zip_path.clone();
        tokio::task::spawn_blocking(move || -> Result<(), String> {
            let mut cmd = std::process::Command::new("tar.exe");
            cmd.arg("-xf").arg(&zip_clone).arg("-C").arg(&extract_dir);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }
            let status = cmd
                .status()
                .map_err(|e| format!("No se pudo extraer soloist.zip: {}", e))?;
            let _ = std::fs::remove_file(&zip_clone);
            if !status.success() {
                return Err("Falló la extracción del paquete oficial de Soloist.".to_string());
            }
            Ok(())
        })
        .await
        .map_err(|e| e.to_string())??;

        if exe_path.is_file() {
            return Ok(exe_path);
        }

        // Search nested folder if archive wrapped soloist.exe in a subdirectory
        if let Ok(entries) = std::fs::read_dir(&target_dir) {
            for entry in entries.flatten() {
                let nested = entry.path().join("soloist.exe");
                if nested.is_file() {
                    let _ = std::fs::copy(&nested, &exe_path);
                    return Ok(exe_path);
                }
            }
        }

        Err("No se encontró soloist.exe dentro del paquete descargado.".to_string())
    }

    pub async fn status(&self, custom_exe: &str) -> SoloistStatus {
        let mut guard = self.runtime.lock().await;
        let mut running = false;
        let mut ws_port = None;
        let mut active_exe: Option<PathBuf> = None;

        if let Some(ref mut rt) = *guard {
            match rt.child.try_wait() {
                Ok(None) => {
                    running = true;
                    ws_port = Some(rt.ws_port);
                    active_exe = Some(rt.exe_path.clone());
                }
                Ok(Some(code)) => {
                    let _ = rt.stop_tx.send(true);
                    let msg = if code.code() == Some(10) {
                        "Esta compilación de Soloist expiró (90 días). Pulsa Iniciar Soloist para descargar la nueva versión oficial.".to_string()
                    } else {
                        format!("Spotify Soloist se cerró ({}). Verifica tu clave de Soloist.", code)
                    };
                    *self.last_error.lock().await = Some(msg);
                    *guard = None;
                }
                Err(_) => {
                    *guard = None;
                }
            }
        }
        drop(guard);

        let snap = self.snapshot.lock().await.clone();
        let discovered = active_exe.or_else(|| discover_soloist_exe(custom_exe));
        let last_err = self.last_error.lock().await.clone();

        SoloistStatus {
            installed: discovered.is_some(),
            running,
            paired: running && snap.paired,
            is_active: running && snap.is_active,
            device_name: SOLOIST_DEVICE_NAME.to_string(),
            exe_path: discovered.map(|p| p.to_string_lossy().to_string()),
            ws_port,
            stream_quality: if running { snap.stream_quality } else { None },
            last_error: last_err,
        }
    }

    pub async fn is_running(&self) -> bool {
        self.status("").await.running
    }

    pub async fn is_paired(&self) -> bool {
        let st = self.status("").await;
        st.running && st.paired
    }

    pub async fn shutdown_for_restart(&self) {
        let mut guard = self.runtime.lock().await;
        if let Some(mut rt) = guard.take() {
            let _ = rt.stop_tx.send(true);
            let _ = rt.child.kill().await;
            let _ = rt.child.wait().await;
        }
        let d_dir = data_dir();
        let _ = std::fs::remove_file(d_dir.join("ws.port"));
        let _ = std::fs::remove_file(d_dir.join("ws.addr"));
    }

    pub async fn stop(&self) -> SoloistStatus {
        {
            let mut guard = self.runtime.lock().await;
            if let Some(mut rt) = guard.take() {
                let _ = rt.stop_tx.send(true);
                let _ = rt.child.kill().await;
                let _ = rt.child.wait().await;
            }
        }
        *self.snapshot.lock().await = LiveSoloistSnapshot::default();
        reclaim_orphan_soloist(&data_dir());
        self.status("").await
    }

    async fn start_inner(
        self: &Arc<Self>,
        api_key: &str,
        custom_exe: &str,
    ) -> Result<SoloistStatus, String> {
        let key = api_key.trim();
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_graphic()) {
            let msg = "Ingresa una clave válida de Spotify Soloist.".to_string();
            *self.last_error.lock().await = Some(msg.clone());
            return Err(msg);
        }

        let _ = self.stop().await;
        *self.last_error.lock().await = None;

        let exe = match discover_soloist_exe(custom_exe) {
            Some(p) => p,
            None => self.download_official_build().await?,
        };

        let d_dir = data_dir();
        let c_dir = cache_dir();
        reclaim_orphan_soloist(&d_dir);

        let mut cmd = Command::new(&exe);
        cmd.args([
            "--device-name",
            SOLOIST_DEVICE_NAME,
            "--api-key",
            key,
            "--ws",
            "127.0.0.1:0",
            "--cache-size",
            SOLOIST_CACHE_SIZE_MB,
        ])
        .arg("--data-dir")
        .arg(&d_dir)
        .arg("--cache-dir")
        .arg(&c_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("No se pudo iniciar soloist.exe: {}", e))?;

        #[cfg(windows)]
        let job = attach_kill_on_close_job(&child);

        if let Some(pid) = child.id() {
            let _ = std::fs::write(d_dir.join("soloist.pid"), format!("{}\n", pid));
        }

        let listening = Arc::new(Notify::new());
        let startup_done = Arc::new(AtomicBool::new(false));
        let stderr_lines = Arc::new(Mutex::new(Vec::<String>::new()));
        if let Some(stderr) = child.stderr.take() {
            let err_buf = stderr_lines.clone();
            let listen_clone = listening.clone();
            let done_flag = startup_done.clone();
            tokio::spawn(async move {
                let mut lines = tokio::io::BufReader::new(stderr).lines();
                while let Ok(Some(raw_line)) = lines.next_line().await {
                    if done_flag.load(Ordering::Relaxed) {
                        continue;
                    }
                    let clean = strip_ansi(&raw_line);
                    if clean.contains("websocket server listening on ") {
                        listen_clone.notify_one();
                    }
                    let mut guard = err_buf.lock().await;
                    if guard.len() < 12 {
                        guard.push(clean);
                    }
                }
            });
        }

        let port_file = d_dir.join("ws.port");
        let port = tokio::time::timeout(Duration::from_secs(12), async {
            loop {
                if let Ok(Some(exit)) = child.try_wait() {
                    if exit.code() == Some(10) {
                        return Err("EXPIRED_BUILD".to_string());
                    }
                    let captured = stderr_lines.lock().await.join(" ");
                    let msg = if captured.trim().is_empty() {
                        format!(
                            "Soloist se detuvo al iniciar ({}). Verifica que tu Soloist Key sea válida.",
                            exit
                        )
                    } else {
                        format!("Soloist se detuvo: {}", captured.trim())
                    };
                    return Err(msg);
                }
                if let Ok(raw) = tokio::fs::read_to_string(&port_file).await {
                    if let Ok(p) = raw.trim().parse::<u16>() {
                        if p > 0 {
                            return Ok(p);
                        }
                    }
                }
                tokio::select! {
                    _ = listening.notified() => {}
                    _ = tokio::time::sleep(Duration::from_millis(200)) => {}
                }
            }
        })
        .await
        .map_err(|_| "Soloist tardó demasiado en iniciar su API local.".to_string())?;

        let ws_port = match port {
            Ok(p) => p,
            Err(e) if e == "EXPIRED_BUILD" => {
                // Auto-renew expired Soloist binary from Spotify's official CDN once
                let fresh_exe = self.download_official_build().await?;
                return Box::pin(self.start(key, &fresh_exe.to_string_lossy())).await;
            }
            Err(e) => {
                *self.last_error.lock().await = Some(e.clone());
                return Err(e);
            }
        };

        startup_done.store(true, Ordering::Relaxed);
        stderr_lines.lock().await.clear();

        // Read initial auth_state & playback_state over WebSocket
        let initial_socket = ws_connect(ws_port).await?;
        let (stop_tx, mut stop_rx) = watch::channel(false);
        let (cmd_tx, mut cmd_rx) = mpsc::unbounded_channel::<Value>();

        let snap_for_loop = self.snapshot.clone();
        let app_for_loop = self.app_handle.clone();
        tokio::spawn(async move {
            let mut sock = initial_socket;
            let _ = ws_send_command(&mut sock, json!({"command": "get_auth_state"})).await;
            let _ = ws_send_command(&mut sock, json!({"command": "get_state"})).await;

            loop {
                tokio::select! {
                    _ = stop_rx.changed() => break,
                    Some(outbound) = cmd_rx.recv() => {
                        if ws_send_command(&mut sock, outbound.clone()).await.is_err() {
                            if let Ok(reconn) = ws_connect(ws_port).await {
                                sock = reconn;
                                let _ = ws_send_command(&mut sock, outbound).await;
                            }
                        }
                    }
                    msg = ws_recv_json(&mut sock) => {
                        match msg {
                            Ok(val) => {
                                let kind = val["type"].as_str().unwrap_or_default();
                                if kind == "auth_state" {
                                    let logged = val["logged_in"].as_bool().unwrap_or(false);
                                    let prev = {
                                        let mut st = snap_for_loop.lock().await;
                                        let prev = st.paired;
                                        st.paired = logged;
                                        if let Some(act) = val["is_active"].as_bool() {
                                            st.is_active = act;
                                        }
                                        prev
                                    };
                                    if logged {
                                        let _ = ws_send_command(&mut sock, json!({"command": "get_state"})).await;
                                    }
                                    if prev != logged {
                                        Self::emit_event(&app_for_loop, "soloist-updated").await;
                                        Self::emit_event(&app_for_loop, "playback-updated").await;
                                    }
                                } else if kind == "playback_state" {
                                    {
                                        let mut st = snap_for_loop.lock().await;
                                        if let Some(act) = val["is_active"].as_bool() {
                                            st.is_active = act;
                                        }
                                        if let Some(q) = format_audio_quality(&val["audio_quality"]) {
                                            st.stream_quality = Some(q);
                                        }
                                        st.last_state_json = Some(val);
                                    }
                                    Self::emit_event(&app_for_loop, "playback-updated").await;
                                } else if kind == "queue_changed" {
                                    Self::emit_event(&app_for_loop, "queue-updated").await;
                                } else if matches!(
                                    kind,
                                    "track_changed"
                                        | "playback_changed"
                                        | "device_changed"
                                        | "context_changed"
                                        | "options_changed"
                                        | "position_sync"
                                        | "volume_changed"
                                ) {
                                    let _ = ws_send_command(&mut sock, json!({"command": "get_state"})).await;
                                }
                            }
                            Err(_) => {
                                snap_for_loop.lock().await.paired = false;
                                Self::emit_event(&app_for_loop, "soloist-updated").await;
                                // Retry with backoff instead of giving up after a single failed reconnect,
                                // so a brief Soloist hiccup never silently drops the integration.
                                let mut reconnected = false;
                                for attempt in 0..8u64 {
                                    tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
                                    if *stop_rx.borrow() {
                                        break;
                                    }
                                    if let Ok(reconn) = ws_connect(ws_port).await {
                                        sock = reconn;
                                        let _ = ws_send_command(&mut sock, json!({"command": "get_auth_state"})).await;
                                        let _ = ws_send_command(&mut sock, json!({"command": "get_state"})).await;
                                        reconnected = true;
                                        break;
                                    }
                                }
                                if !reconnected {
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        });

        // Give the initial auth_state frame up to 350ms to arrive before returning status
        for _ in 0..7 {
            if self.snapshot.lock().await.paired {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }

        {
            let mut guard = self.runtime.lock().await;
            *guard = Some(SoloistRuntime {
                child,
                #[cfg(windows)]
                _job: job,
                exe_path: exe,
                ws_port,
                stop_tx,
                cmd_tx,
            });
        }

        tokio::task::spawn_blocking(|| {
            crate::perf::trim_working_set(true, false);
        });

        Ok(self.status(custom_exe).await)
    }

    async fn active_port(&self) -> Result<u16, String> {
        let mut guard = self.runtime.lock().await;
        let Some(ref mut rt) = *guard else {
            return Err("Spotify Soloist no está iniciado.".to_string());
        };
        if !matches!(rt.child.try_wait(), Ok(None)) {
            *guard = None;
            return Err("Spotify Soloist se detuvo.".to_string());
        }
        Ok(rt.ws_port)
    }

    /// Sends a playback command immediately over the persistent WebSocket (<2ms, zero handshake!).
    async fn send_fast_command(&self, payload: Value) -> Result<(), String> {
        let tx = {
            let mut guard = self.runtime.lock().await;
            let Some(ref mut rt) = *guard else {
                return Err("Spotify Soloist no está iniciado.".to_string());
            };
            if !matches!(rt.child.try_wait(), Ok(None)) {
                *guard = None;
                return Err("Spotify Soloist se detuvo.".to_string());
            }
            rt.cmd_tx.clone()
        };
        if tx.send(payload.clone()).is_ok() {
            return Ok(());
        }
        let _ = self.rpc(payload, None).await?;
        Ok(())
    }

    pub async fn rpc(&self, body: Value, expected_type: Option<&str>) -> Result<Value, String> {
        let port = self.active_port().await?;
        let _guard = self.rpc_serial.lock().await;
        ws_rpc_on_port(port, body, expected_type).await
    }

    pub async fn refresh_auth_state(&self) -> bool {
        if let Ok(resp) = self
            .rpc(json!({"command": "get_auth_state"}), Some("auth_state"))
            .await
        {
            let logged = resp["logged_in"].as_bool().unwrap_or(false);
            self.snapshot.lock().await.paired = logged;
            return logged;
        }
        false
    }

    pub async fn play(&self, uri: Option<&str>) -> Result<(), String> {
        if !self.snapshot.lock().await.paired && !self.refresh_auth_state().await {
            return Err(format!(
                "Soloist aún no está vinculado. Elige '{}' una vez en la lista de dispositivos de Spotify o usa el reproductor integrado.",
                SOLOIST_DEVICE_NAME
            ));
        }
        let payload = match uri {
            Some(u) if !u.trim().is_empty() => json!({"command": "play", "uri": u.trim()}),
            _ => json!({"command": "play"}),
        };
        // Become the active Spotify Connect device ourselves, so playback never requires
        // opening the Spotify app to pick "Rustify Soloist" from the device list.
        if !self.snapshot.lock().await.is_active {
            let _ = self.activate().await;
        }
        self.send_fast_command(payload).await
    }

    pub async fn activate(&self) -> Result<(), String> {
        self.send_fast_command(json!({"command": "activate"})).await?;
        for _ in 0..10 {
            tokio::time::sleep(Duration::from_millis(60)).await;
            if self.snapshot.lock().await.is_active {
                return Ok(());
            }
        }
        Err("Soloist no pudo convertirse en el dispositivo activo.".to_string())
    }

    pub fn is_starting(&self) -> bool {
        self.starting.load(Ordering::SeqCst)
    }

    pub async fn start(
        self: &Arc<Self>,
        api_key: &str,
        custom_exe: &str,
    ) -> Result<SoloistStatus, String> {
        self.starting.store(true, Ordering::SeqCst);
        let result = self.start_inner(api_key, custom_exe).await;
        self.starting.store(false, Ordering::SeqCst);
        result
    }

    pub async fn pause(&self) -> Result<(), String> {
        self.send_fast_command(json!({"command": "pause"})).await
    }

    pub async fn next(&self) -> Result<(), String> {
        self.send_fast_command(json!({"command": "skip_next"})).await
    }

    pub async fn previous(&self) -> Result<(), String> {
        self.send_fast_command(json!({"command": "skip_prev"})).await
    }

    pub async fn seek(&self, ms: u64) -> Result<(), String> {
        self.send_fast_command(json!({"command": "seek", "position_ms": ms}))
            .await
    }

    pub async fn set_volume(&self, percent: u8) -> Result<(), String> {
        self.send_fast_command(json!({"command": "set_volume", "volume": percent.min(100)}))
            .await
    }

    pub async fn set_shuffle(&self, enabled: bool) -> Result<(), String> {
        self.send_fast_command(json!({"command": "set_shuffle", "enabled": enabled}))
            .await
    }

    pub async fn set_repeat(&self, mode: &str) -> Result<(), String> {
        for cmd in repeat_commands(mode) {
            self.send_fast_command(cmd).await?;
        }
        Ok(())
    }

    pub async fn add_to_queue(&self, uri: &str) -> Result<(), String> {
        self.send_fast_command(json!({"command": "add_to_queue", "uri": uri}))
            .await
    }

    pub async fn get_queue(&self) -> Option<QueueState> {
        if !self.is_paired().await {
            return None;
        }
        let state = self
            .rpc(json!({"command": "get_state"}), Some("playback_state"))
            .await
            .ok()?;
        if state["is_active"].as_bool() != Some(true) {
            return None;
        }
        let q = self
            .rpc(
                json!({"command": "get_queue", "limit": 0}),
                Some("queue_changed"),
            )
            .await
            .ok()?;
        let currently_playing = parse_soloist_item(&state["item"]);
        let queue = q["upcoming"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|entry| parse_soloist_item(&entry["item"]))
                    .collect()
            })
            .unwrap_or_default();
        Some(QueueState {
            currently_playing,
            queue,
        })
    }

    async fn accent_for_url(&self, url: &str) -> RgbColor {
        {
            let mut cache = self.accent_cache.lock().await;
            if let Some(c) = cache.get(url) {
                return c.clone();
            }
            if cache.len() > 48 {
                cache.clear();
            }
            // Insert placeholder immediately so concurrent calls don't spawn duplicate fetches
            cache.insert(url.to_string(), RgbColor::default());
        }

        // Non-blocking background extraction so playback state returns in <1ms!
        let http = self.http.clone();
        let cache_arc = Arc::clone(&self.accent_cache);
        let app_arc = Arc::clone(&self.app_handle);
        let url_owned = url.to_string();
        tokio::spawn(async move {
            let color = match http.get(&url_owned).send().await {
                Ok(resp) if resp.status().is_success() => match resp.bytes().await {
                    Ok(b) => crate::smtc::extract_accent_color(&b),
                    Err(_) => RgbColor::default(),
                },
                _ => RgbColor::default(),
            };
            cache_arc.lock().await.insert(url_owned, color);
            Self::emit_event(&app_arc, "playback-updated").await;
        });

        RgbColor::default()
    }

    pub async fn is_actively_playing(&self) -> bool {
        if self.active_port().await.is_err() {
            return false;
        }
        let snap = self.snapshot.lock().await;
        snap.paired
            && snap.is_active
            && snap
                .last_state_json
                .as_ref()
                .and_then(|s| s["status"].as_str())
                == Some("playing")
    }

    pub async fn get_now_playing(&self) -> Option<NowPlayingState> {
        let port = self.active_port().await.ok()?;
        let (paired, cached_state, quality) = {
            let snap = self.snapshot.lock().await;
            (
                snap.paired,
                snap.last_state_json.clone(),
                snap.stream_quality.clone(),
            )
        };
        if !paired {
            return None;
        }

        // Fast path: read live push state maintained by the persistent WebSocket (zero TCP/WS overhead!)
        let state = match cached_state {
            Some(val) => val,
            None => {
                let val = ws_rpc_on_port(
                    port,
                    json!({"command": "get_state"}),
                    Some("playback_state"),
                )
                .await
                .ok()?;
                let mut snap = self.snapshot.lock().await;
                if let Some(act) = val["is_active"].as_bool() {
                    snap.is_active = act;
                }
                snap.last_state_json = Some(val.clone());
                val
            }
        };

        let small_cover_url = entity_small_cover(&state["item"]);
        let accent = if let Some(ref url) = small_cover_url {
            self.accent_for_url(url).await
        } else {
            RgbColor::default()
        };
        parse_soloist_playback_state(&state, accent, quality.as_deref())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_documented_audio_quality_tiers() {
        assert_eq!(
            format_audio_quality(&json!({"tier": "lossless", "source_bit_depth": 24})).as_deref(),
            Some("Lossless 24-bit")
        );
        assert_eq!(
            format_audio_quality(&json!({"tier": "lossless", "source_bit_depth": null})).as_deref(),
            Some("Lossless")
        );
        assert_eq!(
            format_audio_quality(&json!({"tier": "very_high"})).as_deref(),
            Some("Muy alta 320k")
        );
        assert_eq!(format_audio_quality(&json!({"tier": "unknown"})), None);
        assert_eq!(format_audio_quality(&Value::Null), None);
    }

    #[test]
    fn parses_documented_soloist_decorations_playback_state() {
        let state = json!({
            "type": "playback_state",
            "is_active": true,
            "status": "playing",
            "volume": 64,
            "position": { "position_ms": 14200, "speed": 0.0, "timestamp_ms": 0 },
            "context": { "uri": "spotify:playlist:abc", "entity_type": "playlist" },
            "options": { "shuffle": true, "repeat": "track" },
            "item": {
                "uri": "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
                "entity_type": "track",
                "decorations": {
                    "identity": { "name": "Never Gonna Give You Up" },
                    "playback": {
                        "duration_ms": 213573,
                        "content_ratings": ["explicit"]
                    },
                    "parent": {
                        "entity": {
                            "uri": "spotify:album:xyz",
                            "decorations": { "identity": { "name": "Whenever You Need Somebody" } }
                        }
                    },
                    "creators": [
                        {
                            "entity": {
                                "uri": "spotify:artist:1",
                                "decorations": { "identity": { "name": "Rick Astley" } }
                            }
                        }
                    ],
                    "visual_identity": {
                        "cover": [
                            { "size": "small", "url": "https://img.example/64.jpg" },
                            { "size": "large", "url": "https://img.example/640.jpg" }
                        ]
                    }
                }
            }
        });

        let parsed = parse_soloist_playback_state(
            &state,
            RgbColor { r: 29, g: 185, b: 84 },
            Some("FLAC Lossless · 44.1 kHz"),
        )
        .expect("should parse active playback state");

        assert!(parsed.is_playing);
        assert_eq!(parsed.progress_ms, 14200);
        assert_eq!(parsed.duration_ms, 213573);
        assert_eq!(parsed.volume_percent, 64);
        assert!(parsed.shuffle);
        assert_eq!(parsed.repeat_mode, "track");
        assert_eq!(
            parsed.device_name.as_deref(),
            Some("Rustify Soloist · FLAC Lossless · 44.1 kHz")
        );

        let tr = parsed.track.expect("track present");
        assert_eq!(tr.id, "4uLU6hMCjMI75M1A2tKUQC");
        assert_eq!(tr.title, "Never Gonna Give You Up");
        assert_eq!(tr.artist, "Rick Astley");
        assert_eq!(tr.album, "Whenever You Need Somebody");
        assert!(tr.explicit);
        assert_eq!(tr.cover_url.as_deref(), Some("https://img.example/640.jpg"));
    }

    #[test]
    fn repeat_track_disables_context_repeat_first() {
        assert_eq!(
            repeat_commands("track"),
            vec![
                json!({"command": "set_repeat_context", "enabled": false}),
                json!({"command": "set_repeat_track", "enabled": true}),
            ]
        );
        assert_eq!(
            repeat_commands("context"),
            vec![
                json!({"command": "set_repeat_track", "enabled": false}),
                json!({"command": "set_repeat_context", "enabled": true}),
            ]
        );
    }

    #[tokio::test]
    async fn websocket_rpc_ignores_interleaved_events_until_matching_reply() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
            let msg = ws.next().await.unwrap().unwrap();
            let req: Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
            assert_eq!(req["type"], "command");
            assert_eq!(req["command"], "play");

            // Send an unrelated broadcast event first (as Soloist does on connect)
            ws.send(Message::Text(
                json!({"type": "auth_state", "logged_in": true})
                    .to_string()
                    .into(),
            ))
            .await
            .unwrap();

            // Then send the actual command_result
            ws.send(Message::Text(
                json!({"type": "command_result", "command": "play"})
                    .to_string()
                    .into(),
            ))
            .await
            .unwrap();
        });

        let resp = ws_rpc_on_port(port, json!({"command": "play"}), None)
            .await
            .expect("RPC should succeed");
        assert_eq!(resp["command"], "play");
        server.await.unwrap();
    }

    #[test]
    fn soloist_cache_size_meets_minimum_constraint() {
        let size: u32 = SOLOIST_CACHE_SIZE_MB
            .parse()
            .expect("SOLOIST_CACHE_SIZE_MB must be numeric");
        assert!(
            size == 0 || size >= 100,
            "Soloist requires --cache-size to be 0 or >= 100, got {}",
            size
        );
    }
}
