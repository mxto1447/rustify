//! Native Mystify playback, authentication, catalog, DSP & lyrics engine bridge.
//!
//! Uses `mystify-core` (OAuth 2.0 Device Flow + optional Spotify Desktop DPoP `dbrts`,
//! Pathfinder GraphQL, SpClient, PlayPlay decryption, direct CDN audio streaming,
//! multi-source synced lyrics) + `mystify-player` + `mystify-audio` (cpal WASAPI,
//! 6/12-band EQ, Auto Preamp, Limiter, Sound Effects, WSOLA Pitch/Key Shifter,
//! Loudness Normalization, Smart Crossfade, live FFT Spectrum).
//! Zero Spotify Soloist binary, zero librespot, zero Developer Client ID required!

use crate::models::{
    AlbumPage, AlbumSummary, AppSettings, ArtistPage, ArtistSummary, AudioOutputDevice,
    DeviceLoginPollResult, DeviceLoginStart, LyricLine, LyricWord, LyricsResponse, MystifyCard,
    MystifyEngineStatus, MystifyHomeChip, MystifyHomeData, MystifyHomeSection, MystifyLibraryItem,
    NowPlayingState, PlaylistSummary, QueueState, RgbColor, SearchResults, TrackInfo,
};
use mystify_audio::eq::{EqConfig, EqEffect};
use mystify_audio::Spectrum;
use mystify_core::catalog::{
    self, AlbumRef, ArtistRef, Card, EntityKind, ImageSet, ImageSource, LibraryKind, Track,
};
use mystify_core::login::{self, DevicePoll, DEFAULT_SCOPES};
use mystify_core::spclient::{self, AudioQuality};
use mystify_core::{actions, lyrics as mystify_lyrics, readings, releases, ApiClient, AuthSession, Dbrts, Pathfinder, SpClient};
use mystify_player::{AbRepeat, AbRepeatAction, Player, PlayerCommand, RepeatMode, ShuffleMode};
use std::collections::HashSet;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::Emitter;
use tokio::sync::{Mutex, RwLock};

#[derive(Clone)]
struct ActiveSession {
    _session: AuthSession,
    api: ApiClient,
    pf: Pathfinder,
    sp: SpClient,
    player: Player,
    username: Option<String>,
    display_name: Option<String>,
    product: Option<String>,
    avatar_url: Option<String>,
}

pub struct MystifyEngine {
    active: RwLock<Option<ActiveSession>>,
    liked_uris: RwLock<HashSet<String>>,
    shuffle_mode: RwLock<ShuffleMode>,
    spectrum: StdMutex<Spectrum>,
    spectrum_levels: StdMutex<Vec<f32>>,
    app_handle: Mutex<Option<tauri::AppHandle>>,
    broadcaster_started: Mutex<bool>,
}

impl MystifyEngine {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            active: RwLock::new(None),
            liked_uris: RwLock::new(HashSet::new()),
            shuffle_mode: RwLock::new(ShuffleMode::Random),
            spectrum: StdMutex::new(Spectrum::default()),
            spectrum_levels: StdMutex::new(vec![0.0; 32]),
            app_handle: Mutex::new(None),
            broadcaster_started: Mutex::new(false),
        })
    }

    pub async fn set_app_handle(self: &Arc<Self>, handle: tauri::AppHandle) {
        *self.app_handle.lock().await = Some(handle);
        self.ensure_broadcaster().await;
    }

    async fn ensure_broadcaster(self: &Arc<Self>) {
        let mut started = self.broadcaster_started.lock().await;
        if *started {
            return;
        }
        *started = true;
        drop(started);

        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut last_gen: u64 = 0;
            let mut last_playing = false;
            let mut last_pos_bucket: u64 = 0;
            let mut last_loading = false;
            loop {
                tokio::time::sleep(Duration::from_millis(250)).await;
                let Some(this) = weak.upgrade() else {
                    break;
                };
                let handle = { this.app_handle.lock().await.clone() };
                let Some(handle) = handle else {
                    continue;
                };
                let active_opt = { this.active.read().await.clone() };
                let Some(act) = active_opt else {
                    continue;
                };
                let snap = act.player.snapshot();
                let is_playing = snap.is_playing();
                let pos_bucket = snap.position_ms / 500;
                let changed = snap.playback_generation != last_gen
                    || is_playing != last_playing
                    || snap.audio_loading != last_loading
                    || (is_playing && pos_bucket != last_pos_bucket);
                if changed {
                    last_gen = snap.playback_generation;
                    last_playing = is_playing;
                    last_pos_bucket = pos_bucket;
                    last_loading = snap.audio_loading;
                    if let Some(np) = this.build_now_playing_from_snap(&snap).await {
                        let _ = handle.emit("mystify-state-updated", &np);
                    }
                }
            }
        });
    }

    pub fn dbrts_available(&self) -> bool {
        Dbrts::load_default().is_ok()
    }

    pub async fn status(&self) -> MystifyEngineStatus {
        let guard = self.active.read().await;
        let quality = spclient::audio_quality().cache_tag().to_string();
        if let Some(ref act) = *guard {
            let snap = act.player.snapshot();
            MystifyEngineStatus {
                connected: true,
                user_name: act.display_name.clone().or_else(|| act.username.clone()),
                username: act.username.clone(),
                product: act.product.clone(),
                avatar_url: act.avatar_url.clone(),
                audio_quality: quality,
                format_label: (!snap.format_label.is_empty()).then(|| snap.format_label.clone()),
                audio_backend: snap.audio_backend.to_string(),
                dbrts_available: self.dbrts_available(),
            }
        } else {
            MystifyEngineStatus {
                connected: false,
                user_name: None,
                username: None,
                product: None,
                avatar_url: None,
                audio_quality: quality,
                format_label: None,
                audio_backend: String::new(),
                dbrts_available: self.dbrts_available(),
            }
        }
    }

    pub async fn is_connected(&self) -> bool {
        self.active.read().await.is_some()
    }

    pub async fn is_playing(&self) -> bool {
        if let Some(ref act) = *self.active.read().await {
            act.player.snapshot().is_playing()
        } else {
            false
        }
    }

    pub async fn has_active_track(&self) -> bool {
        if let Some(ref act) = *self.active.read().await {
            act.player.snapshot().now_playing.is_some()
        } else {
            false
        }
    }

    /// Tries to restore a saved device-login session or Spotify Desktop DPoP session automatically.
    pub async fn try_auto_connect(self: &Arc<Self>, settings: &AppSettings) -> Result<MystifyEngineStatus, String> {
        if self.is_connected().await {
            return Ok(self.status().await);
        }
        let session = AuthSession::from_default()
            .await
            .map_err(|e| format!("Sin sesión guardada de Spotify: {}", e))?;
        self.activate_session(session, settings).await?;
        Ok(self.status().await)
    }

    /// Starts Spotify OAuth 2.0 Device Authorization flow (no Developer App or Soloist needed!).
    pub async fn start_device_login(&self) -> Result<DeviceLoginStart, String> {
        let code = login::start_device_login(DEFAULT_SCOPES)
            .await
            .map_err(|e| format!("No se pudo iniciar sesión de dispositivo en Spotify: {}", e))?;
        Ok(DeviceLoginStart {
            device_code: code.device_code,
            user_code: code.user_code,
            verification_uri: code.verification_uri,
            verification_uri_complete: code.verification_uri_complete,
            expires_in: code.expires_in,
            interval: code.interval,
        })
    }

    /// Polls Spotify's device token endpoint once; when approved, persists and activates the native player.
    pub async fn poll_device_login(
        self: &Arc<Self>,
        device_code: &str,
        settings: &AppSettings,
    ) -> Result<DeviceLoginPollResult, String> {
        let poll = login::poll_device_token(device_code)
            .await
            .map_err(|e| format!("Error verificando inicio de sesión: {}", e))?;
        match poll {
            DevicePoll::Pending => Ok(DeviceLoginPollResult {
                status: "pending".to_string(),
                user_name: None,
                product: None,
                avatar_url: None,
            }),
            DevicePoll::SlowDown => Ok(DeviceLoginPollResult {
                status: "slow_down".to_string(),
                user_name: None,
                product: None,
                avatar_url: None,
            }),
            DevicePoll::Expired => Ok(DeviceLoginPollResult {
                status: "expired".to_string(),
                user_name: None,
                product: None,
                avatar_url: None,
            }),
            DevicePoll::Denied => Ok(DeviceLoginPollResult {
                status: "denied".to_string(),
                user_name: None,
                product: None,
                avatar_url: None,
            }),
            DevicePoll::Approved(mut stored) => {
                if stored.username.is_none() {
                    if let Some(u) = login::fetch_current_username(&stored.access_token).await {
                        stored.username = Some(u);
                    }
                }
                login::save_stored_session(&stored)
                    .map_err(|e| format!("No se pudo guardar la sesión: {}", e))?;
                let session = AuthSession::from_default()
                    .await
                    .map_err(|e| format!("No se pudo activar la sesión: {}", e))?;
                self.activate_session(session, settings).await?;
                let st = self.status().await;
                Ok(DeviceLoginPollResult {
                    status: "approved".to_string(),
                    user_name: st.user_name,
                    product: st.product,
                    avatar_url: st.avatar_url,
                })
            }
        }
    }

    async fn activate_session(
        self: &Arc<Self>,
        session: AuthSession,
        settings: &AppSettings,
    ) -> Result<(), String> {
        let api = ApiClient::from_session(&session);
        let pf = Pathfinder::new(api.clone());
        let sp = SpClient::new(api.clone());

        let profile = actions::load_profile(&api).await.ok();
        let (product, _country) = actions::account_summary(&api)
            .await
            .unwrap_or_else(|_| (String::new(), String::new()));

        let is_free = product.eq_ignore_ascii_case("free") || product.eq_ignore_ascii_case("open");
        spclient::set_account_free(is_free);
        apply_quality_setting(&settings.audio_quality);

        let player = Player::spawn(session.clone());
        // Wake frontend quickly on non-playhead player events
        let weak_handle = self.app_handle.lock().await.clone();
        if let Some(handle) = weak_handle {
            player.set_waker(move || {
                let _ = handle.emit("mystify-player-woke", ());
            });
        }

        let username = profile
            .as_ref()
            .map(|p| p.username.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| session.username());
        let display_name = profile
            .as_ref()
            .map(|p| p.display_name.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| username.clone());
        let avatar_url = profile.as_ref().and_then(|p| p.avatar.pick(200));

        // Stop previous player if any
        if let Some(prev) = self.active.write().await.take() {
            prev.player.stop();
        }

        let act = ActiveSession {
            _session: session,
            api: api.clone(),
            pf,
            sp: sp.clone(),
            player,
            username: username.clone(),
            display_name,
            product: (!product.is_empty()).then_some(product),
            avatar_url,
        };
        *self.active.write().await = Some(act);

        // Apply saved audio DSP / transitions / EQ / normalization settings
        self.apply_settings(settings).await;

        // Warm liked songs cache in background so heart indicators work immediately
        let weak = Arc::downgrade(self);
        let sp_bg = sp;
        let api_bg = api;
        let user_bg = username;
        tokio::spawn(async move {
            if let Ok(page) = catalog::load_liked_songs_for(&sp_bg, &api_bg, user_bg.as_deref()).await {
                if let Some(this) = weak.upgrade() {
                    let mut set = this.liked_uris.write().await;
                    set.clear();
                    for t in &page.tracks {
                        set.insert(t.uri.clone());
                    }
                }
            }
        });

        Ok(())
    }

    pub async fn logout(&self) -> Result<(), String> {
        if let Some(act) = self.active.write().await.take() {
            act.player.stop();
        }
        self.liked_uris.write().await.clear();
        spclient::reset_format_access();
        let _ = login::logout();
        Ok(())
    }

    async fn require_active(&self) -> Result<ActiveSession, String> {
        self.active
            .read()
            .await
            .clone()
            .ok_or_else(|| "Inicia sesión en Spotify primero.".to_string())
    }

    // ==================== SETTINGS & DSP ====================

    pub async fn apply_settings(&self, settings: &AppSettings) {
        apply_quality_setting(&settings.audio_quality);

        let Ok(act) = self.require_active().await else {
            return;
        };

        // Loudness normalization (LUFS)
        let lufs = normalization_lufs(&settings.normalization_mode);
        act.player.set_level(lufs);

        // Crossfade & Gapless
        let crossfade_ms = (settings.crossfade_secs.clamp(0.0, 12.0) * 1000.0) as u64;
        act.player.send(PlayerCommand::SetTransitions {
            gapless: true,
            crossfade_ms,
        });
        act.player
            .send(PlayerCommand::SetSmartCrossfade(settings.smart_crossfade));

        // Shuffle mode & Keep Queue
        let sm = parse_shuffle_mode(&settings.shuffle_mode);
        *self.shuffle_mode.write().await = sm;
        act.player.send(PlayerCommand::SetShuffleMode(sm));
        act.player
            .send(PlayerCommand::SetKeepQueue(settings.keep_queue_on_switch));

        // Output device
        act.player
            .send(PlayerCommand::SetOutput(settings.audio_output_device.clone()));

        // Native 6/12-band Equalizer + Auto Preamp + Effect + Pitch Shifter
        let mut gains = [0.0f32; 12];
        for (i, g) in gains.iter_mut().enumerate() {
            *g = settings.eq_bands_12.get(i).copied().unwrap_or(0.0);
        }
        let cfg = EqConfig {
            enabled: settings.eq_enabled,
            gains,
            preamp: if settings.eq_auto_preamp {
                None
            } else {
                Some(settings.eq_preamp_db)
            },
            effect: parse_eq_effect(&settings.eq_effect),
            pitch_semitones: settings.pitch_semitones.clamp(-12.0, 12.0),
            pitch_current_only: settings.pitch_current_only,
        };
        act.player.equalizer().configure(cfg);
    }

    pub async fn configure_eq(
        &self,
        enabled: bool,
        gains_12: Vec<f32>,
        auto_preamp: bool,
        preamp_db: f32,
        effect: &str,
        pitch_semitones: f32,
        pitch_current_only: bool,
    ) -> Result<f32, String> {
        let mut gains = [0.0f32; 12];
        for (i, g) in gains.iter_mut().enumerate() {
            *g = gains_12.get(i).copied().unwrap_or(0.0).clamp(-6.0, 6.0);
        }
        let cfg = EqConfig {
            enabled,
            gains,
            preamp: if auto_preamp { None } else { Some(preamp_db) },
            effect: parse_eq_effect(effect),
            pitch_semitones: pitch_semitones.clamp(-12.0, 12.0),
            pitch_current_only,
        };
        if let Ok(act) = self.require_active().await {
            act.player.equalizer().configure(cfg);
            return Ok(act.player.equalizer().preamp_db());
        }
        Ok(cfg.preamp_db(48000.0))
    }

    pub async fn set_pitch(&self, semitones: f32, current_only: bool, settings: &AppSettings) -> Result<(), String> {
        let mut gains = [0.0f32; 12];
        for (i, g) in gains.iter_mut().enumerate() {
            *g = settings.eq_bands_12.get(i).copied().unwrap_or(0.0);
        }
        let cfg = EqConfig {
            enabled: settings.eq_enabled,
            gains,
            preamp: if settings.eq_auto_preamp {
                None
            } else {
                Some(settings.eq_preamp_db)
            },
            effect: parse_eq_effect(&settings.eq_effect),
            pitch_semitones: semitones.clamp(-12.0, 12.0),
            pitch_current_only: current_only,
        };
        if let Ok(act) = self.require_active().await {
            act.player.equalizer().configure(cfg);
        }
        Ok(())
    }

    pub async fn set_audio_quality(&self, quality: &str) {
        apply_quality_setting(quality);
    }

    pub async fn set_normalization(&self, mode: &str) {
        if let Ok(act) = self.require_active().await {
            act.player.set_level(normalization_lufs(mode));
        }
    }

    pub async fn set_shuffle_mode(&self, mode: &str) {
        let sm = parse_shuffle_mode(mode);
        *self.shuffle_mode.write().await = sm;
        if let Ok(act) = self.require_active().await {
            act.player.send(PlayerCommand::SetShuffleMode(sm));
        }
    }

    pub async fn set_keep_queue(&self, keep: bool) {
        if let Ok(act) = self.require_active().await {
            act.player.send(PlayerCommand::SetKeepQueue(keep));
        }
    }

    pub async fn set_ab_repeat(&self, action: &str) -> Result<(), String> {
        let act = self.require_active().await?;
        let snap = act.player.snapshot();
        let ab_action = match action {
            "set_a" | "start" => AbRepeatAction::SetStart,
            "set_b" | "end" => AbRepeatAction::SetEnd,
            _ => AbRepeatAction::Clear,
        };
        act.player.send(PlayerCommand::SetAbRepeat {
            generation: snap.playback_generation,
            action: ab_action,
        });
        Ok(())
    }

    pub fn list_audio_outputs() -> Vec<AudioOutputDevice> {
        Player::outputs()
            .into_iter()
            .map(|(id, name)| AudioOutputDevice { id, name })
            .collect()
    }

    pub async fn set_audio_output(&self, device_id: Option<String>) {
        if let Ok(act) = self.require_active().await {
            act.player.send(PlayerCommand::SetOutput(device_id));
        }
    }

    /// Reads real-time log-spaced FFT spectrum bars (0.0..=1.0) from `mystify-audio`.
    pub async fn read_spectrum(&self, bars: usize) -> Vec<f32> {
        let count = bars.clamp(8, 64);
        let Ok(act) = self.require_active().await else {
            return vec![0.0; count];
        };
        let snap = act.player.snapshot();
        if !snap.is_playing() {
            return vec![0.0; count];
        }
        let mut edges = Vec::with_capacity(count + 1);
        let f_min = 32.0f32;
        let f_max = 16000.0f32;
        for i in 0..=count {
            let t = i as f32 / count as f32;
            edges.push(f_min * (f_max / f_min).powf(t));
        }
        let mut levels = self
            .spectrum_levels
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if levels.len() != count {
            *levels = vec![0.0; count];
        }
        let mut fft = self.spectrum.lock().unwrap_or_else(|e| e.into_inner());
        fft.read(act.player.equalizer(), &edges, &mut levels);
        levels.clone()
    }

    // ==================== PLAYBACK & QUEUE WITH UNDO ====================

    pub async fn play_track(
        &self,
        track: TrackInfo,
        upcoming: Option<Vec<TrackInfo>>,
        context_uri: Option<String>,
        context_label: Option<String>,
    ) -> Result<(), String> {
        let act = self.require_active().await?;
        let main = track_info_to_mystify(&track);
        let ctx_uri = context_uri
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| main.uri.clone());
        let label = context_label
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| track.album.clone());

        if let Some(list) = upcoming {
            if !list.is_empty() {
                let mut tracks = Vec::with_capacity(list.len() + 1);
                let mut start_idx = 0usize;
                let mut found = false;
                for (i, item) in list.iter().enumerate() {
                    if item.uri == main.uri && !found {
                        start_idx = i;
                        found = true;
                    }
                    tracks.push(track_info_to_mystify(item));
                }
                if !found {
                    tracks.insert(0, main);
                    start_idx = 0;
                }
                act.player.play_context(label, ctx_uri, tracks, start_idx);
                return Ok(());
            }
        }
        act.player.play_track(main);
        Ok(())
    }

    pub async fn play_playlist_by_id(&self, playlist_id: &str) -> Result<(), String> {
        let act = self.require_active().await?;
        let uri = normalize_uri("playlist", playlist_id);
        let page = catalog::load_playlist_for(&act.sp, &act.api, &uri, act.username.as_deref())
            .await
            .map_err(|e| format!("No se pudo cargar la playlist: {}", e))?;
        if page.tracks.is_empty() {
            return Err("La playlist está vacía.".to_string());
        }
        act.player.play_context(page.title, page.uri, page.tracks, 0);
        Ok(())
    }

    pub async fn play_album_by_id(&self, album_id: &str) -> Result<(), String> {
        let act = self.require_active().await?;
        let uri = normalize_uri("album", album_id);
        let page = catalog::load_album(&act.pf, &uri)
            .await
            .map_err(|e| format!("No se pudo cargar el álbum: {}", e))?;
        if page.tracks.is_empty() {
            return Err("El álbum no tiene pistas disponibles.".to_string());
        }
        act.player.play_context(page.title, page.uri, page.tracks, 0);
        Ok(())
    }

    pub async fn play_next(&self, track: TrackInfo) -> Result<(), String> {
        let act = self.require_active().await?;
        act.player.play_next(track_info_to_mystify(&track));
        Ok(())
    }

    pub async fn add_to_queue(&self, track: TrackInfo) -> Result<(), String> {
        let act = self.require_active().await?;
        act.player.add_to_queue(track_info_to_mystify(&track));
        Ok(())
    }

    pub async fn play_once(&self, track: TrackInfo) -> Result<(), String> {
        let act = self.require_active().await?;
        act.player
            .send(PlayerCommand::PlayOnce(track_info_to_mystify(&track)));
        Ok(())
    }

    pub async fn play_upcoming(&self, index: usize) -> Result<(), String> {
        let act = self.require_active().await?;
        act.player.play_upcoming(index);
        Ok(())
    }

    pub async fn move_upcoming(&self, from: usize, to: usize) -> Result<(), String> {
        let act = self.require_active().await?;
        act.player.move_upcoming(from, to);
        Ok(())
    }

    pub async fn remove_upcoming(&self, index: usize) -> Result<(), String> {
        let act = self.require_active().await?;
        let snap = act.player.snapshot();
        let Some(item) = snap.upcoming.get(index) else {
            return Ok(());
        };
        act.player.send(PlayerCommand::RemoveUpcoming(item.source));
        Ok(())
    }

    pub async fn clear_queue(&self) -> Result<(), String> {
        let act = self.require_active().await?;
        act.player.send(PlayerCommand::ClearUpcoming);
        Ok(())
    }

    pub async fn undo_queue(&self) -> Result<bool, String> {
        let act = self.require_active().await?;
        let can = act.player.snapshot().can_undo;
        if can {
            act.player.send(PlayerCommand::Undo);
        }
        Ok(can)
    }

    pub async fn media_control(
        &self,
        action: &str,
        value_u64: Option<u64>,
        value_bool: Option<bool>,
        value_str: Option<&str>,
    ) -> Result<(), String> {
        let act = self.require_active().await?;
        match action {
            "toggle" => act.player.toggle_pause(),
            "play" => act.player.send(PlayerCommand::SetPaused(false)),
            "pause" => act.player.send(PlayerCommand::SetPaused(true)),
            "next" => act.player.next(),
            "previous" => act.player.previous(),
            "seek" => {
                if let Some(ms) = value_u64 {
                    act.player.seek_ms(ms);
                }
            }
            "volume" => {
                if let Some(vol) = value_u64 {
                    act.player.set_volume((vol.min(100) as f32) / 100.0);
                }
            }
            "shuffle" => act.player.set_shuffle(value_bool.unwrap_or(false)),
            "repeat" => {
                let mode = match value_str.unwrap_or("off") {
                    "track" => RepeatMode::Track,
                    "context" => RepeatMode::Context,
                    _ => RepeatMode::Off,
                };
                act.player.set_repeat(mode);
            }
            "stop" => act.player.stop(),
            _ => {}
        }
        Ok(())
    }

    pub async fn stop_playback(&self) {
        if let Ok(act) = self.require_active().await {
            act.player.send(PlayerCommand::SetPaused(true));
        }
    }

    pub async fn get_now_playing(&self) -> Option<NowPlayingState> {
        let act = self.active.read().await.clone()?;
        let snap = act.player.snapshot();
        if snap.now_playing.is_none() {
            return None;
        }
        self.build_now_playing_from_snap(&snap).await
    }

    async fn build_now_playing_from_snap(
        &self,
        snap: &mystify_player::PlayerState,
    ) -> Option<NowPlayingState> {
        let track = snap.now_playing.as_ref()?;
        let info = mystify_track_to_info(track);
        let is_liked = self.liked_uris.read().await.contains(&track.uri);
        let accent = track
            .color
            .map(u32_to_rgb)
            .unwrap_or_else(RgbColor::default);
        let repeat_mode = match snap.repeat {
            RepeatMode::Off => "off",
            RepeatMode::Context => "context",
            RepeatMode::Track => "track",
        }
        .to_string();
        let (ab_a, ab_b) = match snap.ab_repeat {
            AbRepeat::Off => (None, None),
            AbRepeat::Start(a) => (Some(a), None),
            AbRepeat::Active { start_ms, end_ms } => (Some(start_ms), Some(end_ms)),
        };
        let sm = shuffle_mode_label(*self.shuffle_mode.read().await).to_string();
        let fmt_label = if !snap.format_label.is_empty() {
            Some(snap.format_label.clone())
        } else {
            None
        };
        let dev_label = match &fmt_label {
            Some(f) => format!("Mystify Native · {}", f),
            None => "Mystify Native Audio".to_string(),
        };

        Some(NowPlayingState {
            is_playing: snap.is_playing(),
            source: "spotify_api".to_string(),
            track: Some(info),
            progress_ms: snap.position_ms,
            duration_ms: snap.duration_ms.max(track.duration_ms),
            volume_percent: (snap.volume.clamp(0.0, 1.0) * 100.0).round() as u8,
            shuffle: snap.shuffle,
            repeat_mode,
            is_liked,
            device_name: Some(dev_label),
            accent_color: accent,
            smtc_app_name: None,
            format_label: fmt_label,
            sample_rate: snap.sample_rate,
            audio_loading: snap.audio_loading,
            can_undo: snap.can_undo,
            shuffle_mode: Some(sm),
            ab_repeat_a_ms: ab_a,
            ab_repeat_b_ms: ab_b,
            engine_error: snap.error.clone(),
        })
    }

    pub async fn get_queue(&self) -> Result<QueueState, String> {
        let act = self.require_active().await?;
        let snap = act.player.snapshot();
        let current = snap.now_playing.as_ref().map(mystify_track_to_info);
        let queue = snap
            .upcoming
            .iter()
            .take(80)
            .map(|u| mystify_track_to_info(&u.track))
            .collect();
        Ok(QueueState {
            currently_playing: current,
            queue,
            can_undo: snap.can_undo,
            context_label: snap.context_label.clone(),
            queued_count: snap.queued_count,
        })
    }

    // ==================== CATALOG, HOME, LIBRARY, SEARCH, RELEASES ====================

    pub async fn get_home(&self, facet: Option<&str>) -> Result<MystifyHomeData, String> {
        let act = self.require_active().await?;
        let data = catalog::load_home(&act.pf, facet.unwrap_or(""))
            .await
            .map_err(|e| format!("Error cargando Inicio: {}", e))?;
        Ok(MystifyHomeData {
            greeting: data.greeting,
            chips: data
                .chips
                .into_iter()
                .map(|c| MystifyHomeChip {
                    id: c.id,
                    label: c.label,
                })
                .collect(),
            sections: data
                .sections
                .into_iter()
                .map(|s| MystifyHomeSection {
                    uri: s.uri,
                    title: s.title,
                    subtitle: s.subtitle,
                    cards: s.cards.into_iter().map(card_to_dto).collect(),
                })
                .collect(),
        })
    }

    pub async fn get_library_items(&self) -> Result<Vec<MystifyLibraryItem>, String> {
        let act = self.require_active().await?;
        let lib = catalog::load_library_v3(&act.pf, act.username.as_deref())
            .await
            .map_err(|e| format!("Error cargando biblioteca: {}", e))?;
        Ok(lib
            .items
            .into_iter()
            .map(|it| MystifyLibraryItem {
                id: uri_id(&it.uri).to_string(),
                uri: it.uri,
                kind: match it.kind {
                    LibraryKind::LikedSongs => "liked_songs",
                    LibraryKind::Playlist => "playlist",
                    LibraryKind::Album => "album",
                    LibraryKind::Artist => "artist",
                    LibraryKind::Show | LibraryKind::YourEpisodes | LibraryKind::Episode => "show",
                    LibraryKind::Audiobook => "audiobook",
                    LibraryKind::Folder => "folder",
                    LibraryKind::Other => "other",
                }
                .to_string(),
                name: it.name,
                subtitle: it.subtitle,
                cover_url: it.art.pick(200),
                pinned: it.pinned,
                count: it.count,
            })
            .collect())
    }

    pub async fn get_playlists(&self) -> Result<Vec<PlaylistSummary>, String> {
        let act = self.require_active().await?;
        let lib = catalog::load_library_v3(&act.pf, act.username.as_deref())
            .await
            .map_err(|e| format!("Error cargando playlists: {}", e))?;
        let mut out = Vec::new();
        for it in lib.items {
            if it.kind == LibraryKind::Playlist {
                out.push(PlaylistSummary {
                    id: uri_id(&it.uri).to_string(),
                    uri: it.uri,
                    name: it.name,
                    description: String::new(),
                    cover_url: it.art.pick(300),
                    track_count: it.count.unwrap_or(0) as u32,
                    owner: it.subtitle,
                });
            }
        }
        Ok(out)
    }

    pub async fn get_playlist_tracks(&self, playlist_id: &str) -> Result<Vec<TrackInfo>, String> {
        let act = self.require_active().await?;
        let uri = normalize_uri("playlist", playlist_id);
        let page = catalog::load_playlist_for(&act.sp, &act.api, &uri, act.username.as_deref())
            .await
            .map_err(|e| format!("Error cargando playlist: {}", e))?;
        Ok(page.tracks.iter().map(mystify_track_to_info).collect())
    }

    pub async fn get_liked_tracks(&self) -> Result<Vec<TrackInfo>, String> {
        let act = self.require_active().await?;
        let page = catalog::load_liked_songs_for(&act.sp, &act.api, act.username.as_deref())
            .await
            .map_err(|e| format!("Error cargando favoritos: {}", e))?;
        {
            let mut set = self.liked_uris.write().await;
            set.clear();
            for t in &page.tracks {
                set.insert(t.uri.clone());
            }
        }
        Ok(page.tracks.iter().map(mystify_track_to_info).collect())
    }

    pub async fn get_recently_played(&self) -> Result<Vec<TrackInfo>, String> {
        let act = self.require_active().await?;
        let recents = catalog::load_recents(&act.pf, 0, 40)
            .await
            .map_err(|e| format!("Error cargando recientes: {}", e))?;
        let track_uris: Vec<String> = recents
            .items
            .iter()
            .filter(|i| i.kind == EntityKind::Track || i.uri.starts_with("spotify:track:"))
            .map(|i| i.uri.clone())
            .take(30)
            .collect();
        if !track_uris.is_empty() {
            let tracks = catalog::load_tracks(&act.api, &track_uris).await;
            if !tracks.is_empty() {
                return Ok(tracks.iter().map(mystify_track_to_info).collect());
            }
        }
        Ok(Vec::new())
    }

    pub async fn search(&self, query: &str) -> Result<SearchResults, String> {
        let act = self.require_active().await?;
        let data = catalog::load_search(&act.pf, query)
            .await
            .map_err(|e| format!("Error en búsqueda: {}", e))?;
        let tracks = data.tracks.iter().map(mystify_track_to_info).collect();
        let playlists = data
            .playlists
            .into_iter()
            .map(|c| PlaylistSummary {
                id: uri_id(&c.uri).to_string(),
                uri: c.uri,
                name: c.title,
                description: c.subtitle.clone(),
                cover_url: c.art.pick(300),
                track_count: 0,
                owner: c.subtitle,
            })
            .collect();
        Ok(SearchResults { tracks, playlists })
    }

    pub async fn get_album_page(&self, album_id: &str) -> Result<AlbumPage, String> {
        let act = self.require_active().await?;
        let uri = normalize_uri("album", album_id);
        let page = catalog::load_album(&act.pf, &uri)
            .await
            .map_err(|e| format!("Error cargando álbum: {}", e))?;
        let artist_id = page.artists.first().map(|a| uri_id(&a.uri).to_string());
        let tracks: Vec<TrackInfo> = page.tracks.iter().map(mystify_track_to_info).collect();
        Ok(AlbumPage {
            album: AlbumSummary {
                id: uri_id(&page.uri).to_string(),
                uri: page.uri,
                name: page.title,
                artist: page.artist_names,
                artist_id,
                cover_url: page.art.pick(640),
                release_date: (!page.release_date.is_empty())
                    .then_some(page.release_date)
                    .or_else(|| (!page.year.is_empty()).then_some(page.year)),
                album_type: if page.album_type.is_empty() {
                    "album".to_string()
                } else {
                    page.album_type.to_lowercase()
                },
                total_tracks: tracks.len() as u32,
                source: "spotify_api".to_string(),
            },
            label: (!page.label.is_empty()).then_some(page.label),
            copyrights: if page.copyright.is_empty() {
                Vec::new()
            } else {
                vec![page.copyright]
            },
            tracks,
        })
    }

    pub async fn get_artist_page(&self, artist_id: &str) -> Result<ArtistPage, String> {
        let act = self.require_active().await?;
        let uri = normalize_uri("artist", artist_id);
        let page = catalog::load_artist(&act.pf, &uri)
            .await
            .map_err(|e| format!("Error cargando artista: {}", e))?;
        let map_album_card = |c: Card, album_type: &str| AlbumSummary {
            id: uri_id(&c.uri).to_string(),
            uri: c.uri,
            name: c.title,
            artist: page.name.clone(),
            artist_id: Some(uri_id(&page.uri).to_string()),
            cover_url: c.art.pick(400),
            release_date: (!c.subtitle.is_empty()).then_some(c.subtitle),
            album_type: album_type.to_string(),
            total_tracks: 0,
            source: "spotify_api".to_string(),
        };
        Ok(ArtistPage {
            artist: ArtistSummary {
                id: uri_id(&page.uri).to_string(),
                uri: page.uri.clone(),
                name: page.name.clone(),
                image_url: page.art.pick(640).or_else(|| page.header_art.pick(640)),
                followers: Some(page.followers.max(page.monthly_listeners)),
                genres: Vec::new(),
                source: "spotify_api".to_string(),
            },
            top_tracks: page.top_tracks.iter().map(mystify_track_to_info).collect(),
            albums: page
                .albums
                .into_iter()
                .map(|c| map_album_card(c, "album"))
                .collect(),
            singles: page
                .singles
                .into_iter()
                .map(|c| map_album_card(c, "single"))
                .collect(),
            related_artists: Vec::new(),
        })
    }

    pub async fn get_new_releases(&self) -> Result<Vec<AlbumSummary>, String> {
        let act = self.require_active().await?;
        let cards = releases::load_new_releases(&act.pf, act.username.as_deref(), "2025-01-01T00:00:00Z")
            .await
            .map_err(|e| format!("Error cargando Novedades: {}", e))?;
        Ok(cards
            .into_iter()
            .map(|c| {
                let parts: Vec<&str> = c.subtitle.split(" · ").collect();
                let artist = parts.first().copied().unwrap_or(&c.subtitle).to_string();
                let album_type = if c.subtitle.to_lowercase().contains("single") {
                    "single"
                } else if c.subtitle.to_lowercase().contains("ep") {
                    "ep"
                } else {
                    "album"
                }
                .to_string();
                let release_date = parts.last().filter(|s| s.len() == 10).map(|s| s.to_string());
                AlbumSummary {
                    id: uri_id(&c.uri).to_string(),
                    uri: c.uri,
                    name: c.title,
                    artist,
                    artist_id: None,
                    cover_url: c.art.pick(400),
                    release_date,
                    album_type,
                    total_tracks: 0,
                    source: "spotify_api".to_string(),
                }
            })
            .collect())
    }

    pub async fn set_liked(&self, track_id_or_uri: &str, liked: bool) -> Result<(), String> {
        let act = self.require_active().await?;
        let uri = normalize_uri("track", track_id_or_uri);
        if liked {
            actions::like_tracks(&act.api, std::slice::from_ref(&uri))
                .await
                .map_err(|e| format!("No se pudo guardar en Favoritos: {}", e))?;
            self.liked_uris.write().await.insert(uri);
        } else {
            actions::unlike_tracks(&act.api, std::slice::from_ref(&uri))
                .await
                .map_err(|e| format!("No se pudo quitar de Favoritos: {}", e))?;
            self.liked_uris.write().await.remove(&uri);
        }
        Ok(())
    }

    pub async fn get_autoplay_radio(&self, seed_track_id_or_uri: &str) -> Result<Vec<TrackInfo>, String> {
        let act = self.require_active().await?;
        let uri = normalize_uri("track", seed_track_id_or_uri);
        let ctx = act
            .sp
            .autoplay_context(&uri, &uri)
            .await
            .map_err(|e| format!("Error generando radio: {}", e))?;
        let tracks = catalog::load_tracks(&act.api, &ctx.tracks).await;
        Ok(tracks.iter().map(mystify_track_to_info).collect())
    }

    // ==================== MULTI-SOURCE SYNCED LYRICS ====================

    /// Fetches word-synced lyrics concurrently from Spotify, LyricsPlus, BiniLyrics & LRCLIB,
    /// with offline CJK romanization via `mystify_core::readings`.
    pub async fn get_lyrics(
        &self,
        track_uri: Option<&str>,
        artist: &str,
        title: &str,
        album: Option<&str>,
        duration_ms: Option<u64>,
    ) -> Option<LyricsResponse> {
        let act = self.active.read().await.clone()?;
        let uri = track_uri.filter(|u| u.starts_with("spotify:track:"))?;
        let hint = Track {
            uri: uri.to_string(),
            title: title.to_string(),
            artist_names: artist.to_string(),
            album: album.map(|a| AlbumRef {
                uri: String::new(),
                name: a.to_string(),
            }),
            duration_ms: duration_ms.unwrap_or(0),
            playable: true,
            ..Default::default()
        };
        let lyr = mystify_lyrics::load_lyrics_with_track(&act.api, uri, Some(&hint))
            .await
            .ok()?;
        if lyr.lines.is_empty() {
            return None;
        }
        let synced = lyr.sync_type != "UNSYNCED";
        let word_synced = lyr.lines.iter().any(|l| !l.syllables.is_empty());

        // Offline Japanese/Korean/Chinese romanization
        let raw_texts: Vec<String> = lyr.lines.iter().map(|l| l.words.clone()).collect();
        let line_readings = tokio::task::spawn_blocking(move || readings::read(&raw_texts))
            .await
            .unwrap_or_default();

        let mut out_lines = Vec::with_capacity(lyr.lines.len());
        for (idx, line) in lyr.lines.iter().enumerate() {
            let mut words = Vec::new();
            if !line.syllables.is_empty() {
                for (si, syl) in line.syllables.iter().enumerate() {
                    let start_byte = syl.start.min(line.words.len());
                    let end_byte = line
                        .syllables
                        .get(si + 1)
                        .map(|n| n.start.min(line.words.len()))
                        .unwrap_or(line.words.len());
                    if end_byte >= start_byte && line.words.is_char_boundary(start_byte) && line.words.is_char_boundary(end_byte) {
                        let slice = &line.words[start_byte..end_byte];
                        let next_ms = line
                            .syllables
                            .get(si + 1)
                            .map(|n| n.start_ms)
                            .or(line.end_ms)
                            .unwrap_or(syl.start_ms + 380);
                        words.push(LyricWord {
                            start_ms: syl.start_ms,
                            end_ms: syl.end_ms.unwrap_or(next_ms).max(syl.start_ms + 40),
                            text: slice.to_string(),
                        });
                    }
                }
            }
            let romanized = line_readings
                .get(idx)
                .map(|r| r.roman.trim().to_string())
                .filter(|s| !s.is_empty() && s != &line.words);

            out_lines.push(LyricLine {
                time_ms: line.start_ms,
                text: line.words.clone(),
                end_ms: line.end_ms,
                words,
                romanized,
                background_text: line.background_words.clone(),
                is_background: line.is_background,
            });
        }

        let plain = if !synced {
            Some(
                out_lines
                    .iter()
                    .map(|l| l.text.as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
            )
        } else {
            None
        };

        Some(LyricsResponse {
            track_name: title.to_string(),
            artist_name: artist.to_string(),
            synced,
            word_synced,
            instrumental: false,
            lines: out_lines,
            plain_lyrics: plain,
            source: lyr
                .provider_display_name
                .or(lyr.provider)
                .unwrap_or_else(|| "Mystify Lyrics".to_string()),
        })
    }
}

// ==================== HELPERS ====================

fn apply_quality_setting(q: &str) {
    let quality = match q.to_ascii_lowercase().as_str() {
        "lossless" | "flac" => AudioQuality::Lossless,
        "very_high" | "320" => AudioQuality::VeryHigh,
        "high" | "160" => AudioQuality::High,
        "normal" | "96" => AudioQuality::Normal,
        "low" | "24" => AudioQuality::Low,
        _ => AudioQuality::Auto,
    };
    spclient::set_audio_quality(quality);
}

fn normalization_lufs(mode: &str) -> Option<f32> {
    match mode.to_ascii_lowercase().as_str() {
        "loud" => Some(-11.0),
        "normal" => Some(-14.0),
        "quiet" => Some(-19.0),
        "off" | "none" => None,
        _ => Some(-14.0),
    }
}

fn parse_shuffle_mode(mode: &str) -> ShuffleMode {
    match mode.to_ascii_lowercase().as_str() {
        "balanced" => ShuffleMode::Balanced,
        "fresh" => ShuffleMode::Fresh,
        "smart" => ShuffleMode::Smart,
        _ => ShuffleMode::Random,
    }
}

fn shuffle_mode_label(mode: ShuffleMode) -> &'static str {
    match mode {
        ShuffleMode::Random => "random",
        ShuffleMode::Balanced => "balanced",
        ShuffleMode::Fresh => "fresh",
        ShuffleMode::Smart => "smart",
    }
}

fn parse_eq_effect(name: &str) -> EqEffect {
    match name.to_ascii_lowercase().replace([' ', '-', '_'], "").as_str() {
        "underwater" => EqEffect::Underwater,
        "underwaterwave" => EqEffect::UnderwaterWave,
        "lofi" => EqEffect::LoFi,
        "telephone" => EqEffect::Telephone,
        "echo" => EqEffect::Echo,
        "chorus" => EqEffect::Chorus,
        "reverb" => EqEffect::Reverb,
        _ => EqEffect::None,
    }
}

fn u32_to_rgb(c: u32) -> RgbColor {
    RgbColor {
        r: ((c >> 16) & 0xff) as u8,
        g: ((c >> 8) & 0xff) as u8,
        b: (c & 0xff) as u8,
    }
}

fn uri_id(uri: &str) -> &str {
    uri.rsplit(':').next().unwrap_or(uri)
}

fn normalize_uri(kind: &str, id_or_uri: &str) -> String {
    let trimmed = id_or_uri.trim();
    if trimmed.starts_with("spotify:") {
        trimmed.to_string()
    } else {
        format!("spotify:{}:{}", kind, trimmed)
    }
}

fn mystify_track_to_info(t: &Track) -> TrackInfo {
    let id = uri_id(&t.uri).to_string();
    let artist = if !t.artist_names.is_empty() {
        t.artist_names.clone()
    } else {
        t.artists
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    };
    let artist_id = t.artists.first().map(|a| uri_id(&a.uri).to_string());
    let (album, album_id) = match &t.album {
        Some(a) => (a.name.clone(), Some(uri_id(&a.uri).to_string())),
        None => (String::new(), None),
    };
    TrackInfo {
        id,
        uri: t.uri.clone(),
        title: t.title.clone(),
        artist,
        album,
        duration_ms: t.duration_ms,
        cover_url: t.art.pick(640),
        source: "spotify_api".to_string(),
        local_path: None,
        explicit: t.explicit,
        artist_id,
        album_id,
    }
}

fn track_info_to_mystify(t: &TrackInfo) -> Track {
    let uri = if t.uri.starts_with("spotify:") {
        t.uri.clone()
    } else {
        format!("spotify:track:{}", t.id)
    };
    let art = match &t.cover_url {
        Some(url) if !url.is_empty() => ImageSet {
            sources: vec![ImageSource {
                url: url.clone(),
                width: Some(640),
                height: Some(640),
            }],
        },
        _ => ImageSet::default(),
    };
    let artists = vec![ArtistRef {
        uri: t
            .artist_id
            .as_deref()
            .map(|id| normalize_uri("artist", id))
            .unwrap_or_default(),
        name: t.artist.clone(),
    }];
    let album = if !t.album.is_empty() {
        Some(AlbumRef {
            uri: t
                .album_id
                .as_deref()
                .map(|id| normalize_uri("album", id))
                .unwrap_or_default(),
            name: t.album.clone(),
        })
    } else {
        None
    };
    Track {
        uri,
        title: t.title.clone(),
        artists,
        artist_names: t.artist.clone(),
        album,
        duration_ms: t.duration_ms,
        art,
        color: None,
        playable: true,
        explicit: t.explicit,
        track_number: 0,
        disc_number: 0,
        playcount: None,
        added_at: String::new(),
        added_by: None,
        narration: None,
    }
}

fn card_to_dto(c: Card) -> MystifyCard {
    let kind = match c.kind {
        EntityKind::Album => "album",
        EntityKind::Playlist => "playlist",
        EntityKind::Artist => "artist",
        EntityKind::Track => "track",
        EntityKind::Other => "other",
    }
    .to_string();
    MystifyCard {
        id: uri_id(&c.uri).to_string(),
        uri: c.uri,
        kind,
        title: c.title,
        subtitle: c.subtitle,
        cover_url: c.art.pick(400),
        round: c.round,
        track: c.track.as_ref().map(mystify_track_to_info),
    }
}
