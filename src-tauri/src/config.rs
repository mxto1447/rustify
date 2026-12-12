use crate::models::{AppSettings, SpotifyTokens};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use std::fs;
use std::path::{Path, PathBuf};

const DPAPI_PREFIX: &str = "dpapi:v1:";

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

pub fn local_covers_dir() -> PathBuf {
    let dir = app_data_dir().join("local_covers");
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

pub fn ytm_playlists_path() -> PathBuf {
    app_data_dir().join("ytm_playlists.json")
}

pub fn recent_playlists_path() -> PathBuf {
    app_data_dir().join("recent_playlists.json")
}

pub fn write_atomic(path: &Path, content: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data");
    let tmp_path = path.with_file_name(format!(".{}.tmp.{}", file_name, std::process::id()));
    fs::write(&tmp_path, content).map_err(|e| e.to_string())?;
    if let Err(err) = fs::rename(&tmp_path, path) {
        #[cfg(windows)]
        {
            if path.exists() {
                let _ = fs::remove_file(path);
                if fs::rename(&tmp_path, path).is_ok() {
                    return Ok(());
                }
            }
        }
        let _ = fs::remove_file(&tmp_path);
        return Err(err.to_string());
    }
    Ok(())
}

pub fn protect_secret(plain: &str) -> String {
    if plain.is_empty() || plain.starts_with(DPAPI_PREFIX) {
        return plain.to_string();
    }
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{HLOCAL, LocalFree};
        use windows::Win32::Security::Cryptography::{
            CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        };

        let mut bytes = plain.as_bytes().to_vec();
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_mut_ptr(),
        };
        let mut out_blob = CRYPT_INTEGER_BLOB::default();
        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok.is_ok() && !out_blob.pbData.is_null() && out_blob.cbData > 0 {
            let slice =
                unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
            let encoded = format!("{}{}", DPAPI_PREFIX, B64.encode(slice));
            unsafe {
                let _ = LocalFree(HLOCAL(out_blob.pbData as *mut core::ffi::c_void));
            }
            return encoded;
        }
    }
    plain.to_string()
}

pub fn unprotect_secret(stored: &str) -> String {
    let Some(b64) = stored.strip_prefix(DPAPI_PREFIX) else {
        return stored.to_string();
    };
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{HLOCAL, LocalFree};
        use windows::Win32::Security::Cryptography::{
            CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        };

        if let Ok(mut cipher) = B64.decode(b64) {
            let in_blob = CRYPT_INTEGER_BLOB {
                cbData: cipher.len() as u32,
                pbData: cipher.as_mut_ptr(),
            };
            let mut out_blob = CRYPT_INTEGER_BLOB::default();
            let ok = unsafe {
                CryptUnprotectData(
                    &in_blob,
                    None,
                    None,
                    None,
                    None,
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut out_blob,
                )
            };
            if ok.is_ok() && !out_blob.pbData.is_null() {
                let slice = unsafe {
                    std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize)
                };
                let decoded = String::from_utf8(slice.to_vec()).unwrap_or_default();
                unsafe {
                    let _ = LocalFree(HLOCAL(out_blob.pbData as *mut core::ffi::c_void));
                }
                return decoded;
            }
        }
        return String::new();
    }
    #[cfg(not(windows))]
    {
        let _ = b64;
        stored.to_string()
    }
}

pub fn load_settings() -> AppSettings {
    let path = settings_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
            parsed.spotify_client_secret = unprotect_secret(&parsed.spotify_client_secret);
            parsed.soloist_api_key = unprotect_secret(&parsed.soloist_api_key);
            parsed.lastfm_api_secret = unprotect_secret(&parsed.lastfm_api_secret);
            parsed.lastfm_session_key = unprotect_secret(&parsed.lastfm_session_key);
            parsed.listenbrainz_token = unprotect_secret(&parsed.listenbrainz_token);
            parsed.maloja_api_key = unprotect_secret(&parsed.maloja_api_key);
            return parsed;
        }
    }
    AppSettings::default()
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = settings_path();
    let mut sealed = settings.clone();
    sealed.spotify_client_secret = protect_secret(&sealed.spotify_client_secret);
    sealed.soloist_api_key = protect_secret(&sealed.soloist_api_key);
    sealed.lastfm_api_secret = protect_secret(&sealed.lastfm_api_secret);
    sealed.lastfm_session_key = protect_secret(&sealed.lastfm_session_key);
    sealed.listenbrainz_token = protect_secret(&sealed.listenbrainz_token);
    sealed.maloja_api_key = protect_secret(&sealed.maloja_api_key);
    let json = serde_json::to_string_pretty(&sealed).map_err(|e| e.to_string())?;
    write_atomic(&path, json.as_bytes())
}

pub fn load_tokens() -> Option<SpotifyTokens> {
    let path = tokens_path();
    let raw = fs::read_to_string(&path).ok()?;
    let mut tokens = serde_json::from_str::<SpotifyTokens>(&raw).ok()?;
    tokens.client_secret = unprotect_secret(&tokens.client_secret);
    tokens.access_token = unprotect_secret(&tokens.access_token);
    tokens.refresh_token = tokens.refresh_token.map(|rt| unprotect_secret(&rt));
    Some(tokens)
}

pub fn save_tokens(tokens: &SpotifyTokens) -> Result<(), String> {
    let path = tokens_path();
    let mut sealed = tokens.clone();
    sealed.client_secret = protect_secret(&sealed.client_secret);
    sealed.access_token = protect_secret(&sealed.access_token);
    sealed.refresh_token = sealed.refresh_token.map(|rt| protect_secret(&rt));
    let json = serde_json::to_string_pretty(&sealed).map_err(|e| e.to_string())?;
    write_atomic(&path, json.as_bytes())
}

pub fn clear_tokens() -> Result<(), String> {
    let path = tokens_path();
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_atomic_creates_and_replaces_without_leaving_tmp() {
        let dir = std::env::temp_dir().join(format!("rustify-cfg-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let target = dir.join("sample.json");
        write_atomic(&target, b"{\"v\":1}").expect("initial write");
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"v\":1}");
        write_atomic(&target, b"{\"v\":2}").expect("overwrite");
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"v\":2}");
        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(entries, vec!["sample.json".to_string()]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn secret_roundtrip_and_legacy_plaintext_passthrough() {
        assert_eq!(unprotect_secret("legacy-plain-token"), "legacy-plain-token");
        let sealed = protect_secret("super-secret-value-123");
        #[cfg(windows)]
        assert!(sealed.starts_with(DPAPI_PREFIX));
        assert_eq!(unprotect_secret(&sealed), "super-secret-value-123");
        assert_eq!(protect_secret(""), "");
    }
}
