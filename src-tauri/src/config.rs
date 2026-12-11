use crate::models::{AppSettings, SpotifyTokens};
use std::fs;
use std::path::PathBuf;

pub fn app_data_dir() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Rustify");
    let legacy = base.join("Sona");
    if !dir.exists() && legacy.is_dir() {
        if let Err(error) = fs::rename(&legacy, &dir) {
            if !dir.is_dir() {
                eprintln!("No se pudieron migrar los ajustes a Rustify: {error}");
                return legacy;
            }
        }
    }
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn settings_path() -> PathBuf {
    app_data_dir().join("settings.json")
}

pub fn tokens_path() -> PathBuf {
    app_data_dir().join("spotify_session.json")
}

pub fn lyrics_cache_dir() -> PathBuf {
    let dir = app_data_dir().join("lyrics_cache");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn eq_profiles_dir() -> PathBuf {
    let dir = app_data_dir().join("equalizer");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn history_path() -> PathBuf {
    app_data_dir().join("history.json")
}

pub fn load_settings() -> AppSettings {
    let path = settings_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<AppSettings>(&raw) {
            return parsed;
        }
    }
    AppSettings::default()
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = settings_path();
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

pub fn load_tokens() -> Option<SpotifyTokens> {
    let path = tokens_path();
    let raw = fs::read_to_string(&path).ok()?;
    serde_json::from_str::<SpotifyTokens>(&raw).ok()
}

pub fn save_tokens(tokens: &SpotifyTokens) -> Result<(), String> {
    let path = tokens_path();
    let json = serde_json::to_string_pretty(tokens).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

pub fn clear_tokens() -> Result<(), String> {
    let path = tokens_path();
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}
