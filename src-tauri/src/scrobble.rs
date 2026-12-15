use crate::config;
use crate::models::{AppSettings, HistoryEntry, ScrobbleStatus, TrackInfo};
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

const MAX_HISTORY_ENTRIES: usize = 2500;

static SCROBBLE_HTTP: OnceLock<Client> = OnceLock::new();

fn http_client() -> &'static Client {
    SCROBBLE_HTTP.get_or_init(|| {
        Client::builder()
            .user_agent(format!("Rustify/{} (Scrobbler)", env!("CARGO_PKG_VERSION")))
            .timeout(Duration::from_secs(10))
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

#[derive(Default)]
struct ScrobbleState {
    current_track_key: Option<String>,
    started_at_epoch: u64,
    scrobbled: bool,
    last_scrobble_label: Option<String>,
}

pub struct ScrobbleManager {
    state: Arc<Mutex<ScrobbleState>>,
}

impl ScrobbleManager {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(ScrobbleState::default())),
        }
    }

    pub async fn status(&self, settings: &AppSettings) -> ScrobbleStatus {
        let guard = self.state.lock().await;
        ScrobbleStatus {
            lastfm_connected: !settings.lastfm_session_key.trim().is_empty(),
            lastfm_user: if settings.lastfm_username.trim().is_empty() {
                None
            } else {
                Some(settings.lastfm_username.clone())
            },
            librefm_connected: !settings.librefm_session_key.trim().is_empty(),
            librefm_user: if settings.librefm_username.trim().is_empty() {
                None
            } else {
                Some(settings.librefm_username.clone())
            },
            listenbrainz_configured: !settings.listenbrainz_token.trim().is_empty(),
            maloja_configured: !settings.maloja_url.trim().is_empty()
                && !settings.maloja_api_key.trim().is_empty(),
            last_scrobble: guard.last_scrobble_label.clone(),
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
        let Some(track) = track else {
            return;
        };
        if !is_playing || track.title.trim().is_empty() {
            return;
        }

        let track_key = format!(
            "{}::{}::{}",
            track.source,
            track.artist.trim().to_lowercase(),
            track.title.trim().to_lowercase()
        );
        let eff_duration = if duration_ms > 0 {
            duration_ms
        } else {
            track.duration_ms
        };
        let now = now_epoch();

        let (is_new_track, should_scrobble, started_at) = {
            let mut guard = self.state.lock().await;
            let is_new = guard.current_track_key.as_deref() != Some(&track_key);
            if is_new {
                guard.current_track_key = Some(track_key.clone());
                guard.started_at_epoch = now;
                guard.scrobbled = false;
            }
            let threshold_met = eff_duration >= 30_000
                && (progress_ms >= eff_duration / 2 || progress_ms >= 240_000);
            let do_scrobble = threshold_met && !guard.scrobbled;
            if do_scrobble {
                guard.scrobbled = true;
                guard.last_scrobble_label = Some(format!("{} — {}", track.artist, track.title));
            }
            (is_new, do_scrobble, guard.started_at_epoch)
        };

        if is_new_track {
            let entry_track = track.clone();
            tokio::task::spawn_blocking(move || {
                append_history_entry(entry_track, now);
            });

            if has_any_scrobbler(settings) {
                let s = settings.clone();
                let t = track.clone();
                tokio::spawn(async move {
                    send_now_playing(&s, &t, eff_duration).await;
                });
            }
        }

        if should_scrobble && has_any_scrobbler(settings) {
            let s = settings.clone();
            let t = track.clone();
            tokio::spawn(async move {
                send_scrobble(&s, &t, eff_duration, started_at).await;
            });
        }
    }
}

fn has_any_scrobbler(settings: &AppSettings) -> bool {
    !settings.lastfm_session_key.trim().is_empty()
        || !settings.librefm_session_key.trim().is_empty()
        || !settings.listenbrainz_token.trim().is_empty()
        || (!settings.maloja_url.trim().is_empty() && !settings.maloja_api_key.trim().is_empty())
}

pub fn get_history() -> Vec<HistoryEntry> {
    let path = config::history_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<HistoryEntry>>(&raw).unwrap_or_default()
}

pub fn clear_history() -> Result<(), String> {
    let path = config::history_path();
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn append_history_entry(track: TrackInfo, played_at: u64) {
    let mut history = get_history();
    if let Some(first) = history.first() {
        let same_track = first.track.title.eq_ignore_ascii_case(&track.title)
            && first.track.artist.eq_ignore_ascii_case(&track.artist);
        if same_track && played_at.saturating_sub(first.played_at_epoch) < 60 {
            return;
        }
    }
    history.insert(
        0,
        HistoryEntry {
            track,
            played_at_epoch: played_at,
        },
    );
    if history.len() > MAX_HISTORY_ENTRIES {
        history.truncate(MAX_HISTORY_ENTRIES);
    }
    if let Ok(json) = serde_json::to_string(&history) {
        let _ = config::write_atomic(&config::history_path(), json.as_bytes());
    }
}

async fn send_now_playing(settings: &AppSettings, track: &TrackInfo, duration_ms: u64) {
    let client = http_client();

    if !settings.lastfm_api_key.trim().is_empty()
        && !settings.lastfm_api_secret.trim().is_empty()
        && !settings.lastfm_session_key.trim().is_empty()
    {
        let mut params = BTreeMap::new();
        params.insert("api_key", settings.lastfm_api_key.trim().to_string());
        params.insert("artist", track.artist.clone());
        params.insert("method", "track.updateNowPlaying".to_string());
        params.insert("sk", settings.lastfm_session_key.trim().to_string());
        params.insert("track", track.title.clone());
        if !track.album.trim().is_empty() {
            params.insert("album", track.album.clone());
        }
        if duration_ms >= 1000 {
            params.insert("duration", (duration_ms / 1000).to_string());
        }
        let sig = sign_lastfm(&params, settings.lastfm_api_secret.trim());
        params.insert("api_sig", sig);
        params.insert("format", "json".to_string());
        let _ = client
            .post("https://ws.audioscrobbler.com/2.0/")
            .form(&params)
            .send()
            .await;
    }

    if !settings.librefm_session_key.trim().is_empty() {
        let mut params = BTreeMap::new();
        params.insert("api_key", "rustify_librefm_key".to_string());
        params.insert("artist", track.artist.clone());
        params.insert("method", "track.updateNowPlaying".to_string());
        params.insert("sk", settings.librefm_session_key.trim().to_string());
        params.insert("track", track.title.clone());
        if !track.album.trim().is_empty() {
            params.insert("album", track.album.clone());
        }
        if duration_ms >= 1000 {
            params.insert("duration", (duration_ms / 1000).to_string());
        }
        let sig = sign_lastfm(&params, "rustify_librefm_secret");
        params.insert("api_sig", sig);
        params.insert("format", "json".to_string());
        let _ = client.post("https://libre.fm/2.0/").form(&params).send().await;
    }

    if !settings.listenbrainz_token.trim().is_empty() {
        let mut meta = serde_json::Map::new();
        meta.insert("artist_name".to_string(), json!(track.artist));
        meta.insert("track_name".to_string(), json!(track.title));
        if !track.album.trim().is_empty() {
            meta.insert("release_name".to_string(), json!(track.album));
        }
        let body = json!({
            "listen_type": "playing_now",
            "payload": [{ "track_metadata": Value::Object(meta) }]
        });
        let _ = client
            .post("https://api.listenbrainz.org/1/submit-listens")
            .header(
                "Authorization",
                format!("Token {}", settings.listenbrainz_token.trim()),
            )
            .json(&body)
            .send()
            .await;
    }
}

async fn send_scrobble(
    settings: &AppSettings,
    track: &TrackInfo,
    duration_ms: u64,
    timestamp: u64,
) {
    let client = http_client();

    if !settings.lastfm_api_key.trim().is_empty()
        && !settings.lastfm_api_secret.trim().is_empty()
        && !settings.lastfm_session_key.trim().is_empty()
    {
        let mut params = BTreeMap::new();
        params.insert("api_key", settings.lastfm_api_key.trim().to_string());
        params.insert("artist", track.artist.clone());
        params.insert("method", "track.scrobble".to_string());
        params.insert("sk", settings.lastfm_session_key.trim().to_string());
        params.insert("timestamp", timestamp.to_string());
        params.insert("track", track.title.clone());
        if !track.album.trim().is_empty() {
            params.insert("album", track.album.clone());
        }
        if duration_ms >= 1000 {
            params.insert("duration", (duration_ms / 1000).to_string());
        }
        let sig = sign_lastfm(&params, settings.lastfm_api_secret.trim());
        params.insert("api_sig", sig);
        params.insert("format", "json".to_string());
        let _ = client
            .post("https://ws.audioscrobbler.com/2.0/")
            .form(&params)
            .send()
            .await;
    }

    if !settings.librefm_session_key.trim().is_empty() {
        let mut params = BTreeMap::new();
        params.insert("api_key", "rustify_librefm_key".to_string());
        params.insert("artist", track.artist.clone());
        params.insert("method", "track.updateNowPlaying".to_string());
        params.insert("sk", settings.librefm_session_key.trim().to_string());
        params.insert("track", track.title.clone());
        if !track.album.trim().is_empty() {
            params.insert("album", track.album.clone());
        }
        if duration_ms >= 1000 {
            params.insert("duration", (duration_ms / 1000).to_string());
        }
        let sig = sign_lastfm(&params, "rustify_librefm_secret");
        params.insert("api_sig", sig);
        params.insert("format", "json".to_string());
        let _ = client.post("https://libre.fm/2.0/").form(&params).send().await;
    }

    if !settings.listenbrainz_token.trim().is_empty() {
        let mut meta = serde_json::Map::new();
        meta.insert("artist_name".to_string(), json!(track.artist));
        meta.insert("track_name".to_string(), json!(track.title));
        if !track.album.trim().is_empty() {
            meta.insert("release_name".to_string(), json!(track.album));
        }
        if duration_ms >= 1000 {
            meta.insert(
                "additional_info".to_string(),
                json!({ "duration_ms": duration_ms, "media_player": "Rustify" }),
            );
        }
        let body = json!({
            "listen_type": "single",
            "payload": [{
                "listened_at": timestamp,
                "track_metadata": Value::Object(meta)
            }]
        });
        let _ = client
            .post("https://api.listenbrainz.org/1/submit-listens")
            .header(
                "Authorization",
                format!("Token {}", settings.listenbrainz_token.trim()),
            )
            .json(&body)
            .send()
            .await;
    }

    if !settings.maloja_url.trim().is_empty() && !settings.maloja_api_key.trim().is_empty() {
        let base = settings.maloja_url.trim().trim_end_matches('/');
        let endpoint = format!("{}/apis/mlj_1/newscrobble", base);
        let mut body = serde_json::Map::new();
        body.insert("key".to_string(), json!(settings.maloja_api_key.trim()));
        body.insert("artist".to_string(), json!(track.artist));
        body.insert("title".to_string(), json!(track.title));
        if !track.album.trim().is_empty() {
            body.insert("album".to_string(), json!(track.album));
        }
        if duration_ms >= 1000 {
            body.insert("length".to_string(), json!(duration_ms / 1000));
        }
        body.insert("time".to_string(), json!(timestamp));
        let _ = client.post(&endpoint).json(&Value::Object(body)).send().await;
    }

    if !settings.librefm_session_key.trim().is_empty() {
        let mut params = BTreeMap::new();
        params.insert("api_key", "rustify_librefm_key".to_string());
        params.insert("artist", track.artist.clone());
        params.insert("method", "track.scrobble".to_string());
        params.insert("sk", settings.librefm_session_key.trim().to_string());
        params.insert("timestamp", timestamp.to_string());
        params.insert("track", track.title.clone());
        if !track.album.trim().is_empty() {
            params.insert("album", track.album.clone());
        }
        if duration_ms >= 1000 {
            params.insert("duration", (duration_ms / 1000).to_string());
        }
        let sig = sign_lastfm(&params, "rustify_librefm_secret");
        params.insert("api_sig", sig);
        params.insert("format", "json".to_string());
        let _ = client.post("https://libre.fm/2.0/").form(&params).send().await;
    }
}

pub async fn librefm_authenticate(username: &str, password: &str) -> Result<(String, String), String> {
    let u = username.trim();
    if u.is_empty() || password.is_empty() {
        return Err("Introduce usuario y contraseña de Libre.fm.".to_string());
    }
    let auth_token = md5_hex(format!("{}{}", u.to_lowercase(), md5_hex(password.as_bytes())).as_bytes());
    let mut params = BTreeMap::new();
    params.insert("api_key", "rustify_librefm_key".to_string());
    params.insert("authToken", auth_token);
    params.insert("method", "auth.getMobileSession".to_string());
    params.insert("username", u.to_string());
    let sig = sign_lastfm(&params, "rustify_librefm_secret");
    params.insert("api_sig", sig);
    params.insert("format", "json".to_string());

    let resp = http_client()
        .post("https://libre.fm/2.0/")
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("Error conectando con Libre.fm: {}", e))?;
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta inválida de Libre.fm: {}", e))?;
    let key = body
        .pointer("/session/key")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| {
            body["message"]
                .as_str()
                .unwrap_or("Credenciales de Libre.fm rechazadas.")
                .to_string()
        })?;
    let name = body
        .pointer("/session/name")
        .and_then(|v| v.as_str())
        .unwrap_or(u)
        .to_string();
    Ok((key, name))
}

pub async fn lastfm_begin_auth(api_key: &str, api_secret: &str) -> Result<(String, String), String> {
    let key = api_key.trim();
    let secret = api_secret.trim();
    if key.is_empty() || secret.is_empty() {
        return Err("Introduce tu API Key y API Secret de Last.fm.".to_string());
    }

    let mut params = BTreeMap::new();
    params.insert("api_key", key.to_string());
    params.insert("method", "auth.getToken".to_string());
    let sig = sign_lastfm(&params, secret);
    let url = format!(
        "https://ws.audioscrobbler.com/2.0/?method=auth.getToken&api_key={}&api_sig={}&format=json",
        urlencoding::encode(key),
        sig
    );

    let resp = http_client()
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Error conectando con Last.fm: {}", e))?;
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta inválida de Last.fm: {}", e))?;

    let token = body["token"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| {
            body["message"]
                .as_str()
                .unwrap_or("No se pudo obtener el token de Last.fm.")
                .to_string()
        })?;

    let auth_url = format!(
        "https://www.last.fm/api/auth/?api_key={}&token={}",
        urlencoding::encode(key),
        urlencoding::encode(&token)
    );
    Ok((token, auth_url))
}

pub async fn lastfm_complete_auth(
    api_key: &str,
    api_secret: &str,
    token: &str,
) -> Result<(String, String), String> {
    let key = api_key.trim();
    let secret = api_secret.trim();
    let tok = token.trim();
    if key.is_empty() || secret.is_empty() || tok.is_empty() {
        return Err("Faltan credenciales o token de Last.fm.".to_string());
    }

    let mut params = BTreeMap::new();
    params.insert("api_key", key.to_string());
    params.insert("method", "auth.getSession".to_string());
    params.insert("token", tok.to_string());
    let sig = sign_lastfm(&params, secret);
    let url = format!(
        "https://ws.audioscrobbler.com/2.0/?method=auth.getSession&api_key={}&token={}&api_sig={}&format=json",
        urlencoding::encode(key),
        urlencoding::encode(tok),
        sig
    );

    let resp = http_client()
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Error completando sesión en Last.fm: {}", e))?;
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta inválida de Last.fm: {}", e))?;

    let session_key = body
        .pointer("/session/key")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| {
            body["message"]
                .as_str()
                .unwrap_or("Aún no has autorizado la aplicación en Last.fm.")
                .to_string()
        })?;
    let username = body
        .pointer("/session/name")
        .and_then(|v| v.as_str())
        .unwrap_or("Last.fm")
        .to_string();

    Ok((session_key, username))
}

fn sign_lastfm(params: &BTreeMap<&str, String>, secret: &str) -> String {
    let mut raw = String::new();
    for (k, v) in params {
        if *k == "format" || *k == "callback" {
            continue;
        }
        raw.push_str(k);
        raw.push_str(v);
    }
    raw.push_str(secret);
    md5_hex(raw.as_bytes())
}

// Pure Rust RFC 1321 MD5 implementation (zero external crate overhead)
pub fn md5_hex(input: &[u8]) -> String {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20,
        5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613,
        0xfd469501, 0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193,
        0xa679438e, 0x49b40821, 0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d,
        0x02441453, 0xd8a1e681, 0xe7d3fbc8, 0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
        0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a, 0xfffa3942, 0x8771f681, 0x6d9d6122,
        0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70, 0x289b7ec6, 0xeaa127fa,
        0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665, 0xf4292244,
        0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb,
        0xeb86d391,
    ];

    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut msg = input.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    let mut a0: u32 = 0x67452301;
    let mut b0: u32 = 0xefcdab89;
    let mut c0: u32 = 0x98badcfe;
    let mut d0: u32 = 0x10325476;

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, word) in m.iter_mut().enumerate() {
            let off = i * 4;
            *word = u32::from_le_bytes([
                chunk[off],
                chunk[off + 1],
                chunk[off + 2],
                chunk[off + 3],
            ]);
        }

        let mut a = a0;
        let mut b = b0;
        let mut c = c0;
        let mut d = d0;

        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let temp = d;
            d = c;
            c = b;
            let sum = a.wrapping_add(f).wrapping_add(K[i]).wrapping_add(m[g]);
            b = b.wrapping_add(sum.rotate_left(S[i]));
            a = temp;
        }

        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut out = String::with_capacity(32);
    for word in [a0, b0, c0, d0] {
        for byte in word.to_le_bytes() {
            out.push_str(&format!("{:02x}", byte));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5_matches_rfc1321_vectors() {
        assert_eq!(md5_hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(md5_hex(b"abc"), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(
            md5_hex(b"message digest"),
            "f96b697d7cb7938d525a2f31aaf161d0"
        );
    }
}
