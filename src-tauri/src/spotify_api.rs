use crate::config;
use crate::models::{
    AlbumPage, AlbumSummary, ArtistPage, ArtistSummary, ConnectDevice, NowPlayingState,
    PlaylistSummary, QueueState, RgbColor, SearchResults, SpotifyTokens, TrackInfo,
};
use axum::{extract::Query, response::Html, routing::get, Router};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::Rng;
use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::{oneshot, Mutex};

pub const LIBRESPOT_CLIENT_ID: &str = "65b708073fc0480ea92a077233ca87bd";
pub const LIBRESPOT_REDIRECT_URI: &str = "http://127.0.0.1:8898/login";
pub const OAUTH_REDIRECT_URI: &str = "http://127.0.0.1:5173/callback";

#[cfg(test)]
mod playlist_tests {
    use super::*;

    #[test]
    fn appends_pages_in_order_and_counts_unavailable_entries_in_offset() {
        let mut tracks = Vec::new();
        let first = json!({"items": [{"item": {"id": "a"}}, {"item": null}], "next": "page2"});
        let last = json!({"items": [{"track": {"id": "b"}}, {"item": {"id": "a"}}], "next": null});
        assert_eq!(SpotifyClient::append_playlist_page(&first, &mut tracks), Ok(Some(2)));
        assert_eq!(SpotifyClient::append_playlist_page(&last, &mut tracks), Ok(None));
        assert_eq!(tracks.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["a", "b", "a"]);
    }

    #[test]
    fn empty_page_is_not_a_failed_or_stalled_page() {
        let mut tracks = Vec::new();
        assert_eq!(SpotifyClient::append_playlist_page(&json!({"items": [], "next": null}), &mut tracks), Ok(None));
        assert!(SpotifyClient::append_playlist_page(&json!({"items": [], "next": "same"}), &mut tracks).is_err());
        assert!(SpotifyClient::append_playlist_page(&json!({"error": 403}), &mut tracks).is_err());
    }
}

const SCOPES: &str = concat!(
    "streaming ",
    "user-read-email ",
    "user-read-private ",
    "user-read-playback-state ",
    "user-modify-playback-state ",
    "user-read-currently-playing ",
    "user-read-recently-played ",
    "user-top-read ",
    "user-library-read ",
    "user-library-modify ",
    "playlist-read-private ",
    "playlist-read-collaborative"
);

pub struct SpotifyClient {
    http: Client,
    tokens: Mutex<Option<SpotifyTokens>>,
    accent_cache: std::sync::Arc<Mutex<HashMap<String, RgbColor>>>,
    last_player_poll: Mutex<Option<Instant>>,
    last_playback_state: Mutex<Option<(Instant, NowPlayingState)>>,
    device_cache: Mutex<Option<(Instant, Vec<ConnectDevice>)>>,
}

impl SpotifyClient {
    pub fn with_initial_tokens(initial: Option<SpotifyTokens>) -> Self {
        let http = Client::builder()
            .pool_max_idle_per_host(6)
            .pool_idle_timeout(Duration::from_secs(60))
            .tcp_nodelay(true)
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            http,
            tokens: Mutex::new(initial),
            accent_cache: std::sync::Arc::new(Mutex::new(HashMap::new())),
            last_player_poll: Mutex::new(None),
            last_playback_state: Mutex::new(None),
            device_cache: Mutex::new(None),
        }
    }

    pub async fn invalidate_playback_cache(&self) {
        *self.last_player_poll.lock().await = None;
    }

    pub async fn invalidate_device_cache(&self) {
        *self.device_cache.lock().await = None;
    }

    pub async fn status(&self) -> (bool, Option<String>, Option<String>, bool) {
        let guard = self.tokens.lock().await;
        match &*guard {
            Some(t) => (
                true,
                t.user_display_name.clone(),
                t.user_product.clone(),
                t.client_id == LIBRESPOT_CLIENT_ID,
            ),
            None => (false, None, None, false),
        }
    }

    pub async fn get_access_token_and_client_id(&self) -> Result<(String, String), String> {
        let token = self.valid_access_token().await?;
        let cid = self
            .tokens
            .lock()
            .await
            .as_ref()
            .map(|t| t.client_id.clone())
            .unwrap_or_default();
        Ok((token, cid))
    }

    pub async fn logout(&self) -> Result<(), String> {
        let mut guard = self.tokens.lock().await;
        *guard = None;
        config::clear_tokens()
    }

    fn now_epoch() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs()
    }

    fn generate_pkce() -> (String, String, String) {
        let mut rng = rand::thread_rng();
        let mut verifier_bytes = [0u8; 48];
        rng.fill(&mut verifier_bytes[..]);
        let verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let mut state_bytes = [0u8; 16];
        rng.fill(&mut state_bytes[..]);
        let state = URL_SAFE_NO_PAD.encode(state_bytes);
        (verifier, challenge, state)
    }

    async fn run_pkce_flow(
        &self,
        cid: &str,
        csec: &str,
        redir: &str,
        scopes: &str,
    ) -> Result<Value, String> {
        let parsed_url = url::Url::parse(redir)
            .map_err(|_| format!("Redirect URI inválida: {}", redir))?;
        let host = parsed_url.host_str().unwrap_or("127.0.0.1");
        let port = parsed_url
            .port_or_known_default()
            .ok_or_else(|| "La Redirect URI necesita un puerto (ej. 5173 o 8898).".to_string())?;
        let cb_path = if parsed_url.path().is_empty() {
            "/callback".to_string()
        } else {
            parsed_url.path().to_string()
        };
        let bind_addr = format!("{}:{}", host, port);

        let (verifier, challenge, expected_state) = Self::generate_pkce();

        let auth_url = format!(
            "https://accounts.spotify.com/authorize?client_id={}&response_type=code&redirect_uri={}&code_challenge_method=S256&code_challenge={}&state={}&scope={}",
            urlencoding::encode(cid),
            urlencoding::encode(redir),
            urlencoding::encode(&challenge),
            urlencoding::encode(&expected_state),
            urlencoding::encode(scopes),
        );

        #[derive(Deserialize)]
        struct CallbackParams {
            code: Option<String>,
            state: Option<String>,
            error: Option<String>,
        }

        let (tx, rx) = oneshot::channel::<Result<String, String>>();
        let tx = Arc::new(Mutex::new(Some(tx)));
        let expected_state_clone = expected_state.clone();

        let app = Router::new().route(
            &cb_path,
            get(move |Query(params): Query<CallbackParams>| {
                let tx = tx.clone();
                let exp = expected_state_clone.clone();
                async move {
                    let outcome = if let Some(err) = params.error {
                        Err(format!("Autorización cancelada: {}", err))
                    } else if params.state.as_deref() != Some(exp.as_str()) {
                        Err("Estado OAuth inválido.".to_string())
                    } else if let Some(code) = params.code {
                        Ok(code)
                    } else {
                        Err("No se recibió el código de autorización.".to_string())
                    };

                    let ok = outcome.is_ok();
                    if let Some(sender) = tx.lock().await.take() {
                        let _ = sender.send(outcome);
                    }

                    if ok {
                        Html(
                            "<!doctype html><html><body style='margin:0;height:100vh;display:grid;place-items:center;background:#090b10;color:#f4f6fa;font-family:Segoe UI,sans-serif'><div style='text-align:center;padding:32px 40px;border-radius:20px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12)'><h2 style='margin:0 0 8px;color:#1DB954'>Conectado a Rustify</h2><p style='margin:0;color:#9ca6b8'>Ya puedes cerrar esta pestaña y volver a la app.</p></div></body></html>",
                        )
                    } else {
                        Html(
                            "<!doctype html><html><body style='margin:0;height:100vh;display:grid;place-items:center;background:#090b10;color:#f4f6fa;font-family:Segoe UI,sans-serif'><div style='text-align:center;padding:32px 40px;border-radius:20px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12)'><h2 style='margin:0 0 8px;color:#ff6b6b'>No se pudo conectar</h2><p style='margin:0;color:#9ca6b8'>Vuelve a Rustify e inténtalo nuevamente.</p></div></body></html>",
                        )
                    }
                }
            }),
        );

        let listener = tokio::net::TcpListener::bind(&bind_addr)
            .await
            .map_err(|e| {
                format!(
                    "El puerto {} está ocupado (necesario para OAuth): {}",
                    port, e
                )
            })?;

        let server_handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        tauri_plugin_opener::open_url(&auth_url, None::<&str>)
            .map_err(|e| format!("No se pudo abrir el navegador: {}", e))?;

        let code_res = tokio::time::timeout(Duration::from_secs(180), rx).await;
        server_handle.abort();

        let code = code_res
            .map_err(|_| "Tiempo agotado esperando la autorización de Spotify.".to_string())?
            .map_err(|_| "Canal OAuth cerrado.".to_string())??;

        let mut form_fields: Vec<(&str, &str)> = vec![
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", redir),
            ("client_id", cid),
            ("code_verifier", verifier.as_str()),
        ];
        if !csec.is_empty() {
            form_fields.push(("client_secret", csec));
        }

        let resp = self
            .http
            .post("https://accounts.spotify.com/api/token")
            .form(&form_fields)
            .send()
            .await
            .map_err(|e| format!("Error de red al intercambiar token: {}", e))?;

        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("Respuesta inválida de Spotify: {}", e))?;

        if !status.is_success() {
            return Err(format!(
                "Spotify rechazó el inicio de sesión: {}",
                body.get("error_description")
                    .and_then(|v| v.as_str())
                    .unwrap_or("verifica tu Client ID, Secret y Redirect URI")
            ));
        }

        Ok(body)
    }

    pub async fn start_librespot_oauth_token(&self) -> Result<String, String> {
        let body = self
            .run_pkce_flow(
                LIBRESPOT_CLIENT_ID,
                "",
                LIBRESPOT_REDIRECT_URI,
                "streaming",
            )
            .await?;
        let access_token = body["access_token"]
            .as_str()
            .ok_or("Falta access_token de streaming")?
            .to_string();
        Ok(access_token)
    }

    pub fn looks_like_client_id(id: &str) -> bool {
        let id = id.trim();
        id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
    }

    async fn verify_client_id_exists(&self, cid: &str, redir: &str) -> Result<(), String> {
        let form = [
            ("grant_type", "authorization_code"),
            ("code", "rustify_preflight_probe"),
            ("redirect_uri", redir),
            ("client_id", cid),
            ("code_verifier", "rustify_preflight_verifier_012345678901234567890123"),
        ];
        if let Ok(resp) = self
            .http
            .post("https://accounts.spotify.com/api/token")
            .form(&form)
            .send()
            .await
        {
            if let Ok(body) = resp.json::<Value>().await {
                if body.get("error").and_then(|v| v.as_str()) == Some("invalid_client") {
                    return Err(
                        "Spotify no reconoce ese Client ID. Copia los 32 caracteres exactos de tu app en developer.spotify.com/dashboard."
                            .to_string(),
                    );
                }
            }
        }
        Ok(())
    }

    pub async fn start_oauth_pkce(
        &self,
        client_id: String,
        client_secret: Option<String>,
        redirect_uri: Option<String>,
    ) -> Result<SpotifyTokens, String> {
        let cid = client_id.trim().to_string();
        if cid.is_empty() {
            return Err("Ingresa tu Spotify Client ID de developer.spotify.com/dashboard.".to_string());
        }
        if cid == LIBRESPOT_CLIENT_ID {
            return Err("Usa el Client ID de tu propia app en developer.spotify.com/dashboard para evitar límites 429.".to_string());
        }
        if !Self::looks_like_client_id(&cid) {
            return Err("El Client ID debe tener exactamente 32 caracteres hexadecimales.".to_string());
        }
        let csec = client_secret.unwrap_or_default().trim().to_string();
        let redir = redirect_uri
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| OAUTH_REDIRECT_URI.to_string());

        self.verify_client_id_exists(&cid, &redir).await?;

        let body = self.run_pkce_flow(&cid, &csec, &redir, SCOPES).await?;

        let access_token = body["access_token"]
            .as_str()
            .ok_or("Falta access_token")?
            .to_string();
        let refresh_token = body["refresh_token"].as_str().map(|s| s.to_string());
        let expires_in = body["expires_in"].as_u64().unwrap_or(3600);

        let (display_name, product) = match self
            .http
            .get("https://api.spotify.com/v1/me")
            .bearer_auth(&access_token)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                if let Ok(v) = r.json::<Value>().await {
                    (
                        v.get("display_name")
                            .and_then(|x| x.as_str())
                            .map(|s| s.to_string()),
                        v.get("product")
                            .and_then(|x| x.as_str())
                            .map(|s| s.to_string()),
                    )
                } else {
                    (None, None)
                }
            }
            _ => (None, None),
        };

        let tokens = SpotifyTokens {
            client_id: cid,
            client_secret: csec,
            access_token,
            refresh_token,
            expires_at_epoch: Self::now_epoch() + expires_in.saturating_sub(60),
            user_display_name: display_name,
            user_product: product,
            has_streaming_scope: true,
        };

        let _ = config::save_tokens(&tokens);
        *self.tokens.lock().await = Some(tokens.clone());
        Ok(tokens)
    }

    pub fn token_needs_refresh(expires_at_epoch: u64, now_epoch: u64) -> bool {
        now_epoch.saturating_add(300) >= expires_at_epoch
    }

    async fn fetch_user_profile(&self, access_token: &str) -> (Option<String>, Option<String>) {
        match self
            .http
            .get("https://api.spotify.com/v1/me")
            .bearer_auth(access_token)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                if let Ok(v) = r.json::<Value>().await {
                    (
                        v.get("display_name")
                            .and_then(|x| x.as_str())
                            .map(|s| s.to_string()),
                        v.get("product")
                            .and_then(|x| x.as_str())
                            .map(|s| s.to_string()),
                    )
                } else {
                    (None, None)
                }
            }
            _ => (None, None),
        }
    }

    pub async fn refresh_access_token(&self, force: bool) -> Result<SpotifyTokens, String> {
        let mut guard = self.tokens.lock().await;
        let Some(ref mut tok) = *guard else {
            return Err("No has conectado tu cuenta de Spotify API.".to_string());
        };

        if !force && !Self::token_needs_refresh(tok.expires_at_epoch, Self::now_epoch()) {
            return Ok(tok.clone());
        }

        let Some(ref refresh) = tok.refresh_token else {
            return Err("Tu sesión de Spotify expiró; vuelve a iniciar sesión.".to_string());
        };

        let mut form_fields: Vec<(&str, &str)> = vec![
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh.as_str()),
            ("client_id", tok.client_id.as_str()),
        ];
        if !tok.client_secret.is_empty() {
            form_fields.push(("client_secret", tok.client_secret.as_str()));
        }

        let resp = self
            .http
            .post("https://accounts.spotify.com/api/token")
            .form(&form_fields)
            .send()
            .await
            .map_err(|e| format!("Error refrescando token de Spotify: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(format!(
                "No se pudo renovar el token de Spotify ({}): {}",
                status, detail
            ));
        }

        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        if let Some(new_access) = body["access_token"].as_str() {
            tok.access_token = new_access.to_string();
        }
        if let Some(new_refresh) = body["refresh_token"].as_str() {
            tok.refresh_token = Some(new_refresh.to_string());
        }
        let expires_in = body["expires_in"].as_u64().unwrap_or(3600);
        tok.expires_at_epoch = Self::now_epoch() + expires_in.saturating_sub(60);

        if tok.user_display_name.is_none() {
            let (dn, prod) = self.fetch_user_profile(&tok.access_token).await;
            tok.user_display_name = dn;
            if tok.user_product.is_none() {
                tok.user_product = prod;
            }
        }

        let _ = config::save_tokens(tok);
        Ok(tok.clone())
    }

    pub async fn login_with_refresh_token(
        &self,
        client_id: String,
        refresh_token: String,
        client_secret: Option<String>,
    ) -> Result<SpotifyTokens, String> {
        let cid = client_id.trim().to_string();
        let rtok = refresh_token.trim().to_string();
        if cid.is_empty() {
            return Err("Ingresa tu Spotify Client ID de developer.spotify.com/dashboard.".to_string());
        }
        if cid == LIBRESPOT_CLIENT_ID {
            return Err("Usa el Client ID de tu propia app en developer.spotify.com/dashboard para evitar límites 429.".to_string());
        }
        if !Self::looks_like_client_id(&cid) {
            return Err("El Client ID debe tener exactamente 32 caracteres hexadecimales.".to_string());
        }
        if rtok.is_empty() {
            return Err("Ingresa tu Refresh Token de Spotify.".to_string());
        }
        let csec = client_secret.unwrap_or_default().trim().to_string();

        let mut form_fields: Vec<(&str, &str)> = vec![
            ("grant_type", "refresh_token"),
            ("refresh_token", rtok.as_str()),
            ("client_id", cid.as_str()),
        ];
        if !csec.is_empty() {
            form_fields.push(("client_secret", csec.as_str()));
        }

        let resp = self
            .http
            .post("https://accounts.spotify.com/api/token")
            .form(&form_fields)
            .send()
            .await
            .map_err(|e| format!("Error validando refresh token de Spotify: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(format!(
                "Refresh Token rechazado por Spotify ({}): {}",
                status, detail
            ));
        }

        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let access_token = body["access_token"]
            .as_str()
            .ok_or("Spotify no devolvió access_token.")?
            .to_string();
        let next_refresh = body["refresh_token"]
            .as_str()
            .map(|s| s.to_string())
            .unwrap_or(rtok);
        let expires_in = body["expires_in"].as_u64().unwrap_or(3600);

        let (display_name, product) = self.fetch_user_profile(&access_token).await;

        let tokens = SpotifyTokens {
            client_id: cid,
            client_secret: csec,
            access_token,
            refresh_token: Some(next_refresh),
            expires_at_epoch: Self::now_epoch() + expires_in.saturating_sub(60),
            user_display_name: display_name,
            user_product: product,
            has_streaming_scope: true,
        };

        let _ = config::save_tokens(&tokens);
        *self.tokens.lock().await = Some(tokens.clone());
        Ok(tokens)
    }

    async fn valid_access_token(&self) -> Result<String, String> {
        self.refresh_access_token(false)
            .await
            .map(|tok| tok.access_token)
    }

    fn parse_track(item: &Value) -> Option<TrackInfo> {
        let id = item.get("id")?.as_str()?.to_string();
        let uri = item
            .get("uri")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let title = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Sin título")
            .to_string();
        let artist = item
            .get("artists")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default();
        let album = item
            .pointer("/album/name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let duration_ms = item
            .get("duration_ms")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let cover_url = item
            .pointer("/album/images/0/url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let explicit = item
            .get("explicit")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        let artist_id = item
            .pointer("/artists/0/id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let album_id = item
            .pointer("/album/id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());

        Some(TrackInfo {
            id,
            uri,
            title,
            artist,
            album,
            duration_ms,
            cover_url,
            source: "spotify_api".to_string(),
            local_path: None,
            explicit,
            artist_id,
            album_id,
        })
    }

    async fn accent_for_cover_url(&self, url: &str) -> RgbColor {
        {
            let mut cache = self.accent_cache.lock().await;
            if let Some(c) = cache.get(url) {
                return c.clone();
            }
            if cache.len() > 64 {
                cache.clear();
            }
            cache.insert(url.to_string(), RgbColor::default());
        }
        let http = self.http.clone();
        let cache_arc = std::sync::Arc::clone(&self.accent_cache);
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
        });
        RgbColor::default()
    }

    pub async fn get_playback_state(&self) -> Result<Option<NowPlayingState>, String> {
        {
            let cached = self.last_playback_state.lock().await;
            let mut last = self.last_player_poll.lock().await;
            if let Some(prev) = *last {
                let ttl = if cached.as_ref().map(|(_, s)| s.is_playing).unwrap_or(false) {
                    Duration::from_millis(2500)
                } else {
                    Duration::from_secs(5)
                };
                if prev.elapsed() < ttl {
                    if let Some((ts, mut st)) = cached.clone() {
                        if st.is_playing {
                            let elapsed_ms = ts.elapsed().as_millis() as u64;
                            st.progress_ms = if st.duration_ms > 0 {
                                (st.progress_ms + elapsed_ms).min(st.duration_ms)
                            } else {
                                st.progress_ms + elapsed_ms
                            };
                        }
                        return Ok(Some(st));
                    }
                    return Ok(None);
                }
            }
            *last = Some(Instant::now());
        }

        let token = self.valid_access_token().await?;
        let resp = self
            .http
            .get("https://api.spotify.com/v1/me/player")
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if resp.status().as_u16() == 204 {
            *self.last_playback_state.lock().await = None;
            return Ok(None);
        }
        if !resp.status().is_success() {
            return Ok(self.last_playback_state.lock().await.as_ref().map(|(_, s)| s.clone()));
        }

        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let track = body.get("item").and_then(Self::parse_track);
        let is_playing = body
            .get("is_playing")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let progress_ms = body
            .get("progress_ms")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let duration_ms = track.as_ref().map(|t| t.duration_ms).unwrap_or(0);
        let shuffle = body
            .get("shuffle_state")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let repeat_mode = body
            .get("repeat_state")
            .and_then(|v| v.as_str())
            .unwrap_or("off")
            .to_string();
        let volume_percent = body
            .pointer("/device/volume_percent")
            .and_then(|v| v.as_u64())
            .unwrap_or(80) as u8;
        let device_name = body
            .pointer("/device/name")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let accent = if let Some(ref url) = track.as_ref().and_then(|t| t.cover_url.clone()) {
            self.accent_for_cover_url(url).await
        } else {
            RgbColor::default()
        };

        let is_liked = if let Some(ref tr) = track {
            self.check_track_liked(&token, &tr.id).await
        } else {
            false
        };

        let state = NowPlayingState {
            is_playing,
            source: "spotify_api".to_string(),
            track,
            progress_ms,
            duration_ms,
            volume_percent,
            shuffle,
            repeat_mode,
            is_liked,
            device_name,
            accent_color: accent,
            smtc_app_name: None,
            ..Default::default()
        };
        *self.last_playback_state.lock().await = Some((Instant::now(), state.clone()));
        Ok(Some(state))
    }

    async fn check_track_liked(&self, token: &str, track_id: &str) -> bool {
        let url = format!(
            "https://api.spotify.com/v1/me/tracks/contains?ids={}",
            urlencoding::encode(track_id)
        );
        if let Ok(resp) = self.http.get(&url).bearer_auth(token).send().await {
            if let Ok(arr) = resp.json::<Vec<bool>>().await {
                return arr.first().copied().unwrap_or(false);
            }
        }
        false
    }

    async fn send_with_rate_limit_retry(
        &self,
        build_req: impl Fn() -> reqwest::RequestBuilder,
    ) -> Result<reqwest::Response, reqwest::Error> {
        for attempt in 0..3 {
            let resp = build_req().send().await?;
            if resp.status().as_u16() == 429 && attempt < 2 {
                let retry_secs = resp
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .unwrap_or(2)
                    .clamp(1, 10);
                tokio::time::sleep(Duration::from_secs(retry_secs)).await;
                continue;
            }
            return Ok(resp);
        }
        build_req().send().await
    }

    pub async fn search(&self, query: &str) -> Result<SearchResults, String> {
        let q: String = query.trim().chars().take(100).collect();
        if q.is_empty() {
            return Ok(SearchResults {
                tracks: Vec::new(),
                playlists: Vec::new(),
            });
        }
        let token = self.valid_access_token().await?;
        let url = format!(
            "https://api.spotify.com/v1/search?q={}&type=track,playlist&limit=10",
            urlencoding::encode(&q)
        );
        let resp = self
            .send_with_rate_limit_retry(|| self.http.get(&url).bearer_auth(&token))
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            let status = resp.status();
            let err_text = resp.text().await.unwrap_or_default();
            let detail = serde_json::from_str::<Value>(&err_text)
                .ok()
                .and_then(|v| v.pointer("/error/message").and_then(|m| m.as_str()).map(|s| s.to_string()))
                .filter(|s| !s.is_empty());
            return Err(match detail {
                Some(msg) => format!("Error buscando en Spotify ({}): {}", status, msg),
                None => format!("Error buscando en Spotify ({})", status),
            });
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let tracks = body
            .pointer("/tracks/items")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(Self::parse_track).collect())
            .unwrap_or_default();

        let playlists = body
            .pointer("/playlists/items")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|p| {
                        let id = p.get("id")?.as_str()?.to_string();
                        Some(PlaylistSummary {
                            id,
                            uri: p.get("uri")?.as_str()?.to_string(),
                            name: p.get("name")?.as_str()?.to_string(),
                            description: p
                                .get("description")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            cover_url: p
                                .pointer("/images/0/url")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string()),
                            track_count: p
                                .pointer("/items/total")
                                .or_else(|| p.pointer("/tracks/total"))
                                .and_then(|v| v.as_u64())
                                .unwrap_or(0) as u32,
                            owner: p
                                .pointer("/owner/display_name")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Spotify")
                                .to_string(),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        Ok(SearchResults { tracks, playlists })
    }

    pub async fn get_playlists(&self) -> Result<Vec<PlaylistSummary>, String> {
        let token = self.valid_access_token().await?;
        let mut list = Vec::new();
        let mut offset = 0usize;
        loop {
            let resp = self
                .send_with_rate_limit_retry(|| {
                    self.http
                        .get("https://api.spotify.com/v1/me/playlists")
                        .query(&[("limit", 50usize), ("offset", offset)])
                        .bearer_auth(&token)
                })
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("No se pudieron cargar tus playlists ({}).", resp.status()));
            }
            let body: Value = resp.json().await.map_err(|e| e.to_string())?;
            let items = body["items"].as_array().ok_or("Spotify no devolvió la colección de playlists.")?;
            list.extend(items.iter().filter_map(|p| {
                Some(PlaylistSummary {
                    id: p["id"].as_str()?.to_string(),
                    uri: p["uri"].as_str()?.to_string(),
                    name: p["name"].as_str()?.to_string(),
                    description: p["description"].as_str().unwrap_or("").to_string(),
                    cover_url: p.pointer("/images/0/url").and_then(Value::as_str).map(str::to_string),
                    track_count: p.pointer("/items/total").or_else(|| p.pointer("/tracks/total"))
                        .and_then(Value::as_u64).unwrap_or(0) as u32,
                    owner: p.pointer("/owner/display_name").and_then(Value::as_str).unwrap_or("Tú").to_string(),
                })
            }));
            if body["next"].is_null() { break; }
            if items.is_empty() { return Err("Spotify devolvió una página sin progreso.".into()); }
            offset += items.len();
        }
        Ok(list)
    }

    pub async fn get_playlist_tracks(&self, playlist_id: &str) -> Result<Vec<TrackInfo>, String> {
        let token = self.valid_access_token().await?;
        let url = format!(
            "https://api.spotify.com/v1/playlists/{}/items",
            urlencoding::encode(playlist_id)
        );
        let mut tracks = Vec::new();
        let mut offset = 0;
        loop {
            let resp = self
                .send_with_rate_limit_retry(|| {
                    self.http
                        .get(&url)
                        .query(&[("limit", 50usize), ("offset", offset)])
                        .bearer_auth(&token)
                })
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("Spotify no permitió leer esta playlist ({}).", resp.status()));
            }
            let body: Value = resp.json().await.map_err(|e| e.to_string())?;
            match Self::append_playlist_page(&body, &mut tracks)? {
                Some(count) => offset += count,
                None => break,
            }
        }
        Ok(tracks)
    }

    fn append_playlist_page(body: &Value, tracks: &mut Vec<TrackInfo>) -> Result<Option<usize>, String> {
        let items = body["items"].as_array().ok_or("Spotify no devolvió los elementos de la playlist.")?;
        tracks.extend(items.iter().filter_map(|entry| {
            Self::parse_track(&entry["item"]).or_else(|| Self::parse_track(&entry["track"]))
        }));
        match body.get("next") {
            Some(Value::Null) => Ok(None),
            Some(Value::String(_)) if !items.is_empty() => Ok(Some(items.len())),
            _ => Err("Spotify devolvió una paginación no válida.".into()),
        }
    }

    pub async fn get_liked_tracks(&self) -> Result<Vec<TrackInfo>, String> {
        let token = self.valid_access_token().await?;
        let resp = self
            .send_with_rate_limit_retry(|| {
                self.http
                    .get("https://api.spotify.com/v1/me/tracks?limit=50")
                    .bearer_auth(&token)
            })
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("No se pudieron cargar tus canciones favoritas ({}).", resp.status()));
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let tracks = body
            .get("items")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.get("track").and_then(Self::parse_track))
                    .collect()
            })
            .unwrap_or_default();
        Ok(tracks)
    }

    pub async fn get_recently_played(&self) -> Result<Vec<TrackInfo>, String> {
        let token = self.valid_access_token().await?;
        let resp = self
            .send_with_rate_limit_retry(|| {
                self.http
                    .get("https://api.spotify.com/v1/me/player/recently-played?limit=30")
                    .bearer_auth(&token)
            })
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("No se pudo cargar el historial reciente ({}).", resp.status()));
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let tracks = body
            .get("items")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.get("track").and_then(Self::parse_track))
                    .collect()
            })
            .unwrap_or_default();
        Ok(tracks)
    }

    pub async fn get_top_tracks(&self) -> Result<Vec<TrackInfo>, String> {
        let token = self.valid_access_token().await?;
        let resp = self
            .send_with_rate_limit_retry(|| {
                self.http
                    .get("https://api.spotify.com/v1/me/top/tracks?limit=16&time_range=short_term")
                    .bearer_auth(&token)
            })
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Ok(Vec::new());
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let tracks = body
            .get("items")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(Self::parse_track).collect())
            .unwrap_or_default();
        Ok(tracks)
    }

    pub async fn get_queue(&self) -> Result<QueueState, String> {
        let token = self.valid_access_token().await?;
        let resp = self
            .send_with_rate_limit_retry(|| {
                self.http
                    .get("https://api.spotify.com/v1/me/player/queue")
                    .bearer_auth(&token)
            })
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Ok(QueueState {
                currently_playing: None,
                queue: Vec::new(),
                can_undo: false,
                context_label: String::new(),
                queued_count: 0,
            });
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let currently_playing = body.get("currently_playing").and_then(Self::parse_track);
        let queue = body
            .get("queue")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(Self::parse_track).collect())
            .unwrap_or_default();
        Ok(QueueState {
            currently_playing,
            queue,
            can_undo: false,
            context_label: String::new(),
            queued_count: 0,
        })
    }

    pub async fn add_to_queue(&self, uri: &str) -> Result<(), String> {
        let token = self.valid_access_token().await?;
        let url = format!(
            "https://api.spotify.com/v1/me/player/queue?uri={}",
            urlencoding::encode(uri)
        );
        let resp = self
            .http
            .post(&url)
            .bearer_auth(&token)
            .header("Content-Length", "0")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!(
                "No se pudo añadir a la cola (requiere Spotify Premium y dispositivo activo): {}",
                resp.status()
            ));
        }
        Ok(())
    }

    pub async fn get_devices(&self) -> Result<Vec<ConnectDevice>, String> {
        let token = self.valid_access_token().await?;
        let resp = self
            .send_with_rate_limit_retry(|| {
                self.http
                    .get("https://api.spotify.com/v1/me/player/devices")
                    .bearer_auth(&token)
            })
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err("No se pudieron consultar los dispositivos Spotify Connect.".to_string());
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let devices: Vec<ConnectDevice> = body
            .get("devices")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|d| {
                        Some(ConnectDevice {
                            id: d.get("id")?.as_str()?.to_string(),
                            name: d.get("name")?.as_str()?.to_string(),
                            device_type: d
                                .get("type")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Computer")
                                .to_string(),
                            is_active: d
                                .get("is_active")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false),
                            volume_percent: d
                                .get("volume_percent")
                                .and_then(|v| v.as_u64())
                                .unwrap_or(80) as u8,
                            is_restricted: d
                                .get("is_restricted")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        *self.device_cache.lock().await = Some((Instant::now(), devices.clone()));
        Ok(devices)
    }

    pub async fn transfer_playback(&self, device_id: &str, play: bool) -> Result<(), String> {
        let token = self.valid_access_token().await?;
        let resp = self
            .http
            .put("https://api.spotify.com/v1/me/player")
            .bearer_auth(&token)
            .json(&json!({ "device_ids": [device_id], "play": play }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!(
                "No se pudo transferir la reproducción ({})",
                resp.status()
            ));
        }
        self.invalidate_device_cache().await;
        self.invalidate_playback_cache().await;
        Ok(())
    }

    pub async fn find_device_by_name(&self, target_name: &str) -> Option<ConnectDevice> {
        let lower = target_name.trim().to_lowercase();
        {
            let guard = self.device_cache.lock().await;
            if let Some((ts, ref cached)) = *guard {
                if ts.elapsed() < Duration::from_secs(120) {
                    if let Some(found) = cached
                        .iter()
                        .find(|d| d.name.trim().to_lowercase() == lower || d.name.to_lowercase().contains(&lower))
                    {
                        return Some(found.clone());
                    }
                }
            }
        }
        let devices = self.get_devices().await.ok()?;
        devices
            .into_iter()
            .find(|d| d.name.trim().to_lowercase() == lower || d.name.to_lowercase().contains(&lower))
    }

    pub async fn play_uri_on_device(
        &self,
        device_id: Option<&str>,
        context_uri: Option<String>,
        track_uri: Option<String>,
    ) -> Result<(), String> {
        let token = self.valid_access_token().await?;
        let mut body = serde_json::Map::new();
        if let Some(ctx) = context_uri {
            body.insert("context_uri".to_string(), json!(ctx));
            if let Some(offset) = track_uri {
                if offset.starts_with("spotify:track:") {
                    body.insert("offset".to_string(), json!({ "uri": offset }));
                }
            }
        } else if let Some(uri) = track_uri {
            body.insert("uris".to_string(), json!([uri]));
        }

        let endpoint = match device_id {
            Some(id) if !id.trim().is_empty() => format!(
                "https://api.spotify.com/v1/me/player/play?device_id={}",
                urlencoding::encode(id)
            ),
            _ => "https://api.spotify.com/v1/me/player/play".to_string(),
        };

        let mut resp = self
            .http
            .put(&endpoint)
            .bearer_auth(&token)
            .json(&Value::Object(body.clone()))
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if resp.status().as_u16() == 404 && device_id.is_none() {
            if let Ok(devices) = self.get_devices().await {
                if let Some(dev) = devices.iter().find(|d| !d.is_restricted).or_else(|| devices.first()) {
                    let url = format!(
                        "https://api.spotify.com/v1/me/player/play?device_id={}",
                        urlencoding::encode(&dev.id)
                    );
                    resp = self
                        .http
                        .put(&url)
                        .bearer_auth(&token)
                        .json(&Value::Object(body))
                        .send()
                        .await
                        .map_err(|e| e.to_string())?;
                }
            }
        }

        if !resp.status().is_success() {
            if resp.status().as_u16() == 404 {
                self.invalidate_device_cache().await;
            }
            return Err(format!(
                "No se pudo reproducir en Spotify Connect ({}).",
                resp.status()
            ));
        }
        self.invalidate_playback_cache().await;
        Ok(())
    }

    pub async fn play_uri(
        &self,
        context_uri: Option<String>,
        track_uri: Option<String>,
    ) -> Result<(), String> {
        self.play_uri_on_device(None, context_uri, track_uri).await
    }

    pub async fn player_command(
        &self,
        action: &str,
        value_u64: Option<u64>,
        value_bool: Option<bool>,
        value_str: Option<String>,
    ) -> Result<(), String> {
        let token = self.valid_access_token().await?;
        let resp = match action {
            "play" => {
                self.http
                    .put("https://api.spotify.com/v1/me/player/play")
                    .bearer_auth(&token)
                    .header("Content-Length", "0")
                    .send()
                    .await
            }
            "pause" => {
                self.http
                    .put("https://api.spotify.com/v1/me/player/pause")
                    .bearer_auth(&token)
                    .header("Content-Length", "0")
                    .send()
                    .await
            }
            "next" => {
                self.http
                    .post("https://api.spotify.com/v1/me/player/next")
                    .bearer_auth(&token)
                    .header("Content-Length", "0")
                    .send()
                    .await
            }
            "previous" => {
                self.http
                    .post("https://api.spotify.com/v1/me/player/previous")
                    .bearer_auth(&token)
                    .header("Content-Length", "0")
                    .send()
                    .await
            }
            "seek" => {
                let pos = value_u64.unwrap_or(0);
                self.http
                    .put(format!(
                        "https://api.spotify.com/v1/me/player/seek?position_ms={}",
                        pos
                    ))
                    .bearer_auth(&token)
                    .header("Content-Length", "0")
                    .send()
                    .await
            }
            "volume" => {
                let vol = value_u64.unwrap_or(80).min(100);
                self.http
                    .put(format!(
                        "https://api.spotify.com/v1/me/player/volume?volume_percent={}",
                        vol
                    ))
                    .bearer_auth(&token)
                    .header("Content-Length", "0")
                    .send()
                    .await
            }
            "shuffle" => {
                let st = value_bool.unwrap_or(false);
                self.http
                    .put(format!(
                        "https://api.spotify.com/v1/me/player/shuffle?state={}",
                        st
                    ))
                    .bearer_auth(&token)
                    .header("Content-Length", "0")
                    .send()
                    .await
            }
            "repeat" => {
                let mode = value_str.unwrap_or_else(|| "off".to_string());
                self.http
                    .put(format!(
                        "https://api.spotify.com/v1/me/player/repeat?state={}",
                        urlencoding::encode(&mode)
                    ))
                    .bearer_auth(&token)
                    .header("Content-Length", "0")
                    .send()
                    .await
            }
            _ => return Err("Acción desconocida".to_string()),
        }
        .map_err(|e| e.to_string())?;

        if !resp.status().is_success() {
            return Err(format!("Spotify API devolvió {}", resp.status()));
        }
        self.invalidate_playback_cache().await;
        Ok(())
    }

    pub async fn set_track_liked(&self, track_id: &str, liked: bool) -> Result<(), String> {
        let token = self.valid_access_token().await?;
        let url = format!(
            "https://api.spotify.com/v1/me/tracks?ids={}",
            urlencoding::encode(track_id)
        );
        let req = if liked {
            self.http.put(&url)
        } else {
            self.http.delete(&url)
        };
        let resp = req
            .bearer_auth(&token)
            .header("Content-Length", "0")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("No se pudo actualizar favorito ({})", resp.status()));
        }
        Ok(())
    }

    fn parse_album_summary(item: &Value) -> Option<AlbumSummary> {
        let id = item.get("id")?.as_str()?.to_string();
        let uri = item
            .get("uri")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Álbum")
            .to_string();
        let artist = item
            .get("artists")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default();
        let artist_id = item
            .pointer("/artists/0/id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let cover_url = item
            .pointer("/images/0/url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let release_date = item
            .get("release_date")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let album_type = item
            .get("album_type")
            .and_then(|v| v.as_str())
            .unwrap_or("album")
            .to_string();
        let total_tracks = item
            .get("total_tracks")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as u32;

        Some(AlbumSummary {
            id,
            uri,
            name,
            artist,
            artist_id,
            cover_url,
            release_date,
            album_type,
            total_tracks,
            source: "spotify_api".to_string(),
        })
    }

    fn parse_artist_summary(item: &Value) -> Option<ArtistSummary> {
        let id = item.get("id")?.as_str()?.to_string();
        let uri = item
            .get("uri")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Artista")
            .to_string();
        let image_url = item
            .pointer("/images/0/url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let followers = item.pointer("/followers/total").and_then(|v| v.as_u64());
        let genres = item
            .get("genres")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|g| g.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();

        Some(ArtistSummary {
            id,
            uri,
            name,
            image_url,
            followers,
            genres,
            source: "spotify_api".to_string(),
        })
    }

    pub async fn get_artist_page(&self, artist_id: &str) -> Result<ArtistPage, String> {
        let token = self.valid_access_token().await?;
        let aid = urlencoding::encode(artist_id.trim());

        let artist_url = format!("https://api.spotify.com/v1/artists/{}", aid);
        let top_url = format!(
            "https://api.spotify.com/v1/artists/{}/top-tracks?market=from_token",
            aid
        );
        let albums_url = format!(
            "https://api.spotify.com/v1/artists/{}/albums?include_groups=album,single&market=from_token&limit=30",
            aid
        );

        let (artist_res, top_res, albums_res) = tokio::join!(
            self.http.get(&artist_url).bearer_auth(&token).send(),
            self.http.get(&top_url).bearer_auth(&token).send(),
            self.http.get(&albums_url).bearer_auth(&token).send(),
        );

        let artist_json: Value = artist_res
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        let artist = Self::parse_artist_summary(&artist_json)
            .ok_or_else(|| "No se encontró el artista en Spotify.".to_string())?;

        let top_tracks = if let Ok(r) = top_res {
            if let Ok(v) = r.json::<Value>().await {
                v["tracks"]
                    .as_array()
                    .map(|arr| arr.iter().filter_map(Self::parse_track).collect())
                    .unwrap_or_default()
            } else {
                Vec::new()
            }
        } else {
            Vec::new()
        };

        let mut albums = Vec::new();
        let mut singles = Vec::new();
        if let Ok(r) = albums_res {
            if let Ok(v) = r.json::<Value>().await {
                if let Some(items) = v["items"].as_array() {
                    for it in items {
                        if let Some(al) = Self::parse_album_summary(it) {
                            if al.album_type.eq_ignore_ascii_case("single") {
                                singles.push(al);
                            } else {
                                albums.push(al);
                            }
                        }
                    }
                }
            }
        }

        Ok(ArtistPage {
            artist,
            top_tracks,
            albums,
            singles,
            related_artists: Vec::new(),
        })
    }

    pub async fn get_album_page(&self, album_id: &str) -> Result<AlbumPage, String> {
        let token = self.valid_access_token().await?;
        let url = format!(
            "https://api.spotify.com/v1/albums/{}?market=from_token",
            urlencoding::encode(album_id.trim())
        );
        let resp = self
            .http
            .get(&url)
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("No se pudo cargar el álbum ({})", resp.status()));
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        let album = Self::parse_album_summary(&body)
            .ok_or_else(|| "Álbum inválido en Spotify.".to_string())?;
        let label = body
            .get("label")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let copyrights = body
            .get("copyrights")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|c| c.get("text").and_then(|t| t.as_str()).map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();

        let tracks = body
            .pointer("/tracks/items")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| {
                        let id = item.get("id")?.as_str()?.to_string();
                        let uri = item
                            .get("uri")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let title = item
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Sin título")
                            .to_string();
                        let artist = item
                            .get("artists")
                            .and_then(|v| v.as_array())
                            .map(|a| {
                                a.iter()
                                    .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                                    .collect::<Vec<_>>()
                                    .join(", ")
                            })
                            .unwrap_or_else(|| album.artist.clone());
                        let artist_id = item
                            .pointer("/artists/0/id")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .or_else(|| album.artist_id.clone());
                        let duration_ms = item
                            .get("duration_ms")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0);
                        let explicit = item
                            .get("explicit")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        Some(TrackInfo {
                            id,
                            uri,
                            title,
                            artist,
                            album: album.name.clone(),
                            duration_ms,
                            cover_url: album.cover_url.clone(),
                            source: "spotify_api".to_string(),
                            local_path: None,
                            explicit,
                            artist_id,
                            album_id: Some(album.id.clone()),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        Ok(AlbumPage {
            album,
            label,
            copyrights,
            tracks,
        })
    }

    pub async fn get_new_releases(&self) -> Result<Vec<AlbumSummary>, String> {
        let token = self.valid_access_token().await?;
        let resp = self
            .http
            .get("https://api.spotify.com/v1/browse/new-releases?limit=24")
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Novedades no disponibles ({})", resp.status()));
        }
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        Ok(body
            .pointer("/albums/items")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(Self::parse_album_summary).collect())
            .unwrap_or_default())
    }

    pub async fn get_radio_tracks(
        &self,
        seed_track_id: &str,
        artist_id: Option<&str>,
        artist_name: &str,
    ) -> Result<Vec<TrackInfo>, String> {
        let mut tracks = Vec::new();
        let mut seen = std::collections::HashSet::new();
        if !seed_track_id.is_empty() {
            seen.insert(seed_track_id.to_string());
        }

        if let Some(aid) = artist_id.filter(|s| !s.trim().is_empty()) {
            if let Ok(page) = self.get_artist_page(aid).await {
                for t in page.top_tracks {
                    if seen.insert(t.id.clone()) {
                        tracks.push(t);
                    }
                }
            }
        }

        if !artist_name.trim().is_empty() {
            if let Ok(res) = self.search(artist_name).await {
                for t in res.tracks {
                    if seen.insert(t.id.clone()) {
                        tracks.push(t);
                    }
                }
            }
        }

        tracks.truncate(25);
        Ok(tracks)
    }
}

#[cfg(test)]
mod token_tests {
    use super::SpotifyClient;

    #[test]
    fn token_needs_refresh_triggers_within_five_minute_window() {
        assert!(!SpotifyClient::token_needs_refresh(1_000, 500));
        assert!(SpotifyClient::token_needs_refresh(1_000, 700));
        assert!(SpotifyClient::token_needs_refresh(1_000, 1_100));
    }
}
