use crate::models::{
    JamParticipant, JamPermissions, JamReaction, JamStateSnapshot, NowPlayingState, TrackInfo,
};
use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{Html, IntoResponse, Json},
    routing::{get, post},
    Router,
};
use rand::Rng;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::net::UdpSocket;
use std::sync::{Arc, OnceLock, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;
use tower_http::cors::{Any, CorsLayer};

const DEFAULT_JAM_PORT: u16 = 14280;
const PARTICIPANT_IDLE_SECS: u64 = 90;
const MAX_REACTIONS: usize = 30;

static GUEST_HTTP: OnceLock<Client> = OnceLock::new();

fn guest_client() -> &'static Client {
    GUEST_HTTP.get_or_init(|| {
        Client::builder()
            .timeout(Duration::from_secs(6))
            .pool_max_idle_per_host(2)
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn generate_room_code() -> String {
    const CHARSET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut rng = rand::thread_rng();
    let suffix: String = (0..4)
        .map(|_| CHARSET[rng.gen_range(0..CHARSET.len())] as char)
        .collect();
    format!("RUST-{suffix}")
}

fn generate_id(prefix: &str) -> String {
    let mut rng = rand::thread_rng();
    let num: u32 = rng.gen();
    format!("{prefix}-{num:08x}")
}

pub fn detect_lan_ip() -> String {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip();
                if !ip.is_loopback() {
                    return ip.to_string();
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

pub fn vote_skip_threshold(participant_count: usize) -> usize {
    (participant_count.max(1) + 1) / 2
}

#[derive(Default)]
struct JamRoomInner {
    active: bool,
    host_name: String,
    room_code: String,
    lan_ip: String,
    port: u16,
    permissions: JamPermissions,
    now_playing: Option<NowPlayingState>,
    active_track_key: Option<String>,
    queue: Vec<TrackInfo>,
    current_lyric: Option<String>,
    participants: Vec<JamParticipant>,
    vote_skips: HashSet<String>,
    reactions: Vec<JamReaction>,
}

impl JamRoomInner {
    fn prune_stale_participants(&mut self, now: u64) {
        let before = self.participants.len();
        self.participants
            .retain(|p| now.saturating_sub(p.last_seen_epoch) <= PARTICIPANT_IDLE_SECS);
        if self.participants.len() != before {
            let active_ids: HashSet<&str> =
                self.participants.iter().map(|p| p.id.as_str()).collect();
            self.vote_skips.retain(|id| active_ids.contains(id.as_str()));
        }
    }

    fn snapshot(&self) -> JamStateSnapshot {
        let lan_url = if self.active && self.port > 0 {
            format!("http://{}:{}", self.lan_ip, self.port)
        } else {
            String::new()
        };
        let join_url = if !lan_url.is_empty() {
            format!("{}/?code={}", lan_url, self.room_code)
        } else {
            String::new()
        };
        JamStateSnapshot {
            active: self.active,
            host_name: self.host_name.clone(),
            room_code: self.room_code.clone(),
            lan_url,
            join_url,
            port: self.port,
            permissions: self.permissions.clone(),
            now_playing: self.now_playing.clone(),
            queue: self.queue.clone(),
            current_lyric: self.current_lyric.clone(),
            participants: self.participants.clone(),
            vote_skip_count: self.vote_skips.len(),
            vote_skip_required: vote_skip_threshold(self.participants.len()),
            reactions: self.reactions.clone(),
        }
    }
}

pub struct LanJamManager {
    room: Arc<RwLock<JamRoomInner>>,
    app_handle: Arc<RwLock<Option<AppHandle>>>,
    shutdown_tx: Arc<RwLock<Option<oneshot::Sender<()>>>>,
}

impl LanJamManager {
    pub fn new() -> Self {
        Self {
            room: Arc::new(RwLock::new(JamRoomInner::default())),
            app_handle: Arc::new(RwLock::new(None)),
            shutdown_tx: Arc::new(RwLock::new(None)),
        }
    }

    pub fn set_app_handle(&self, handle: AppHandle) {
        if let Ok(mut guard) = self.app_handle.write() {
            *guard = Some(handle);
        }
    }

    fn emit_action(&self, payload: serde_json::Value) {
        if let Ok(guard) = self.app_handle.read() {
            if let Some(ref handle) = *guard {
                let _ = handle.emit("jam-action", payload);
            }
        }
    }

    pub fn status(&self) -> JamStateSnapshot {
        let now = now_epoch();
        if let Ok(mut guard) = self.room.write() {
            guard.prune_stale_participants(now);
            guard.snapshot()
        } else {
            JamRoomInner::default().snapshot()
        }
    }

    pub async fn start_host(
        self: &Arc<Self>,
        host_name: String,
        permissions: Option<JamPermissions>,
    ) -> Result<JamStateSnapshot, String> {
        {
            let existing = self.status();
            if existing.active {
                return Ok(existing);
            }
        }

        let listener = match tokio::net::TcpListener::bind(("0.0.0.0", DEFAULT_JAM_PORT)).await {
            Ok(l) => l,
            Err(_) => tokio::net::TcpListener::bind("0.0.0.0:0")
                .await
                .map_err(|e| format!("No se pudo iniciar servidor LAN Jam: {e}"))?,
        };
        let port = listener
            .local_addr()
            .map_err(|e| format!("No se pudo obtener puerto LAN: {e}"))?
            .port();
        let lan_ip = detect_lan_ip();
        let code = generate_room_code();
        let clean_host = if host_name.trim().is_empty() {
            "Host Rustify".to_string()
        } else {
            host_name.trim().to_string()
        };

        {
            let mut guard = self.room.write().map_err(|e| e.to_string())?;
            guard.active = true;
            guard.host_name = clean_host;
            guard.room_code = code;
            guard.lan_ip = lan_ip;
            guard.port = port;
            guard.permissions = permissions.unwrap_or_default();
            guard.participants.clear();
            guard.vote_skips.clear();
            guard.reactions.clear();
        }

        let (tx, rx) = oneshot::channel::<()>();
        if let Ok(mut s_guard) = self.shutdown_tx.write() {
            if let Some(old_tx) = s_guard.take() {
                let _ = old_tx.send(());
            }
            *s_guard = Some(tx);
        }

        let mgr = Arc::clone(self);
        let cors = CorsLayer::new()
            .allow_origin(Any)
            .allow_methods(Any)
            .allow_headers(Any);
        let app = Router::new()
            .route("/", get(serve_mobile_ui))
            .route("/api/state", get(api_get_state))
            .route("/api/join", post(api_join))
            .route("/api/control", post(api_control))
            .route("/api/search", get(api_search))
            .route("/api/queue/add", post(api_queue_add))
            .route("/api/vote-skip", post(api_vote_skip))
            .route("/api/react", post(api_react))
            .layer(cors)
            .with_state(mgr);

        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    let _ = rx.await;
                })
                .await;
        });

        Ok(self.status())
    }

    pub fn stop_host(&self) -> JamStateSnapshot {
        if let Ok(mut s_guard) = self.shutdown_tx.write() {
            if let Some(tx) = s_guard.take() {
                let _ = tx.send(());
            }
        }
        if let Ok(mut guard) = self.room.write() {
            guard.active = false;
            guard.port = 0;
            guard.participants.clear();
            guard.vote_skips.clear();
            guard.reactions.clear();
            guard.snapshot()
        } else {
            JamRoomInner::default().snapshot()
        }
    }

    pub fn update_permissions(&self, permissions: JamPermissions) -> JamStateSnapshot {
        if let Ok(mut guard) = self.room.write() {
            guard.permissions = permissions;
        }
        self.status()
    }

    pub fn sync_state(
        &self,
        now_playing: NowPlayingState,
        queue: Vec<TrackInfo>,
        current_lyric: Option<String>,
    ) {
        if let Ok(mut guard) = self.room.write() {
            let track_key = now_playing
                .track
                .as_ref()
                .map(|t| format!("{}:{}", t.source, t.id));
            if track_key != guard.active_track_key {
                guard.active_track_key = track_key;
                guard.vote_skips.clear();
            }
            guard.now_playing = Some(now_playing);
            guard.queue = queue;
            guard.current_lyric = current_lyric;
        }
    }

    pub fn kick_guest(&self, guest_id: &str) -> JamStateSnapshot {
        if let Ok(mut guard) = self.room.write() {
            guard.participants.retain(|p| p.id != guest_id);
            guard.vote_skips.remove(guest_id);
        }
        self.status()
    }

    pub fn host_react(&self, emoji: String, sender: String) -> JamStateSnapshot {
        let clean_emoji = emoji.trim().to_string();
        if !clean_emoji.is_empty() {
            let reaction = JamReaction {
                id: generate_id("rx"),
                emoji: clean_emoji.clone(),
                sender: sender.clone(),
                timestamp_epoch: now_epoch(),
            };
            if let Ok(mut guard) = self.room.write() {
                guard.reactions.push(reaction.clone());
                if guard.reactions.len() > MAX_REACTIONS {
                    let excess = guard.reactions.len() - MAX_REACTIONS;
                    guard.reactions.drain(0..excess);
                }
            }
            self.emit_action(serde_json::json!({
                "kind": "reaction",
                "emoji": clean_emoji,
                "sender": sender,
            }));
        }
        self.status()
    }

    fn verify_code(&self, code: &str) -> bool {
        if let Ok(guard) = self.room.read() {
            guard.active && guard.room_code.eq_ignore_ascii_case(code.trim())
        } else {
            false
        }
    }
}

#[derive(Deserialize)]
struct CodeQuery {
    code: Option<String>,
    guest_id: Option<String>,
}

#[derive(Deserialize)]
struct SearchQuery {
    code: Option<String>,
    q: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct JoinBody {
    code: String,
    name: String,
}

#[derive(Deserialize, Serialize)]
struct ControlBody {
    code: String,
    guest_id: Option<String>,
    action: String,
    value: Option<f64>,
}

#[derive(Deserialize, Serialize)]
struct QueueAddBody {
    code: String,
    guest_id: Option<String>,
    track: TrackInfo,
}

#[derive(Deserialize, Serialize)]
struct VoteSkipBody {
    code: String,
    guest_id: String,
}

#[derive(Deserialize, Serialize)]
struct ReactBody {
    code: String,
    guest_id: Option<String>,
    emoji: String,
}

async fn serve_mobile_ui() -> Html<&'static str> {
    Html(MOBILE_COMPANION_HTML)
}

async fn api_get_state(
    State(mgr): State<Arc<LanJamManager>>,
    Query(q): Query<CodeQuery>,
) -> impl IntoResponse {
    let code = q.code.as_deref().unwrap_or("");
    if !mgr.verify_code(code) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "Código de sala inválido" })),
        )
            .into_response();
    }
    let now = now_epoch();
    if let Ok(mut guard) = mgr.room.write() {
        guard.prune_stale_participants(now);
        if let Some(ref gid) = q.guest_id {
            if let Some(p) = guard.participants.iter_mut().find(|p| p.id == *gid) {
                p.last_seen_epoch = now;
            }
        }
        return Json(guard.snapshot()).into_response();
    }
    StatusCode::INTERNAL_SERVER_ERROR.into_response()
}

async fn api_join(
    State(mgr): State<Arc<LanJamManager>>,
    Json(body): Json<JoinBody>,
) -> impl IntoResponse {
    if !mgr.verify_code(&body.code) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "Código de sala inválido" })),
        )
            .into_response();
    }
    let clean_name = {
        let t = body.name.trim();
        if t.is_empty() {
            "Invitado".to_string()
        } else {
            t.chars().take(28).collect()
        }
    };
    let guest_id = generate_id("g");
    let now = now_epoch();
    let snap = {
        let Ok(mut guard) = mgr.room.write() else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        guard.prune_stale_participants(now);
        guard.participants.push(JamParticipant {
            id: guest_id.clone(),
            name: clean_name.clone(),
            joined_at_epoch: now,
            last_seen_epoch: now,
        });
        guard.snapshot()
    };
    mgr.emit_action(serde_json::json!({
        "kind": "guest_joined",
        "guest_id": guest_id,
        "name": clean_name,
    }));
    Json(serde_json::json!({
        "guest_id": guest_id,
        "state": snap,
    }))
    .into_response()
}

async fn api_control(
    State(mgr): State<Arc<LanJamManager>>,
    Json(body): Json<ControlBody>,
) -> impl IntoResponse {
    if !mgr.verify_code(&body.code) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let allowed = mgr
        .room
        .read()
        .map(|g| g.permissions.allow_controls)
        .unwrap_or(false);
    if !allowed {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "El host desactivó el control remoto" })),
        )
            .into_response();
    }
    let sender = {
        let Ok(mut guard) = mgr.room.write() else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        let now = now_epoch();
        body.guest_id
            .as_ref()
            .and_then(|gid| {
                guard.participants.iter_mut().find(|p| p.id == *gid).map(|p| {
                    p.last_seen_epoch = now;
                    p.name.clone()
                })
            })
            .unwrap_or_else(|| "Invitado".to_string())
    };
    mgr.emit_action(serde_json::json!({
        "kind": "control",
        "action": body.action,
        "value": body.value,
        "sender": sender,
    }));
    Json(serde_json::json!({ "ok": true })).into_response()
}

async fn api_search(
    State(mgr): State<Arc<LanJamManager>>,
    Query(q): Query<SearchQuery>,
) -> impl IntoResponse {
    let code = q.code.as_deref().unwrap_or("");
    if !mgr.verify_code(code) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let allowed = mgr
        .room
        .read()
        .map(|g| g.permissions.allow_queue)
        .unwrap_or(false);
    if !allowed {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "El host desactivó añadir a la cola" })),
        )
            .into_response();
    }
    let query = q.q.unwrap_or_default();
    if query.trim().is_empty() {
        return Json(serde_json::json!({ "tracks": [] })).into_response();
    }
    match crate::youtube_music::search(query.trim()).await {
        Ok(res) => Json(serde_json::json!({ "tracks": res.tracks.into_iter().take(12).collect::<Vec<_>>() })).into_response(),
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}

async fn api_queue_add(
    State(mgr): State<Arc<LanJamManager>>,
    Json(body): Json<QueueAddBody>,
) -> impl IntoResponse {
    if !mgr.verify_code(&body.code) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let allowed = mgr
        .room
        .read()
        .map(|g| g.permissions.allow_queue)
        .unwrap_or(false);
    if !allowed {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "El host desactivó añadir a la cola" })),
        )
            .into_response();
    }
    let sender = {
        let Ok(mut guard) = mgr.room.write() else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        let now = now_epoch();
        body.guest_id
            .as_ref()
            .and_then(|gid| {
                guard.participants.iter_mut().find(|p| p.id == *gid).map(|p| {
                    p.last_seen_epoch = now;
                    p.name.clone()
                })
            })
            .unwrap_or_else(|| "Invitado".to_string())
    };
    mgr.emit_action(serde_json::json!({
        "kind": "queue_add",
        "track": body.track,
        "sender": sender,
    }));
    Json(serde_json::json!({ "ok": true })).into_response()
}

async fn api_vote_skip(
    State(mgr): State<Arc<LanJamManager>>,
    Json(body): Json<VoteSkipBody>,
) -> impl IntoResponse {
    if !mgr.verify_code(&body.code) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let (triggered, sender, snap) = {
        let Ok(mut guard) = mgr.room.write() else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        if !guard.permissions.allow_vote_skip {
            return (
                StatusCode::FORBIDDEN,
                Json(serde_json::json!({ "error": "Vote-Skip desactivado por el host" })),
            )
                .into_response();
        }
        let now = now_epoch();
        guard.prune_stale_participants(now);
        let sender = guard
            .participants
            .iter_mut()
            .find(|p| p.id == body.guest_id)
            .map(|p| {
                p.last_seen_epoch = now;
                p.name.clone()
            })
            .unwrap_or_else(|| "Invitado".to_string());
        if guard.vote_skips.contains(&body.guest_id) {
            guard.vote_skips.remove(&body.guest_id);
        } else {
            guard.vote_skips.insert(body.guest_id.clone());
        }
        let req = vote_skip_threshold(guard.participants.len());
        let triggered = guard.vote_skips.len() >= req;
        if triggered {
            guard.vote_skips.clear();
        }
        (triggered, sender, guard.snapshot())
    };

    if triggered {
        mgr.emit_action(serde_json::json!({
            "kind": "vote_skip_triggered",
            "sender": sender,
        }));
    }
    Json(serde_json::json!({ "triggered": triggered, "state": snap })).into_response()
}

async fn api_react(
    State(mgr): State<Arc<LanJamManager>>,
    Json(body): Json<ReactBody>,
) -> impl IntoResponse {
    if !mgr.verify_code(&body.code) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let emoji: String = body.emoji.trim().chars().take(8).collect();
    if emoji.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let sender = {
        let Ok(mut guard) = mgr.room.write() else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        let now = now_epoch();
        let name = body
            .guest_id
            .as_ref()
            .and_then(|gid| {
                guard.participants.iter_mut().find(|p| p.id == *gid).map(|p| {
                    p.last_seen_epoch = now;
                    p.name.clone()
                })
            })
            .unwrap_or_else(|| "Invitado".to_string());
        guard.reactions.push(JamReaction {
            id: generate_id("rx"),
            emoji: emoji.clone(),
            sender: name.clone(),
            timestamp_epoch: now,
        });
        if guard.reactions.len() > MAX_REACTIONS {
            let excess = guard.reactions.len() - MAX_REACTIONS;
            guard.reactions.drain(0..excess);
        }
        name
    };
    mgr.emit_action(serde_json::json!({
        "kind": "reaction",
        "emoji": emoji,
        "sender": sender,
    }));
    Json(serde_json::json!({ "ok": true })).into_response()
}

// ==================== DESKTOP GUEST CLIENT HELPERS ====================

fn normalize_host_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Introduce la URL de la sala Jam".to_string());
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("http://{trimmed}"))
    }
}

#[derive(Deserialize, Serialize)]
pub struct RemoteJoinResponse {
    pub guest_id: String,
    pub state: JamStateSnapshot,
}

pub async fn jam_join_remote(
    host_url: &str,
    room_code: &str,
    nickname: &str,
) -> Result<RemoteJoinResponse, String> {
    let base = normalize_host_url(host_url)?;
    let resp = guest_client()
        .post(format!("{base}/api/join"))
        .json(&JoinBody {
            code: room_code.trim().to_string(),
            name: nickname.trim().to_string(),
        })
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar al Jam: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Sala rechazada ({}): revisa el código", resp.status()));
    }
    resp.json::<RemoteJoinResponse>()
        .await
        .map_err(|e| format!("Respuesta inválida del Jam: {e}"))
}

pub async fn jam_poll_remote(
    host_url: &str,
    room_code: &str,
    guest_id: &str,
) -> Result<JamStateSnapshot, String> {
    let base = normalize_host_url(host_url)?;
    let resp = guest_client()
        .get(format!("{base}/api/state"))
        .query(&[("code", room_code.trim()), ("guest_id", guest_id.trim())])
        .send()
        .await
        .map_err(|e| format!("Error al actualizar Jam: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Estado de Jam no disponible ({})", resp.status()));
    }
    resp.json::<JamStateSnapshot>()
        .await
        .map_err(|e| format!("Error al leer estado Jam: {e}"))
}

pub async fn jam_remote_control(
    host_url: &str,
    room_code: &str,
    guest_id: &str,
    action: &str,
    value: Option<f64>,
) -> Result<(), String> {
    let base = normalize_host_url(host_url)?;
    let resp = guest_client()
        .post(format!("{base}/api/control"))
        .json(&ControlBody {
            code: room_code.trim().to_string(),
            guest_id: Some(guest_id.to_string()),
            action: action.to_string(),
            value,
        })
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Acción denegada ({})", resp.status()));
    }
    Ok(())
}

pub async fn jam_remote_queue_add(
    host_url: &str,
    room_code: &str,
    guest_id: &str,
    track: TrackInfo,
) -> Result<(), String> {
    let base = normalize_host_url(host_url)?;
    let resp = guest_client()
        .post(format!("{base}/api/queue/add"))
        .json(&QueueAddBody {
            code: room_code.trim().to_string(),
            guest_id: Some(guest_id.to_string()),
            track,
        })
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("No se pudo añadir a la cola ({})", resp.status()));
    }
    Ok(())
}

pub async fn jam_remote_vote_skip(
    host_url: &str,
    room_code: &str,
    guest_id: &str,
) -> Result<bool, String> {
    let base = normalize_host_url(host_url)?;
    let resp = guest_client()
        .post(format!("{base}/api/vote-skip"))
        .json(&VoteSkipBody {
            code: room_code.trim().to_string(),
            guest_id: guest_id.to_string(),
        })
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("No se pudo votar ({})", resp.status()));
    }
    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(val.get("triggered").and_then(|v| v.as_bool()).unwrap_or(false))
}

pub async fn jam_remote_react(
    host_url: &str,
    room_code: &str,
    guest_id: &str,
    emoji: &str,
) -> Result<(), String> {
    let base = normalize_host_url(host_url)?;
    let resp = guest_client()
        .post(format!("{base}/api/react"))
        .json(&ReactBody {
            code: room_code.trim().to_string(),
            guest_id: Some(guest_id.to_string()),
            emoji: emoji.to_string(),
        })
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("No se pudo enviar reacción ({})", resp.status()));
    }
    Ok(())
}

const MOBILE_COMPANION_HTML: &str = r#"<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
  <title>Rustify Jam · Control Remoto</title>
  <style>
    :root { --bg:#07090f; --card:#101624; --border:rgba(255,255,255,.1); --ink:#f5f7fc; --muted:#9aa7bd; --accent:#2dd4bf; }
    * { box-sizing:border-box; margin:0; padding:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    body { background:radial-gradient(circle at top,#132238 0%,var(--bg) 55%); color:var(--ink); min-height:100vh; padding:16px; }
    .wrap { max-width:460px; margin:0 auto; display:flex; flex-direction:column; gap:14px; }
    .card { background:rgba(16,22,36,.92); border:1px solid var(--border); border-radius:18px; padding:16px; box-shadow:0 16px 40px rgba(0,0,0,.45); }
    .brand { display:flex; align-items:center; justify-content:space-between; font-weight:700; font-size:15px; }
    .pill { font-size:11px; padding:3px 9px; border-radius:999px; background:rgba(45,212,191,.16); color:var(--accent); border:1px solid rgba(45,212,191,.35); }
    .np { display:flex; gap:12px; align-items:center; }
    .cover { width:68px; height:68px; border-radius:12px; object-fit:cover; background:rgba(255,255,255,.06); flex-shrink:0; }
    .title { font-size:16px; font-weight:700; line-height:1.25; }
    .artist { font-size:13px; color:var(--muted); margin-top:2px; }
    .lyric { font-size:12px; color:var(--accent); margin-top:6px; font-style:italic; }
    .bar { height:4px; border-radius:999px; background:rgba(255,255,255,.12); overflow:hidden; margin-top:12px; }
    .bar > div { height:100%; background:var(--accent); width:0%; transition:width .4s linear; }
    .controls { display:flex; align-items:center; justify-content:center; gap:14px; margin-top:14px; }
    button { border:none; border-radius:12px; padding:10px 14px; font-weight:600; cursor:pointer; background:rgba(255,255,255,.08); color:var(--ink); }
    button.primary { background:var(--accent); color:#061214; }
    button.play { width:52px; height:52px; border-radius:50%; font-size:18px; background:#fff; color:#07090f; }
    input[type="text"], input[type="range"] { width:100%; }
    input[type="text"] { background:rgba(255,255,255,.06); border:1px solid var(--border); border-radius:10px; padding:10px 12px; color:var(--ink); outline:none; }
    .row { display:flex; gap:8px; align-items:center; }
    .reacts { display:flex; justify-content:space-between; gap:6px; }
    .reacts button { flex:1; font-size:18px; padding:8px 0; }
    .list { display:flex; flex-direction:column; gap:8px; margin-top:10px; max-height:240px; overflow:auto; }
    .track { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 10px; border-radius:10px; background:rgba(255,255,255,.04); }
    .track small { color:var(--muted); display:block; }
    .err { color:#fca5a5; font-size:12px; margin-top:6px; }
    .hidden { display:none; }
  </style>
</head>
<body>
<div class="wrap">
  <div class="brand">
    <span>Rustify Jam · Móvil</span>
    <span class="pill" id="roomPill">Desconectado</span>
  </div>

  <div class="card" id="joinCard">
    <div style="font-weight:700;margin-bottom:8px;">Unirse a la sala</div>
    <div style="display:flex;flex-direction:column;gap:8px;">
      <input id="codeInput" type="text" placeholder="Código (ej. RUST-XXXX)" />
      <input id="nameInput" type="text" placeholder="Tu nombre" value="Móvil" />
      <button class="primary" onclick="joinRoom()">Entrar al Jam</button>
      <div class="err" id="joinErr"></div>
    </div>
  </div>

  <div id="roomUi" class="hidden" style="display:flex;flex-direction:column;gap:14px;">
    <div class="card">
      <div class="np">
        <img id="cover" class="cover" alt="" />
        <div style="min-width:0;flex:1;">
          <div id="trackTitle" class="title">Sin reproducción</div>
          <div id="trackArtist" class="artist">—</div>
          <div id="lyricLine" class="lyric"></div>
        </div>
      </div>
      <div class="bar"><div id="progFill"></div></div>
      <div id="ctrlBox">
        <div class="controls">
          <button onclick="sendCtrl('prev')">⏮</button>
          <button class="play" id="playBtn" onclick="sendCtrl('play_pause')">⏯</button>
          <button onclick="sendCtrl('next')">⏭</button>
        </div>
        <div class="row" style="margin-top:12px;">
          <span style="font-size:12px;color:var(--muted);">Vol</span>
          <input id="volSlider" type="range" min="0" max="100" value="80" onchange="sendCtrl('volume', Number(this.value))" />
        </div>
      </div>
      <div class="row" style="margin-top:12px;">
        <button id="voteBtn" style="flex:1;" onclick="voteSkip()">Votar saltar pista</button>
      </div>
    </div>

    <div class="card">
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Reacciones en vivo</div>
      <div class="reacts">
        <button onclick="sendReact('🔥')">🔥</button>
        <button onclick="sendReact('❤️')">❤️</button>
        <button onclick="sendReact('🎵')">🎵</button>
        <button onclick="sendReact('🙌')">🙌</button>
        <button onclick="sendReact('😮')">😮</button>
      </div>
    </div>

    <div class="card" id="searchCard">
      <div style="font-size:13px;font-weight:700;margin-bottom:8px;">Añadir canción a la cola (YT Music)</div>
      <div class="row">
        <input id="qInput" type="text" placeholder="Buscar canción o artista..." onkeydown="if(event.key==='Enter')searchTracks()" />
        <button class="primary" onclick="searchTracks()">Buscar</button>
      </div>
      <div id="searchList" class="list"></div>
    </div>

    <div class="card">
      <div style="font-size:12px;color:var(--muted);" id="partTitle">Participantes</div>
      <div id="partList" style="font-size:13px;margin-top:6px;"></div>
    </div>
  </div>
</div>

<script>
const params = new URLSearchParams(location.search);
const codeInput = document.getElementById('codeInput');
if (params.get('code')) codeInput.value = params.get('code');
let roomCode = '', guestId = '', pollTimer = null;

async function joinRoom() {
  const code = codeInput.value.trim();
  const name = document.getElementById('nameInput').value.trim() || 'Móvil';
  document.getElementById('joinErr').textContent = '';
  try {
    const res = await fetch('/api/join', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ code, name })
    });
    const data = await res.json();
    if (!res.ok) { document.getElementById('joinErr').textContent = data.error || 'Código inválido'; return; }
    roomCode = code; guestId = data.guest_id;
    document.getElementById('joinCard').classList.add('hidden');
    document.getElementById('roomUi').classList.remove('hidden');
    renderState(data.state);
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollState, 2000);
  } catch (e) { document.getElementById('joinErr').textContent = 'Sin conexión con Rustify'; }
}

async function pollState() {
  if (!roomCode) return;
  try {
    const res = await fetch('/api/state?code=' + encodeURIComponent(roomCode) + '&guest_id=' + encodeURIComponent(guestId));
    if (res.ok) renderState(await res.json());
  } catch {}
}

function renderState(s) {
  document.getElementById('roomPill').textContent = s.room_code + ' · ' + s.participants.length + ' conectados';
  const np = s.now_playing;
  const tr = np && np.track;
  document.getElementById('trackTitle').textContent = tr ? tr.title : 'Sin reproducción activa';
  document.getElementById('trackArtist').textContent = tr ? (tr.artist || tr.album || '') : 'Host: ' + s.host_name;
  document.getElementById('lyricLine').textContent = s.current_lyric || '';
  const cover = document.getElementById('cover');
  if (tr && tr.cover_url) { cover.src = tr.cover_url; cover.style.display = 'block'; } else { cover.style.display = 'none'; }
  const pct = np && np.duration_ms > 0 ? Math.min(100, Math.round((np.progress_ms / np.duration_ms) * 100)) : 0;
  document.getElementById('progFill').style.width = pct + '%';
  document.getElementById('playBtn').textContent = np && np.is_playing ? '⏸' : '▶';
  if (np && typeof np.volume_percent === 'number') document.getElementById('volSlider').value = np.volume_percent;
  document.getElementById('ctrlBox').style.display = s.permissions.allow_controls ? 'block' : 'none';
  document.getElementById('searchCard').style.display = s.permissions.allow_queue ? 'block' : 'none';
  const vb = document.getElementById('voteBtn');
  vb.style.display = s.permissions.allow_vote_skip ? 'block' : 'none';
  vb.textContent = 'Votar saltar (' + s.vote_skip_count + '/' + s.vote_skip_required + ')';
  document.getElementById('partTitle').textContent = 'En sala (' + s.participants.length + ')';
  document.getElementById('partList').textContent = s.participants.map(p => p.name).join(', ') || 'Solo host';
}

async function sendCtrl(action, value) {
  await fetch('/api/control', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ code: roomCode, guest_id: guestId, action, value }) });
  setTimeout(pollState, 300);
}
async function voteSkip() {
  await fetch('/api/vote-skip', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ code: roomCode, guest_id: guestId }) });
  pollState();
}
async function sendReact(emoji) {
  await fetch('/api/react', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ code: roomCode, guest_id: guestId, emoji }) });
}
async function searchTracks() {
  const q = document.getElementById('qInput').value.trim();
  if (!q) return;
  const list = document.getElementById('searchList');
  list.innerHTML = '<div style="color:var(--muted);font-size:12px;">Buscando...</div>';
  const res = await fetch('/api/search?code=' + encodeURIComponent(roomCode) + '&q=' + encodeURIComponent(q));
  const data = await res.json();
  list.innerHTML = '';
  (data.tracks || []).forEach(tr => {
    const row = document.createElement('div');
    row.className = 'track';
    const info = document.createElement('div');
    info.innerHTML = '<strong></strong><small></small>';
    info.querySelector('strong').textContent = tr.title;
    info.querySelector('small').textContent = tr.artist;
    const btn = document.createElement('button');
    btn.className = 'primary';
    btn.textContent = '+ Cola';
    btn.onclick = async () => {
      await fetch('/api/queue/add', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ code: roomCode, guest_id: guestId, track: tr }) });
      btn.textContent = '✓';
    };
    row.appendChild(info); row.appendChild(btn); list.appendChild(row);
  });
}
if (params.get('code')) { /* prefilled ready to join */ }
</script>
</body>
</html>
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn room_code_and_vote_skip_threshold_work() {
        let code = generate_room_code();
        assert!(code.starts_with("RUST-"));
        assert_eq!(code.len(), 9);
        assert_eq!(vote_skip_threshold(1), 1);
        assert_eq!(vote_skip_threshold(2), 1);
        assert_eq!(vote_skip_threshold(3), 2);
        assert_eq!(vote_skip_threshold(4), 2);
        assert_eq!(vote_skip_threshold(5), 3);
    }

    #[test]
    fn manager_verifies_code_and_prunes_stale() {
        let mgr = LanJamManager::new();
        {
            let mut g = mgr.room.write().unwrap();
            g.active = true;
            g.room_code = "RUST-AB12".to_string();
            g.participants.push(JamParticipant {
                id: "g1".into(),
                name: "Old".into(),
                joined_at_epoch: 10,
                last_seen_epoch: 10,
            });
            g.vote_skips.insert("g1".into());
        }
        assert!(mgr.verify_code("rust-ab12"));
        assert!(!mgr.verify_code("RUST-XXXX"));
        let snap = mgr.status();
        assert_eq!(snap.participants.len(), 0);
        assert_eq!(snap.vote_skip_count, 0);
    }
}
