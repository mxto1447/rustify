use crate::models::{AppSettings, TrackInfo};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

#[derive(Debug, Clone, PartialEq, Eq)]
struct PresenceSignature {
    enabled: bool,
    client_id: String,
    track_id: String,
    is_playing: bool,
    show_album: bool,
    small_badge: String,
    start_bucket_sec: i64,
}

struct RpcInner {
    #[cfg(windows)]
    pipe: Option<std::fs::File>,
    connected_client_id: String,
    last_sig: Option<PresenceSignature>,
    nonce: u64,
}

impl Default for RpcInner {
    fn default() -> Self {
        Self {
            #[cfg(windows)]
            pipe: None,
            connected_client_id: String::new(),
            last_sig: None,
            nonce: 0,
        }
    }
}

pub struct DiscordRpcManager {
    inner: Arc<Mutex<RpcInner>>,
}

impl DiscordRpcManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(RpcInner::default())),
        }
    }

    pub async fn sync_presence(
        &self,
        settings: &AppSettings,
        track: Option<&TrackInfo>,
        is_playing: bool,
        progress_ms: u64,
        duration_ms: u64,
    ) {
        let enabled = settings.discord_rpc_enabled;
        let client_id = if settings.discord_client_id.trim().is_empty() {
            "1336795384136278046".to_string()
        } else {
            settings.discord_client_id.trim().to_string()
        };

        let now_sec = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        let (track_id, start_bucket_sec) = match track {
            Some(t) if enabled && is_playing => {
                let start_sec = now_sec - (progress_ms / 1000) as i64;
                // Bucket to 5-second windows so minor polling drift doesn't spam Discord IPC
                (t.id.clone(), start_sec / 5)
            }
            Some(t) if enabled => (t.id.clone(), 0),
            _ => (String::new(), 0),
        };

        let sig = PresenceSignature {
            enabled,
            client_id: client_id.clone(),
            track_id,
            is_playing,
            show_album: settings.discord_show_album,
            small_badge: settings.discord_small_badge.clone(),
            start_bucket_sec,
        };

        let activity_payload = if enabled && is_playing {
            track.map(|t| {
                build_activity_json(
                    t,
                    now_sec,
                    progress_ms,
                    duration_ms,
                    settings.discord_show_album,
                    &settings.discord_small_badge,
                )
            })
        } else {
            None
        };

        let inner_arc = self.inner.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let mut guard = inner_arc.blocking_lock();
            if guard.last_sig.as_ref() == Some(&sig) {
                return;
            }
            guard.last_sig = Some(sig);

            #[cfg(windows)]
            {
                if !enabled {
                    if let Some(mut pipe) = guard.pipe.take() {
                        let nonce = next_nonce(&mut guard.nonce);
                        let _ = send_set_activity(&mut pipe, None, nonce);
                    }
                    guard.connected_client_id.clear();
                    return;
                }

                if guard.connected_client_id != client_id {
                    guard.pipe = None;
                    guard.connected_client_id.clear();
                }

                if guard.pipe.is_none() {
                    if let Some(pipe) = connect_discord_pipe(&client_id) {
                        guard.pipe = Some(pipe);
                        guard.connected_client_id = client_id.clone();
                    } else {
                        // Discord isn't running; allow retry on next state change
                        guard.last_sig = None;
                        return;
                    }
                }

                let nonce = next_nonce(&mut guard.nonce);
                if let Some(ref mut pipe) = guard.pipe {
                    if send_set_activity(pipe, activity_payload, nonce).is_err() {
                        guard.pipe = None;
                        guard.connected_client_id.clear();
                        guard.last_sig = None;
                    }
                }
            }

            #[cfg(not(windows))]
            {
                let _ = activity_payload;
            }
        })
        .await;
    }
}

fn next_nonce(counter: &mut u64) -> u64 {
    *counter = counter.wrapping_add(1);
    *counter
}

fn build_activity_json(
    track: &TrackInfo,
    now_sec: i64,
    progress_ms: u64,
    duration_ms: u64,
    show_album: bool,
    small_badge: &str,
) -> Value {
    let start_sec = now_sec.saturating_sub((progress_ms / 1000) as i64);
    let end_sec = if duration_ms > 0 {
        Some(start_sec + (duration_ms / 1000) as i64)
    } else {
        None
    };

    let mut assets = serde_json::Map::new();
    if let Some(ref cover) = track.cover_url {
        if cover.starts_with("http://") || cover.starts_with("https://") {
            assets.insert("large_image".to_string(), json!(cover));
        }
    }
    if show_album && !track.album.trim().is_empty() {
        assets.insert("large_text".to_string(), json!(track.album));
    }
    match small_badge {
        "source" => {
            let label = match track.source.as_str() {
                "youtube" => "YouTube Music · Rustify",
                "local" => "Archivo local · Rustify",
                "smtc" => "Windows Media · Rustify",
                _ => "Spotify · Rustify",
            };
            assets.insert("small_text".to_string(), json!(label));
        }
        "rustify" => {
            assets.insert("small_text".to_string(), json!("Rustify"));
        }
        _ => {}
    }

    let mut activity = serde_json::Map::new();
    activity.insert("type".to_string(), json!(2)); // Listening
    activity.insert("details".to_string(), json!(truncate_str(&track.title, 120)));
    let state_text = if track.artist.trim().is_empty() {
        "Rustify".to_string()
    } else {
        truncate_str(&track.artist, 120)
    };
    activity.insert("state".to_string(), json!(state_text));

    let mut timestamps = serde_json::Map::new();
    timestamps.insert("start".to_string(), json!(start_sec));
    if let Some(end) = end_sec {
        timestamps.insert("end".to_string(), json!(end));
    }
    activity.insert("timestamps".to_string(), Value::Object(timestamps));

    if !assets.is_empty() {
        activity.insert("assets".to_string(), Value::Object(assets));
    }

    Value::Object(activity)
}

fn truncate_str(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

#[cfg(windows)]
fn connect_discord_pipe(client_id: &str) -> Option<std::fs::File> {
    for idx in 0..10 {
        let path = format!(r"\\.\pipe\discord-ipc-{}", idx);
        if let Ok(mut file) = std::fs::OpenOptions::new().read(true).write(true).open(&path) {
            let handshake = json!({
                "v": 1,
                "client_id": client_id,
            });
            if write_ipc_frame(&mut file, 0, &handshake).is_ok() {
                let _ = read_ipc_frame(&mut file);
                return Some(file);
            }
        }
    }
    None
}

#[cfg(windows)]
fn send_set_activity(
    pipe: &mut std::fs::File,
    activity: Option<Value>,
    nonce: u64,
) -> std::io::Result<()> {
    let pid = std::process::id();
    let payload = json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": pid,
            "activity": activity,
        },
        "nonce": format!("rustify-{}", nonce),
    });
    write_ipc_frame(pipe, 1, &payload)?;
    let _ = read_ipc_frame(pipe);
    Ok(())
}

#[cfg(windows)]
fn write_ipc_frame(pipe: &mut std::fs::File, opcode: u32, payload: &Value) -> std::io::Result<()> {
    let body = payload.to_string();
    let bytes = body.as_bytes();
    let mut header = [0u8; 8];
    header[0..4].copy_from_slice(&opcode.to_le_bytes());
    header[4..8].copy_from_slice(&(bytes.len() as u32).to_le_bytes());
    pipe.write_all(&header)?;
    pipe.write_all(bytes)?;
    pipe.flush()?;
    Ok(())
}

#[cfg(windows)]
fn read_ipc_frame(pipe: &mut std::fs::File) -> std::io::Result<(u32, String)> {
    let mut header = [0u8; 8];
    pipe.read_exact(&mut header)?;
    let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    let capped = len.min(65536);
    let mut buf = vec![0u8; capped];
    if capped > 0 {
        pipe.read_exact(&mut buf)?;
    }
    Ok((opcode, String::from_utf8_lossy(&buf).to_string()))
}
