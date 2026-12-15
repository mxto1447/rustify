use crate::config;
use crate::models::{AppSettings, PluginManifest, TrackInfo};
use reqwest::Client;
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::sync::Mutex;

static PLUGIN_HTTP: OnceLock<Client> = OnceLock::new();

fn plugin_http() -> &'static Client {
    PLUGIN_HTTP.get_or_init(|| {
        Client::builder()
            .user_agent(format!("Rustify/{} (Plugin-Runtime)", env!("CARGO_PKG_VERSION")))
            .timeout(Duration::from_secs(6))
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

pub fn plugins_dir() -> PathBuf {
    let dir = config::app_data_dir().join("plugins");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn obs_export_dir() -> PathBuf {
    let dir = config::app_data_dir().join("obs");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn sanitize_plugin_id(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    if clean.is_empty() {
        format!("plugin-{}", rand::random::<u32>())
    } else {
        clean
    }
}

pub fn list_user_plugins() -> Vec<PluginManifest> {
    let dir = plugins_dir();
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(&dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("json") {
            if let Ok(raw) = fs::read_to_string(&path) {
                if let Ok(manifest) = serde_json::from_str::<PluginManifest>(&raw) {
                    out.push(manifest);
                }
            }
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

pub fn save_user_plugin(mut manifest: PluginManifest) -> Result<PluginManifest, String> {
    manifest.id = sanitize_plugin_id(if manifest.id.trim().is_empty() {
        &manifest.name
    } else {
        &manifest.id
    });
    if manifest.name.trim().is_empty() {
        return Err("El plugin necesita un nombre.".to_string());
    }
    let path = plugins_dir().join(format!("{}.json", manifest.id));
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    config::write_atomic(&path, &bytes)?;
    Ok(manifest)
}

pub fn toggle_user_plugin(plugin_id: &str, enabled: bool) -> Result<PluginManifest, String> {
    let id = sanitize_plugin_id(plugin_id);
    let path = plugins_dir().join(format!("{}.json", id));
    let raw = fs::read_to_string(&path).map_err(|_| "Plugin no encontrado.".to_string())?;
    let mut manifest: PluginManifest = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    manifest.enabled = enabled;
    save_user_plugin(manifest)
}

pub fn delete_user_plugin(plugin_id: &str) -> Result<(), String> {
    let id = sanitize_plugin_id(plugin_id);
    let path = plugins_dir().join(format!("{}.json", id));
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn collect_active_custom_css(settings: &AppSettings) -> String {
    let mut chunks = Vec::new();
    if !settings.custom_css.trim().is_empty() {
        chunks.push(settings.custom_css.clone());
    }
    for plugin in list_user_plugins() {
        if plugin.enabled && plugin.kind == "theme_css" {
            if let Some(css) = plugin.custom_css.as_deref() {
                if !css.trim().is_empty() {
                    chunks.push(format!("/* Plugin: {} */\n{}", plugin.name, css));
                }
            }
        }
    }
    chunks.join("\n\n")
}

#[derive(Default)]
struct RuntimeState {
    last_key: Option<String>,
}

pub struct PluginRuntime {
    state: Arc<Mutex<RuntimeState>>,
}

impl PluginRuntime {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(RuntimeState::default())),
        }
    }

    pub async fn on_playback_update(
        &self,
        settings: &AppSettings,
        track: Option<&TrackInfo>,
        is_playing: bool,
        progress_ms: u64,
        duration_ms: u64,
    ) {
        let key = match track {
            Some(t) => format!("{}|{}|{}|{}", t.id, t.title, t.artist, is_playing),
            None => format!("none|{}", is_playing),
        };
        {
            let mut guard = self.state.lock().await;
            if guard.last_key.as_deref() == Some(&key) {
                return;
            }
            guard.last_key = Some(key);
        }

        // 1. OBS / Streamer File Exporter (writes now_playing.txt & now_playing.json atomically)
        if settings.obs_export_enabled {
            let track_clone = track.cloned();
            let dir = obs_export_dir();
            tokio::task::spawn_blocking(move || {
                let txt = match (&track_clone, is_playing) {
                    (Some(t), true) => format!("{} — {}", t.artist, t.title),
                    (Some(t), false) => format!("[Pausado] {} — {}", t.artist, t.title),
                    (None, _) => String::new(),
                };
                let _ = config::write_atomic(&dir.join("now_playing.txt"), txt.as_bytes());
                let payload = json!({
                    "is_playing": is_playing,
                    "title": track_clone.as_ref().map(|t| t.title.as_str()).unwrap_or(""),
                    "artist": track_clone.as_ref().map(|t| t.artist.as_str()).unwrap_or(""),
                    "album": track_clone.as_ref().map(|t| t.album.as_str()).unwrap_or(""),
                    "source": track_clone.as_ref().map(|t| t.source.as_str()).unwrap_or("none"),
                    "cover_url": track_clone.as_ref().and_then(|t| t.cover_url.as_deref()).unwrap_or(""),
                    "progress_ms": progress_ms,
                    "duration_ms": duration_ms
                });
                if let Ok(bytes) = serde_json::to_vec_pretty(&payload) {
                    let _ = config::write_atomic(&dir.join("now_playing.json"), &bytes);
                }
            });
        }

        // 2. Active Webhook Plugins + Global Webhook URL
        let mut webhook_urls: Vec<String> = Vec::new();
        if !settings.webhook_url.trim().is_empty() {
            webhook_urls.push(settings.webhook_url.trim().to_string());
        }
        for p in list_user_plugins() {
            if p.enabled && p.kind == "webhook" {
                if let Some(u) = p.webhook_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    webhook_urls.push(u.to_string());
                }
            }
        }

        if !webhook_urls.is_empty() {
            let payload = json!({
                "event": if is_playing { "track_playing" } else { "track_paused" },
                "is_playing": is_playing,
                "progress_ms": progress_ms,
                "duration_ms": duration_ms,
                "track": track
            });
            for url in webhook_urls {
                if url.starts_with("http://") || url.starts_with("https://") {
                    let body = payload.clone();
                    tokio::spawn(async move {
                        let _ = plugin_http().post(&url).json(&body).send().await;
                    });
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_plugin_id_normalizes_names() {
        assert_eq!(sanitize_plugin_id("My Cool Theme!"), "my-cool-theme-");
        assert_eq!(sanitize_plugin_id("obs_webhook_1"), "obs_webhook_1");
    }
}
