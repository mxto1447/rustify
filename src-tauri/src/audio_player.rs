use crate::models::{NowPlayingState, QueueState, RgbColor, TrackInfo};
use librespot::{
    core::{
        authentication::Credentials,
        cache::Cache,
        config::SessionConfig,
        session::Session,
        SpotifyUri,
    },
    playback::{
        audio_backend,
        config::{AudioFormat, Bitrate, PlayerConfig},
        mixer::{softmixer::SoftMixer, Mixer, MixerConfig},
        player::{Player, PlayerEvent},
    },
};
use reqwest::Client;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::Emitter;
use tokio::sync::Mutex;

struct ActiveEngine {
    session: Session,
    player: Arc<Player>,
    mixer: SoftMixer,
}

#[derive(Default)]
struct PlaybackMemory {
    is_playing: bool,
    current_track: Option<TrackInfo>,
    queue: Vec<TrackInfo>,
    history: Vec<TrackInfo>,
    progress_ms: u64,
    duration_ms: u64,
    volume_percent: u8,
    shuffle: bool,
    repeat_mode: String, // "off" | "context" | "track"
    accent_color: RgbColor,
    last_error: Option<String>,
}

pub struct NativeAudioPlayer {
    engine: Mutex<Option<ActiveEngine>>,
    state: Arc<Mutex<PlaybackMemory>>,
    http: Client,
    accent_cache: Arc<Mutex<HashMap<String, RgbColor>>>,
    app_handle: Arc<Mutex<Option<tauri::AppHandle>>>,
}

impl NativeAudioPlayer {
    pub fn new() -> Arc<Self> {
        let mut mem = PlaybackMemory::default();
        mem.volume_percent = 80;
        mem.repeat_mode = "off".to_string();
        let http = Client::builder()
            .pool_max_idle_per_host(2)
            .pool_idle_timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| Client::new());
        Arc::new(Self {
            engine: Mutex::new(None),
            state: Arc::new(Mutex::new(mem)),
            http,
            accent_cache: Arc::new(Mutex::new(HashMap::new())),
            app_handle: Arc::new(Mutex::new(None)),
        })
    }

    pub async fn set_app_handle(&self, handle: tauri::AppHandle) {
        *self.app_handle.lock().await = Some(handle);
    }

    pub async fn is_playing(&self) -> bool {
        self.state.lock().await.is_playing
    }

    pub async fn is_connected(&self) -> bool {
        let guard = self.engine.lock().await;
        if let Some(ref eng) = *guard {
            return !eng.session.is_invalid() && !eng.player.is_invalid();
        }
        false
    }

    pub async fn last_error(&self) -> Option<String> {
        self.state.lock().await.last_error.clone()
    }

    pub fn has_cached_credentials(&self) -> bool {
        cache_dir().join("credentials.json").exists()
    }

    pub async fn clear_cache(&self) {
        let cred_file = cache_dir().join("credentials.json");
        if cred_file.exists() {
            let _ = std::fs::remove_file(cred_file);
        }
    }

    pub async fn disconnect(&self) {
        let mut guard = self.engine.lock().await;
        if let Some(eng) = guard.take() {
            eng.player.stop();
            eng.session.shutdown();
        }
        let mut st = self.state.lock().await;
        st.is_playing = false;
        st.current_track = None;
    }

    pub async fn connect_with_playback_token(
        self: &Arc<Self>,
        access_token: &str,
    ) -> Result<(), String> {
        self.disconnect().await;
        self.clear_cache().await;
        self.ensure_connected(access_token, crate::spotify_api::LIBRESPOT_CLIENT_ID)
            .await
    }

    pub async fn ensure_connected(
        self: &Arc<Self>,
        access_token: &str,
        client_id: &str,
    ) -> Result<(), String> {
        if self.is_connected().await {
            return Ok(());
        }

        let dir = cache_dir();
        let files_dir = dir.join("files");
        let cache = Cache::new(Some(&dir), Some(&dir), Some(&files_dir), None).ok();

        let mut connected_session: Option<Session> = None;
        let mut last_err = String::new();

        // 1. Try cached librespot credentials first (instant startup)
        if let Some(ref c) = cache {
            if let Some(cached_creds) = c.credentials() {
                let session = Session::new(SessionConfig::default(), cache.clone());
                match session.connect(cached_creds, true).await {
                    Ok(()) => connected_session = Some(session),
                    Err(e) => {
                        last_err = format!("{}", e);
                    }
                }
            }
        }

        // 2. Connect with access token using official librespot Client ID (caches credentials on disk)
        if connected_session.is_none() && !access_token.trim().is_empty() {
            let session = Session::new(SessionConfig::default(), cache.clone());
            let creds = Credentials::with_access_token(access_token);
            match session.connect(creds, true).await {
                Ok(()) => connected_session = Some(session),
                Err(e) => {
                    last_err = format!("{}", e);
                }
            }
        }

        // 3. Fallback: try custom client_id if explicitly provided and different from default
        let trimmed_cid = client_id.trim();
        if connected_session.is_none()
            && !trimmed_cid.is_empty()
            && trimmed_cid != crate::spotify_api::LIBRESPOT_CLIENT_ID
            && !access_token.trim().is_empty()
        {
            let mut cfg = SessionConfig::default();
            cfg.client_id = trimmed_cid.to_string();
            let session = Session::new(cfg, cache);
            let creds = Credentials::with_access_token(access_token);
            match session.connect(creds, true).await {
                Ok(()) => connected_session = Some(session),
                Err(e) => {
                    last_err = format!("{}", e);
                }
            }
        }

        let session = match connected_session {
            Some(s) => s,
            None => {
                let msg = format!(
                    "No se pudo conectar el motor nativo de Spotify ({}). Reconecta con el botón 'Activar audio nativo (1 clic)' (requiere Spotify Premium).",
                    last_err
                );
                self.state.lock().await.last_error = Some(msg.clone());
                return Err(msg);
            }
        };

        let mixer = SoftMixer::open(MixerConfig::default())
            .map_err(|e| format!("Error iniciando mezclador de audio: {}", e))?;

        let initial_vol = self.state.lock().await.volume_percent;
        mixer.set_volume(percent_to_u16(initial_vol));

        let backend = audio_backend::find(None)
            .ok_or_else(|| "No se encontró dispositivo de salida de audio (rodio/WASAPI).".to_string())?;

        let mut player_cfg = PlayerConfig::default();
        player_cfg.bitrate = Bitrate::Bitrate320;
        player_cfg.gapless = true;
        player_cfg.position_update_interval = Some(Duration::from_millis(2000));

        let audio_format = AudioFormat::default();
        let player = Player::new(
            player_cfg,
            session.clone(),
            mixer.get_soft_volume(),
            move || backend(None, audio_format),
        );

        let mut events = player.get_player_event_channel();
        let self_weak = Arc::downgrade(self);

        tokio::spawn(async move {
            while let Some(ev) = events.recv().await {
                let Some(this) = self_weak.upgrade() else {
                    break;
                };
                let mut should_emit = false;
                match ev {
                    PlayerEvent::Playing { position_ms, .. } => {
                        let mut st = this.state.lock().await;
                        st.is_playing = true;
                        st.progress_ms = position_ms as u64;
                        st.last_error = None;
                        should_emit = true;
                    }
                    PlayerEvent::Paused { position_ms, .. } => {
                        let mut st = this.state.lock().await;
                        st.is_playing = false;
                        st.progress_ms = position_ms as u64;
                        should_emit = true;
                    }
                    PlayerEvent::Seeked { position_ms, .. }
                    | PlayerEvent::PositionCorrection { position_ms, .. } => {
                        let mut st = this.state.lock().await;
                        st.progress_ms = position_ms as u64;
                        should_emit = true;
                    }
                    PlayerEvent::PositionChanged { position_ms, .. } => {
                        let mut st = this.state.lock().await;
                        st.progress_ms = position_ms as u64;
                    }
                    PlayerEvent::TrackChanged { audio_item } => {
                        let mut st = this.state.lock().await;
                        if audio_item.duration_ms > 0 {
                            st.duration_ms = audio_item.duration_ms as u64;
                        }
                        should_emit = true;
                    }
                    PlayerEvent::TimeToPreloadNextTrack { .. } => {
                        let next_uri = {
                            let st = this.state.lock().await;
                            st.queue.first().map(|t| t.uri.clone())
                        };
                        if let Some(uri_str) = next_uri {
                            if let Ok(uri) = SpotifyUri::from_uri(&uri_str) {
                                let guard = this.engine.lock().await;
                                if let Some(ref eng) = *guard {
                                    eng.player.preload(uri);
                                }
                            }
                        }
                    }
                    PlayerEvent::EndOfTrack { .. } => {
                        let _ = this.advance_after_end().await;
                        should_emit = true;
                    }
                    PlayerEvent::Unavailable { .. } => {
                        let mut st = this.state.lock().await;
                        st.last_error = Some(
                            "Pista no disponible para reproducción directa (requiere Spotify Premium)."
                                .to_string(),
                        );
                        st.is_playing = false;
                        should_emit = true;
                    }
                    PlayerEvent::Stopped { .. } => {
                        let mut st = this.state.lock().await;
                        st.is_playing = false;
                        should_emit = true;
                    }
                    _ => {}
                }
                if should_emit {
                    if let Some(ref h) = *this.app_handle.lock().await {
                        let _ = h.emit("playback-updated", ());
                    }
                }
            }
        });

        *self.engine.lock().await = Some(ActiveEngine {
            session,
            player,
            mixer,
        });
        self.state.lock().await.last_error = None;
        Ok(())
    }

    async fn accent_for_url(&self, url: &str) -> RgbColor {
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
        let cache_arc = Arc::clone(&self.accent_cache);
        let state_arc = Arc::clone(&self.state);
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
            cache_arc.lock().await.insert(url_owned.clone(), color.clone());
            {
                let mut st = state_arc.lock().await;
                if st
                    .current_track
                    .as_ref()
                    .and_then(|t| t.cover_url.as_deref())
                    == Some(url_owned.as_str())
                {
                    st.accent_color = color;
                }
            }
            if let Some(ref handle) = *app_arc.lock().await {
                let _ = handle.emit("playback-updated", ());
            }
        });
        RgbColor::default()
    }

    pub async fn play_track(
        self: &Arc<Self>,
        access_token: &str,
        client_id: &str,
        track: TrackInfo,
        upcoming: Option<Vec<TrackInfo>>,
    ) -> Result<(), String> {
        self.ensure_connected(access_token, client_id).await?;

        let uri = SpotifyUri::from_uri(&track.uri)
            .map_err(|_| format!("URI de pista inválida: {}", track.uri))?;

        let next_preload_uri = upcoming
            .as_ref()
            .and_then(|list| list.first())
            .and_then(|t| SpotifyUri::from_uri(&t.uri).ok());

        let accent = if let Some(ref url) = track.cover_url {
            self.accent_for_url(url).await
        } else {
            RgbColor::default()
        };

        {
            let mut st = self.state.lock().await;
            if let Some(prev) = st.current_track.take() {
                if prev.uri != track.uri {
                    st.history.push(prev);
                    if st.history.len() > 50 {
                        st.history.remove(0);
                    }
                }
            }
            st.duration_ms = track.duration_ms;
            st.progress_ms = 0;
            st.is_playing = true;
            st.accent_color = accent;
            st.current_track = Some(track);
            if let Some(next_list) = upcoming {
                st.queue = next_list;
            }
        }

        let guard = self.engine.lock().await;
        let Some(ref eng) = *guard else {
            return Err("Motor de audio no inicializado.".to_string());
        };
        eng.player.load(uri, true, 0);
        if let Some(next_uri) = next_preload_uri {
            eng.player.preload(next_uri);
        }
        drop(guard);
        if let Some(ref handle) = *self.app_handle.lock().await {
            let _ = handle.emit("playback-updated", ());
        }
        Ok(())
    }

    pub async fn add_to_queue(&self, track: TrackInfo) {
        let mut st = self.state.lock().await;
        st.queue.push(track);
    }

    async fn advance_after_end(&self) -> Result<(), String> {
        let next_track = {
            let mut st = self.state.lock().await;
            if st.repeat_mode == "track" {
                st.current_track.clone()
            } else if !st.queue.is_empty() {
                let idx = if st.shuffle && st.queue.len() > 1 {
                    (std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .subsec_nanos() as usize)
                        % st.queue.len()
                } else {
                    0
                };
                let next = st.queue.remove(idx);
                if let Some(prev) = st.current_track.replace(next.clone()) {
                    if st.repeat_mode == "context" {
                        st.queue.push(prev.clone());
                    }
                    st.history.push(prev);
                }
                st.progress_ms = 0;
                st.duration_ms = next.duration_ms;
                Some(next)
            } else {
                st.is_playing = false;
                None
            }
        };

        if let Some(tr) = next_track {
            let accent = if let Some(ref url) = tr.cover_url {
                self.accent_for_url(url).await
            } else {
                RgbColor::default()
            };
            self.state.lock().await.accent_color = accent;

            if let Ok(uri) = SpotifyUri::from_uri(&tr.uri) {
                let guard = self.engine.lock().await;
                if let Some(ref eng) = *guard {
                    eng.player.load(uri, true, 0);
                }
            }
        }
        Ok(())
    }

    pub async fn next_track(&self) -> Result<bool, String> {
        let has_queue = !self.state.lock().await.queue.is_empty();
        if !has_queue {
            return Ok(false);
        }
        self.advance_after_end().await?;
        Ok(true)
    }

    pub async fn previous_track(&self) -> Result<bool, String> {
        let (should_restart, prev_track) = {
            let mut st = self.state.lock().await;
            if st.progress_ms > 3500 {
                (true, None)
            } else if let Some(prev) = st.history.pop() {
                if let Some(curr) = st.current_track.replace(prev.clone()) {
                    st.queue.insert(0, curr);
                }
                st.progress_ms = 0;
                st.duration_ms = prev.duration_ms;
                (false, Some(prev))
            } else {
                (true, None)
            }
        };

        if should_restart {
            self.seek(0).await?;
            return Ok(true);
        }

        if let Some(tr) = prev_track {
            if let Ok(uri) = SpotifyUri::from_uri(&tr.uri) {
                let guard = self.engine.lock().await;
                if let Some(ref eng) = *guard {
                    eng.player.load(uri, true, 0);
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    pub async fn toggle_play_pause(&self) -> Result<bool, String> {
        let is_playing = self.state.lock().await.is_playing;
        if is_playing {
            self.pause().await?;
            Ok(false)
        } else {
            self.play().await?;
            Ok(true)
        }
    }

    pub async fn play(&self) -> Result<(), String> {
        let guard = self.engine.lock().await;
        if let Some(ref eng) = *guard {
            eng.player.play();
            self.state.lock().await.is_playing = true;
            return Ok(());
        }
        Err("Motor de audio nativo inactivo.".to_string())
    }

    pub async fn pause(&self) -> Result<(), String> {
        let guard = self.engine.lock().await;
        if let Some(ref eng) = *guard {
            eng.player.pause();
            self.state.lock().await.is_playing = false;
            return Ok(());
        }
        Err("Motor de audio nativo inactivo.".to_string())
    }

    pub async fn seek(&self, position_ms: u64) -> Result<(), String> {
        let guard = self.engine.lock().await;
        if let Some(ref eng) = *guard {
            eng.player.seek(position_ms as u32);
            self.state.lock().await.progress_ms = position_ms;
            return Ok(());
        }
        Err("Motor de audio nativo inactivo.".to_string())
    }

    pub async fn set_volume(&self, percent: u8) -> Result<(), String> {
        let clamped = percent.min(100);
        self.state.lock().await.volume_percent = clamped;
        let guard = self.engine.lock().await;
        if let Some(ref eng) = *guard {
            eng.mixer.set_volume(percent_to_u16(clamped));
        }
        Ok(())
    }

    pub async fn set_shuffle(&self, shuffle: bool) {
        self.state.lock().await.shuffle = shuffle;
    }

    pub async fn set_repeat(&self, mode: String) {
        self.state.lock().await.repeat_mode = mode;
    }

    pub async fn has_active_track(&self) -> bool {
        self.state.lock().await.current_track.is_some()
    }

    pub async fn get_now_playing(&self) -> Option<NowPlayingState> {
        let st = self.state.lock().await;
        let track = st.current_track.clone()?;
        Some(NowPlayingState {
            is_playing: st.is_playing,
            source: "spotify_api".to_string(),
            track: Some(track),
            progress_ms: st.progress_ms,
            duration_ms: st.duration_ms,
            volume_percent: st.volume_percent,
            shuffle: st.shuffle,
            repeat_mode: st.repeat_mode.clone(),
            is_liked: false,
            device_name: Some("Rustify (Audio Nativo Rust)".to_string()),
            accent_color: st.accent_color.clone(),
            smtc_app_name: None,
        })
    }

    pub async fn get_queue(&self) -> QueueState {
        let st = self.state.lock().await;
        QueueState {
            currently_playing: st.current_track.clone(),
            queue: st.queue.clone(),
        }
    }
}

fn cache_dir() -> PathBuf {
    let dir = crate::config::app_data_dir().join("librespot_cache");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn percent_to_u16(percent: u8) -> u16 {
    let p = (percent.min(100) as f64) / 100.0;
    (p * u16::MAX as f64).round() as u16
}
