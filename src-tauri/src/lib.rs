mod aeri_features;
mod autostart;
mod config;
mod discord_rpc;
mod eq_profiles;
mod lan_jam;
mod live_capture;
mod local_music;
mod lyrics;
mod media_server;
mod models;
mod mystify_bridge;
pub mod perf;
mod playlist_io;
mod plugins;
mod providers;
mod scrobble;
mod smtc;
mod spotify_api;
mod updater;
mod wallpaper_engine;
mod youtube_music;
mod ytm_playlists;

use discord_rpc::DiscordRpcManager;
use lan_jam::{LanJamManager, RemoteJoinResponse};
use media_server::MediaServerState;
use models::{
    AlbumPage, AlbumSummary, AppSettings, ArtistPage, AudioOutputDevice, BootstrapInfo,
    ConnectDevice, DeviceLoginPollResult, DeviceLoginStart, EqProfile, HistoryEntry,
    JamPermissions, JamStateSnapshot, LyricsResponse, M3uEntry, MystifyEngineStatus,
    MystifyHomeData, MystifyLibraryItem, NowPlayingState, PlaylistSummary, PluginManifest,
    QueueState, RadioStation, RecentPlaylistEntry, ResolvedMusicLink, ScrobbleStatus,
    SearchResults, SoloistStatus, SponsorBlockSegment, TrackInfo, UnifiedLoginResult,
    UpdateStatusInfo, WallpaperEngineStatus, WallpaperItem, YtmComment, YtmDownloadEntry,
    YtmHomeSection, YtmMoodGroup, YtmPlaylist, YtmSearchResults,
};
use mystify_bridge::MystifyEngine;
use scrobble::ScrobbleManager;
use spotify_api::{SpotifyClient, OAUTH_REDIRECT_URI};
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, State, WindowEvent,
};

pub struct AppState {
    pub settings: RwLock<AppSettings>,
    pub media_port: RwLock<u16>,
    pub media_state: MediaServerState,
    pub spotify: Arc<SpotifyClient>,
    pub mystify: Arc<MystifyEngine>,
    pub discord_rpc: Arc<DiscordRpcManager>,
    pub scrobble: Arc<ScrobbleManager>,
    pub lan_jam: Arc<LanJamManager>,
    pub plugin_runtime: Arc<plugins::PluginRuntime>,
}

fn mystify_to_legacy_status(st: &MystifyEngineStatus) -> SoloistStatus {
    SoloistStatus {
        installed: true,
        running: st.connected,
        paired: st.connected,
        is_active: st.connected,
        device_name: "Mystify Native Audio".to_string(),
        exe_path: None,
        ws_port: None,
        stream_quality: st.format_label.clone().or_else(|| Some(st.audio_quality.clone())),
        last_error: None,
    }
}

#[tauri::command]
async fn get_bootstrap_info(state: State<'_, AppState>) -> Result<BootstrapInfo, String> {
    let settings = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .clone();
    let media_server_port = *state.media_port.read().map_err(|e| e.to_string())?;

    // Try auto-connecting Mystify native engine (stored DPAPI device session or Spotify Desktop DPoP)
    if !state.mystify.is_connected().await {
        let _ = state.mystify.try_auto_connect(&settings).await;
    }
    let m_status = state.mystify.status().await;

    if !m_status.connected && state.spotify.status().await.0 {
        let _ = state.spotify.refresh_access_token(false).await;
    }
    let (legacy_connected, legacy_user, legacy_product, _) = state.spotify.status().await;
    let spotify_connected = m_status.connected || legacy_connected;
    let spotify_user = m_status.user_name.clone().or(legacy_user);
    let spotify_product = m_status.product.clone().or(legacy_product);
    let soloist_status = mystify_to_legacy_status(&m_status);
    let builtin_ready = m_status.connected;
    let needs_streaming_reauth = !m_status.connected;
    let oauth_redirect_uri = if settings.spotify_redirect_uri.trim().is_empty() {
        OAUTH_REDIRECT_URI.to_string()
    } else {
        settings.spotify_redirect_uri.clone()
    };

    Ok(BootstrapInfo {
        current_version: updater::CURRENT_VERSION.to_string(),
        media_server_port,
        media_server_token: state.media_state.auth_token.as_ref().clone(),
        settings,
        spotify_connected,
        spotify_user,
        spotify_product,
        oauth_redirect_uri,
        needs_streaming_reauth,
        builtin_ready,
        soloist_status,
    })
}

// ==================== MYSTIFY NATIVE ENGINE COMMANDS ====================

#[tauri::command]
async fn mystify_status(state: State<'_, AppState>) -> Result<MystifyEngineStatus, String> {
    Ok(state.mystify.status().await)
}

#[tauri::command]
async fn mystify_try_auto_login(state: State<'_, AppState>) -> Result<MystifyEngineStatus, String> {
    let settings = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .clone();
    state.mystify.try_auto_connect(&settings).await
}

#[tauri::command]
async fn mystify_start_device_login(state: State<'_, AppState>) -> Result<DeviceLoginStart, String> {
    state.mystify.start_device_login().await
}

#[tauri::command]
async fn mystify_poll_device_login(
    state: State<'_, AppState>,
    device_code: String,
) -> Result<DeviceLoginPollResult, String> {
    let settings = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .clone();
    state.mystify.poll_device_login(&device_code, &settings).await
}

#[tauri::command]
async fn mystify_logout(state: State<'_, AppState>) -> Result<(), String> {
    state.mystify.logout().await?;
    let _ = state.spotify.logout().await;
    Ok(())
}

#[tauri::command]
async fn mystify_get_home(
    state: State<'_, AppState>,
    facet: Option<String>,
) -> Result<MystifyHomeData, String> {
    state.mystify.get_home(facet.as_deref()).await
}

#[tauri::command]
async fn mystify_get_library(state: State<'_, AppState>) -> Result<Vec<MystifyLibraryItem>, String> {
    state.mystify.get_library_items().await
}

#[tauri::command]
async fn mystify_play_next(state: State<'_, AppState>, track: TrackInfo) -> Result<(), String> {
    state.mystify.play_next(track).await
}

#[tauri::command]
async fn mystify_play_once(state: State<'_, AppState>, track: TrackInfo) -> Result<(), String> {
    state.mystify.play_once(track).await
}

#[tauri::command]
async fn mystify_play_upcoming(state: State<'_, AppState>, index: usize) -> Result<(), String> {
    state.mystify.play_upcoming(index).await
}

#[tauri::command]
async fn mystify_move_upcoming(
    state: State<'_, AppState>,
    from: usize,
    to: usize,
) -> Result<(), String> {
    state.mystify.move_upcoming(from, to).await
}

#[tauri::command]
async fn mystify_remove_upcoming(state: State<'_, AppState>, index: usize) -> Result<(), String> {
    state.mystify.remove_upcoming(index).await
}

#[tauri::command]
async fn mystify_clear_queue(state: State<'_, AppState>) -> Result<(), String> {
    state.mystify.clear_queue().await
}

#[tauri::command]
async fn mystify_undo_queue(state: State<'_, AppState>) -> Result<bool, String> {
    state.mystify.undo_queue().await
}

#[tauri::command]
async fn mystify_set_audio_quality(
    state: State<'_, AppState>,
    quality: String,
) -> Result<(), String> {
    if let Ok(mut guard) = state.settings.write() {
        guard.audio_quality = quality.clone();
        let _ = config::save_settings(&guard);
    }
    state.mystify.set_audio_quality(&quality).await;
    Ok(())
}

#[tauri::command]
async fn mystify_set_normalization(
    state: State<'_, AppState>,
    mode: String,
) -> Result<(), String> {
    if let Ok(mut guard) = state.settings.write() {
        guard.normalization_mode = mode.clone();
        guard.normalize_volume = mode != "off";
        let _ = config::save_settings(&guard);
    }
    state.mystify.set_normalization(&mode).await;
    Ok(())
}

#[tauri::command]
async fn mystify_set_shuffle_mode(
    state: State<'_, AppState>,
    mode: String,
) -> Result<(), String> {
    if let Ok(mut guard) = state.settings.write() {
        guard.shuffle_mode = mode.clone();
        let _ = config::save_settings(&guard);
    }
    state.mystify.set_shuffle_mode(&mode).await;
    Ok(())
}

#[tauri::command]
async fn mystify_set_keep_queue(state: State<'_, AppState>, keep: bool) -> Result<(), String> {
    if let Ok(mut guard) = state.settings.write() {
        guard.keep_queue_on_switch = keep;
        let _ = config::save_settings(&guard);
    }
    state.mystify.set_keep_queue(keep).await;
    Ok(())
}

#[tauri::command]
async fn mystify_configure_eq(
    state: State<'_, AppState>,
    enabled: bool,
    gains_12: Vec<f32>,
    auto_preamp: bool,
    preamp_db: f32,
    effect: String,
    pitch_semitones: f32,
    pitch_current_only: bool,
) -> Result<f32, String> {
    if let Ok(mut guard) = state.settings.write() {
        guard.eq_enabled = enabled;
        guard.eq_bands_12 = gains_12.clone();
        guard.eq_auto_preamp = auto_preamp;
        guard.eq_preamp_db = preamp_db;
        guard.eq_effect = effect.clone();
        guard.pitch_semitones = pitch_semitones;
        guard.pitch_current_only = pitch_current_only;
        let _ = config::save_settings(&guard);
    }
    state
        .mystify
        .configure_eq(
            enabled,
            gains_12,
            auto_preamp,
            preamp_db,
            &effect,
            pitch_semitones,
            pitch_current_only,
        )
        .await
}

#[tauri::command]
async fn mystify_set_pitch(
    state: State<'_, AppState>,
    semitones: f32,
    current_only: bool,
) -> Result<(), String> {
    let settings = {
        let mut guard = state.settings.write().map_err(|e| e.to_string())?;
        guard.pitch_semitones = semitones;
        guard.pitch_current_only = current_only;
        let _ = config::save_settings(&guard);
        guard.clone()
    };
    state.mystify.set_pitch(semitones, current_only, &settings).await
}

#[tauri::command]
async fn mystify_read_spectrum(
    state: State<'_, AppState>,
    bars: Option<usize>,
) -> Result<Vec<f32>, String> {
    Ok(state.mystify.read_spectrum(bars.unwrap_or(28)).await)
}

#[tauri::command]
fn mystify_list_audio_outputs() -> Vec<AudioOutputDevice> {
    MystifyEngine::list_audio_outputs()
}

#[tauri::command]
async fn mystify_set_audio_output(
    state: State<'_, AppState>,
    device_id: Option<String>,
) -> Result<(), String> {
    if let Ok(mut guard) = state.settings.write() {
        guard.audio_output_device = device_id.clone();
        let _ = config::save_settings(&guard);
    }
    state.mystify.set_audio_output(device_id).await;
    Ok(())
}

#[tauri::command]
async fn mystify_set_ab_repeat(state: State<'_, AppState>, action: String) -> Result<(), String> {
    state.mystify.set_ab_repeat(&action).await
}

#[tauri::command]
async fn mystify_stop_playback(state: State<'_, AppState>) -> Result<(), String> {
    state.mystify.stop_playback().await;
    Ok(())
}

// Legacy Soloist stubs kept for API compatibility — Rustify now uses Mystify Native Engine (zero Soloist!)
#[tauri::command]
async fn soloist_status(state: State<'_, AppState>) -> Result<SoloistStatus, String> {
    Ok(mystify_to_legacy_status(&state.mystify.status().await))
}

#[tauri::command]
async fn soloist_start(
    state: State<'_, AppState>,
    _api_key: String,
    _exe_path: Option<String>,
) -> Result<SoloistStatus, String> {
    let settings = state.settings.read().map_err(|e| e.to_string())?.clone();
    let _ = state.mystify.try_auto_connect(&settings).await;
    Ok(mystify_to_legacy_status(&state.mystify.status().await))
}

#[tauri::command]
async fn soloist_stop(state: State<'_, AppState>) -> Result<SoloistStatus, String> {
    state.mystify.logout().await?;
    let _ = state.spotify.logout().await;
    Ok(mystify_to_legacy_status(&state.mystify.status().await))
}

#[tauri::command]
async fn soloist_activate(state: State<'_, AppState>) -> Result<SoloistStatus, String> {
    let settings = state.settings.read().map_err(|e| e.to_string())?.clone();
    let _ = state.mystify.try_auto_connect(&settings).await;
    Ok(mystify_to_legacy_status(&state.mystify.status().await))
}

#[tauri::command]
async fn save_app_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<(), String> {
    config::save_settings(&settings)?;
    if let Ok(mut guard) = state.settings.write() {
        *guard = settings.clone();
    }
    state.media_state.sync_allowed_paths(&settings, &[]);
    state.mystify.apply_settings(&settings).await;
    let is_playing_now = state.mystify.is_playing().await;
    aeri_features::set_keep_awake(is_playing_now, settings.keep_screen_awake);
    if !settings.discord_rpc_enabled {
        state
            .discord_rpc
            .sync_presence(&settings, None, false, 0, 0)
            .await;
    }
    Ok(())
}

#[tauri::command]
async fn scan_wallpaper_engine(
    state: State<'_, AppState>,
) -> Result<(WallpaperEngineStatus, Vec<WallpaperItem>), String> {
    let (status, items) = tokio::task::spawn_blocking(wallpaper_engine::scan_all_wallpapers)
        .await
        .map_err(|e| e.to_string())?;

    if let Ok(settings) = state.settings.read() {
        state.media_state.sync_allowed_paths(&settings, &items);
    }

    Ok((status, items))
}

#[tauri::command]
async fn minimize_main_window(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
        tokio::time::sleep(std::time::Duration::from_millis(90)).await;
    }
    let _ = window.minimize();
    #[cfg(windows)]
    {
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                let _ = windows::Win32::UI::WindowsAndMessaging::ShowWindow(
                    windows::Win32::Foundation::HWND(hwnd.0),
                    windows::Win32::UI::WindowsAndMessaging::SW_MINIMIZE,
                );
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn set_ui_visibility(state: State<'_, AppState>, visible: bool) -> Result<(), String> {
    perf::set_window_visible(visible);
    if !visible {
        live_capture::release_capture_buffers();
        perf::set_eco_qos(true);
        let audio_active = state.mystify.is_playing().await;
        let _ = tokio::task::spawn_blocking(move || {
            perf::trim_working_set(true, audio_active);
        })
        .await;
    } else {
        perf::set_eco_qos(false);
    }
    Ok(())
}

#[tauri::command]
fn apply_wallpaper_to_desktop(
    file_path: String,
    monitor_index: Option<usize>,
) -> Result<(), String> {
    wallpaper_engine::apply_wallpaper_to_desktop(&file_path, monitor_index)
}

fn spawn_sonora_integrations(state: &AppState, snap: NowPlayingState) {
    let settings = match state.settings.read() {
        Ok(guard) => guard.clone(),
        Err(_) => return,
    };
    let discord = state.discord_rpc.clone();
    let scrobble = state.scrobble.clone();
    let plugin_rt = state.plugin_runtime.clone();
    tokio::spawn(async move {
        discord
            .sync_presence(
                &settings,
                snap.track.as_ref(),
                snap.is_playing,
                snap.progress_ms,
                snap.duration_ms,
            )
            .await;
        scrobble
            .on_playback_update(
                &settings,
                snap.track.as_ref(),
                snap.is_playing,
                snap.progress_ms,
                snap.duration_ms,
            )
            .await;
        plugin_rt
            .on_playback_update(
                &settings,
                snap.track.as_ref(),
                snap.is_playing,
                snap.progress_ms,
                snap.duration_ms,
            )
            .await;
    });
}

#[tauri::command]
async fn get_now_playing(state: State<'_, AppState>) -> Result<NowPlayingState, String> {
    // 1. Mystify Native Rust Audio Engine (PlayPlay + CDN + cpal/WASAPI, zero Soloist!)
    if let Some(mystify_state) = state.mystify.get_now_playing().await {
        spawn_sonora_integrations(&state, mystify_state.clone());
        return Ok(mystify_state);
    }

    let (connected, _, _, _) = state.spotify.status().await;

    // 2. Fallback to legacy Spotify Web API Connect state if configured
    if connected {
        if let Ok(Some(api_state)) = state.spotify.get_playback_state().await {
            if api_state.track.is_some() {
                spawn_sonora_integrations(&state, api_state.clone());
                return Ok(api_state);
            }
        }
        return Ok(NowPlayingState::default());
    }

    // 3. Guest mode: Windows SMTC bridge
    if !state.mystify.is_connected().await {
        let smtc_state = tokio::task::spawn_blocking(smtc::read_smtc_state)
            .await
            .ok()
            .flatten();

        if let Some(st) = smtc_state {
            spawn_sonora_integrations(&state, st.clone());
            return Ok(st);
        }
    }

    Ok(NowPlayingState::default())
}

#[tauri::command]
async fn media_control(
    state: State<'_, AppState>,
    action: String,
    value_u64: Option<u64>,
    value_bool: Option<bool>,
    value_str: Option<String>,
) -> Result<(), String> {
    // 1. Route directly to Mystify Native Engine when active
    if state.mystify.has_active_track().await {
        state
            .mystify
            .media_control(&action, value_u64, value_bool, value_str.as_deref())
            .await?;
        return Ok(());
    }

    if state.mystify.is_connected().await {
        if matches!(action.as_str(), "toggle" | "play") {
            let mut list = state.mystify.get_recently_played().await.unwrap_or_default();
            if list.is_empty() {
                list = state.mystify.get_liked_tracks().await.unwrap_or_default();
            }
            if let Some((first, rest)) = list.split_first() {
                state
                    .mystify
                    .play_track(
                        first.clone(),
                        Some(rest.to_vec()),
                        None,
                        Some("Tus canciones".to_string()),
                    )
                    .await?;
                return Ok(());
            }
            return Err("Elige una canción en Inicio, Buscar o Tu Biblioteca para reproducir.".to_string());
        }
        if matches!(action.as_str(), "volume" | "shuffle" | "repeat") {
            state
                .mystify
                .media_control(&action, value_u64, value_bool, value_str.as_deref())
                .await?;
            return Ok(());
        }
    }

    let (connected, _, _, _) = state.spotify.status().await;

    if connected {
        if state
            .spotify
            .player_command(&action, value_u64, value_bool, value_str.clone())
            .await
            .is_ok()
        {
            return Ok(());
        }
        return Err("No hay reproducción activa. Elige una canción en Buscar o Tu Biblioteca.".to_string());
    }

    // Fallback to Windows SMTC control
    let act = action.clone();
    tokio::task::spawn_blocking(move || smtc::smtc_control(&act, value_u64))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn spotify_login(
    state: State<'_, AppState>,
    client_id: String,
    client_secret: Option<String>,
    redirect_uri: Option<String>,
) -> Result<(String, Option<String>), String> {
    {
        if let Ok(mut guard) = state.settings.write() {
            guard.spotify_client_id = client_id.trim().to_string();
            if let Some(ref sec) = client_secret {
                guard.spotify_client_secret = sec.trim().to_string();
            }
            if let Some(ref redir) = redirect_uri {
                if !redir.trim().is_empty() {
                    guard.spotify_redirect_uri = redir.trim().to_string();
                }
            }
            let _ = config::save_settings(&guard);
        }
    }
    let tokens = state
        .spotify
        .start_oauth_pkce(client_id, client_secret, redirect_uri)
        .await?;

    Ok((
        tokens
            .user_display_name
            .unwrap_or_else(|| "Usuario de Spotify".to_string()),
        tokens.user_product,
    ))
}

#[tauri::command]
async fn spotify_connect_builtin(state: State<'_, AppState>) -> Result<bool, String> {
    let settings = state.settings.read().map_err(|e| e.to_string())?.clone();
    state.mystify.try_auto_connect(&settings).await?;
    Ok(true)
}

#[tauri::command]
async fn spotify_disconnect_builtin(state: State<'_, AppState>) -> Result<(), String> {
    state.mystify.logout().await
}

#[tauri::command]
async fn unified_spotify_login(
    state: State<'_, AppState>,
    _soloist_api_key: String,
    _soloist_exe_path: Option<String>,
    _client_id: String,
    _client_secret: Option<String>,
    redirect_uri: Option<String>,
) -> Result<UnifiedLoginResult, String> {
    let settings = state.settings.read().map_err(|e| e.to_string())?.clone();
    let status = state.mystify.try_auto_connect(&settings).await?;
    Ok(UnifiedLoginResult {
        soloist_status: mystify_to_legacy_status(&status),
        spotify_connected: status.connected,
        spotify_user: status.user_name,
        spotify_product: status.product,
        oauth_redirect_uri: redirect_uri.unwrap_or_else(|| OAUTH_REDIRECT_URI.to_string()),
    })
}

#[tauri::command]
async fn spotify_refresh_session(
    state: State<'_, AppState>,
) -> Result<(bool, Option<String>, Option<String>), String> {
    if state.mystify.is_connected().await {
        let st = state.mystify.status().await;
        return Ok((st.connected, st.user_name, st.product));
    }
    let tokens = state.spotify.refresh_access_token(true).await?;
    Ok((
        true,
        tokens.user_display_name,
        tokens.user_product,
    ))
}

#[tauri::command]
async fn spotify_login_with_refresh_token(
    state: State<'_, AppState>,
    client_id: String,
    refresh_token: String,
    client_secret: Option<String>,
) -> Result<(bool, Option<String>, Option<String>), String> {
    let clean_cid = client_id.trim().to_string();
    let clean_sec = client_secret.as_deref().unwrap_or_default().trim().to_string();
    let tokens = state
        .spotify
        .login_with_refresh_token(clean_cid.clone(), refresh_token, client_secret)
        .await?;

    if let Ok(mut guard) = state.settings.write() {
        guard.spotify_client_id = clean_cid;
        if !clean_sec.is_empty() {
            guard.spotify_client_secret = clean_sec;
        }
        let _ = config::save_settings(&guard);
    }

    Ok((
        true,
        tokens.user_display_name,
        tokens.user_product,
    ))
}

#[tauri::command]
async fn get_changelog_and_updates(online: Option<bool>) -> Result<UpdateStatusInfo, String> {
    if online.unwrap_or(false) {
        updater::check_updates(false).await
    } else {
        Ok(updater::bundled_status_info())
    }
}

#[tauri::command]
async fn install_app_update(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    updater::install_latest_update(app, state.mystify.clone()).await
}

#[tauri::command]
async fn spotify_logout(state: State<'_, AppState>) -> Result<(), String> {
    state.mystify.logout().await?;
    let _ = state.spotify.logout().await;
    Ok(())
}

#[tauri::command]
async fn spotify_search(
    state: State<'_, AppState>,
    query: String,
) -> Result<SearchResults, String> {
    if state.mystify.is_connected().await {
        return state.mystify.search(&query).await;
    }
    state.spotify.search(&query).await
}

#[tauri::command]
async fn spotify_get_playlists(state: State<'_, AppState>) -> Result<Vec<PlaylistSummary>, String> {
    if state.mystify.is_connected().await {
        return state.mystify.get_playlists().await;
    }
    state.spotify.get_playlists().await
}

#[tauri::command]
async fn spotify_get_playlist_tracks(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<Vec<TrackInfo>, String> {
    if state.mystify.is_connected().await {
        return state.mystify.get_playlist_tracks(&playlist_id).await;
    }
    state.spotify.get_playlist_tracks(&playlist_id).await
}

#[tauri::command]
async fn spotify_get_liked_tracks(state: State<'_, AppState>) -> Result<Vec<TrackInfo>, String> {
    if state.mystify.is_connected().await {
        return state.mystify.get_liked_tracks().await;
    }
    state.spotify.get_liked_tracks().await
}

#[tauri::command]
async fn spotify_get_recently_played(state: State<'_, AppState>) -> Result<Vec<TrackInfo>, String> {
    if state.mystify.is_connected().await {
        return state.mystify.get_recently_played().await;
    }
    state.spotify.get_recently_played().await
}

#[tauri::command]
async fn spotify_get_top_tracks(state: State<'_, AppState>) -> Result<Vec<TrackInfo>, String> {
    if state.mystify.is_connected().await {
        if let Ok(recents) = state.mystify.get_recently_played().await {
            if !recents.is_empty() {
                return Ok(recents);
            }
        }
        if let Ok(liked) = state.mystify.get_liked_tracks().await {
            return Ok(liked.into_iter().take(20).collect());
        }
    }
    state.spotify.get_top_tracks().await
}

#[tauri::command]
async fn spotify_get_queue(state: State<'_, AppState>) -> Result<QueueState, String> {
    if state.mystify.is_connected().await {
        return state.mystify.get_queue().await;
    }
    state.spotify.get_queue().await
}

#[tauri::command]
async fn spotify_add_to_queue(
    state: State<'_, AppState>,
    track: TrackInfo,
) -> Result<(), String> {
    if state.mystify.is_connected().await {
        return state.mystify.add_to_queue(track).await;
    }
    state.spotify.add_to_queue(&track.uri).await
}

#[tauri::command]
async fn spotify_get_devices(state: State<'_, AppState>) -> Result<Vec<ConnectDevice>, String> {
    let mut devices = Vec::new();
    if state.mystify.is_connected().await {
        let outputs = MystifyEngine::list_audio_outputs();
        let active_out = state
            .settings
            .read()
            .ok()
            .and_then(|s| s.audio_output_device.clone());
        devices.push(ConnectDevice {
            id: "mystify_default".to_string(),
            name: "Este equipo (Mystify Native Audio)".to_string(),
            device_type: "Computer".to_string(),
            is_active: active_out.is_none(),
            volume_percent: 100,
            is_restricted: false,
        });
        for out in outputs {
            devices.push(ConnectDevice {
                id: format!("audio_out:{}", out.id),
                name: out.name,
                device_type: "Speaker".to_string(),
                is_active: active_out.as_deref() == Some(out.id.as_str()),
                volume_percent: 100,
                is_restricted: false,
            });
        }
        return Ok(devices);
    }
    state.spotify.get_devices().await
}

#[tauri::command]
async fn spotify_transfer_playback(
    state: State<'_, AppState>,
    device_id: String,
    play: bool,
) -> Result<(), String> {
    if state.mystify.is_connected().await {
        if device_id == "mystify_default" {
            state.mystify.set_audio_output(None).await;
            if let Ok(mut g) = state.settings.write() {
                g.audio_output_device = None;
                let _ = config::save_settings(&g);
            }
            return Ok(());
        }
        if let Some(out_id) = device_id.strip_prefix("audio_out:") {
            state.mystify.set_audio_output(Some(out_id.to_string())).await;
            if let Ok(mut g) = state.settings.write() {
                g.audio_output_device = Some(out_id.to_string());
                let _ = config::save_settings(&g);
            }
            return Ok(());
        }
    }
    state.spotify.transfer_playback(&device_id, play).await
}

#[tauri::command]
async fn spotify_play_track(
    state: State<'_, AppState>,
    track: TrackInfo,
    upcoming: Option<Vec<TrackInfo>>,
    context_uri: Option<String>,
) -> Result<String, String> {
    // 1. Primary: Mystify Native Rust Audio Engine (PlayPlay + CDN + cpal/WASAPI, zero Soloist!)
    if state.mystify.is_connected().await {
        if track.uri.starts_with("spotify:track:") {
            state
                .mystify
                .play_track(track, upcoming, context_uri, None)
                .await?;
            return Ok("mystify".to_string());
        }
        if let Some(ref ctx) = context_uri {
            if let Some(pl_id) = ctx.strip_prefix("spotify:playlist:") {
                state.mystify.play_playlist_by_id(pl_id).await?;
                return Ok("mystify".to_string());
            }
            if let Some(al_id) = ctx.strip_prefix("spotify:album:") {
                state.mystify.play_album_by_id(al_id).await?;
                return Ok("mystify".to_string());
            }
        }
    }

    // 2. Legacy Spotify Connect Web API fallback
    let (connected, _, _, _) = state.spotify.status().await;
    if connected {
        if state
            .spotify
            .play_uri(
                context_uri.clone(),
                if context_uri.as_deref() == Some(track.uri.as_str()) {
                    None
                } else {
                    Some(track.uri.clone())
                },
            )
            .await
            .is_ok()
        {
            return Ok("connect".to_string());
        }
    }

    // 3. Smart Bridge via YouTube Music if not logged in to Spotify
    let bridge_enabled = state
        .settings
        .read()
        .map(|s| s.smart_spotify_bridge)
        .unwrap_or(true);
    if bridge_enabled && !track.title.trim().is_empty() && track.uri.starts_with("spotify:track:") {
        let query = if track.artist.trim().is_empty() {
            track.title.trim().to_string()
        } else {
            format!("{} {}", track.artist.trim(), track.title.trim())
        };
        if let Ok(res) = youtube_music::search(&query).await {
            if let Some(best) = res.tracks.first() {
                let _ = youtube_music::get_or_start_spool(&best.id);
                return Ok(format!("ytm_bridge:{}", best.id));
            }
        }
    }

    Err(
        "Inicia sesión con tu cuenta de Spotify en 1 clic (sin Soloist ni claves) para reproducir audio nativo."
            .to_string(),
    )
}

#[tauri::command]
async fn spotify_play_uri(
    state: State<'_, AppState>,
    context_uri: Option<String>,
    track_uri: Option<String>,
) -> Result<(), String> {
    if state.mystify.is_connected().await {
        if let Some(ctx) = context_uri.as_deref() {
            if let Some(pl_id) = ctx.strip_prefix("spotify:playlist:") {
                return state.mystify.play_playlist_by_id(pl_id).await;
            }
            if let Some(al_id) = ctx.strip_prefix("spotify:album:") {
                return state.mystify.play_album_by_id(al_id).await;
            }
        }
        if let Some(tr) = track_uri {
            let info = TrackInfo {
                id: tr.rsplit(':').next().unwrap_or(&tr).to_string(),
                uri: tr,
                title: String::new(),
                artist: String::new(),
                album: String::new(),
                duration_ms: 0,
                cover_url: None,
                source: "spotify_api".to_string(),
                local_path: None,
                explicit: false,
                artist_id: None,
                album_id: None,
            };
            return state.mystify.play_track(info, None, context_uri, None).await;
        }
    }
    state.spotify.play_uri(context_uri, track_uri).await
}

#[tauri::command]
async fn spotify_set_liked(
    state: State<'_, AppState>,
    track_id: String,
    liked: bool,
) -> Result<(), String> {
    if state.mystify.is_connected().await {
        return state.mystify.set_liked(&track_id, liked).await;
    }
    state.spotify.set_track_liked(&track_id, liked).await
}

#[tauri::command]
async fn get_lyrics(
    state: State<'_, AppState>,
    artist: String,
    track: String,
    album: Option<String>,
    duration_ms: Option<u64>,
    local_path: Option<String>,
    track_uri: Option<String>,
) -> Result<LyricsResponse, String> {
    // 1. Prefer Mystify's concurrent multi-source lyrics (Spotify + LyricsPlus + BiniLyrics + LRCLIB + CJK readings)
    if local_path.as_deref().unwrap_or("").is_empty() && state.mystify.is_connected().await {
        if let Some(res) = state
            .mystify
            .get_lyrics(
                track_uri.as_deref(),
                &artist,
                &track,
                album.as_deref(),
                duration_ms,
            )
            .await
        {
            if res.synced || !track_uri.as_deref().unwrap_or("").starts_with("ytm:track:") {
                return Ok(res);
            }
        }
    }
    // 2. Aeri native YouTube Music timed lyrics (ANDROID_MUSIC timedLyricsModel, no external proxy)
    if let Some(vid) = track_uri
        .as_deref()
        .and_then(|u| u.strip_prefix("ytm:track:"))
    {
        if let Some(yt_lyrics) = youtube_music::get_timed_lyrics(vid, &artist, &track).await {
            if yt_lyrics.synced {
                return Ok(yt_lyrics);
            }
            // If YTM only had plain lyrics, check LRCLIB first for synced lyrics before returning plain
            if let Ok(lrc) = lyrics::fetch_lyrics_with_local_path(
                &artist,
                &track,
                album.as_deref(),
                duration_ms,
                local_path.as_deref(),
            )
            .await
            {
                if lrc.synced {
                    return Ok(lrc);
                }
            }
            return Ok(yt_lyrics);
        }
    }
    // 3. Fallback to Rustify's local LRC / LRCLIB fetcher
    lyrics::fetch_lyrics_with_local_path(
        &artist,
        &track,
        album.as_deref(),
        duration_ms,
        local_path.as_deref(),
    )
    .await
}

#[tauri::command]
async fn translate_lyrics(
    state: State<'_, AppState>,
    lines: Vec<String>,
    target_lang: String,
) -> Result<Vec<String>, String> {
    let (ollama_url, ollama_model) = state
        .settings
        .read()
        .map(|s| (s.ollama_url.clone(), s.ollama_model.clone()))
        .unwrap_or_default();
    lyrics::translate_lyrics_lines(
        lines,
        &target_lang,
        if ollama_url.trim().is_empty() {
            None
        } else {
            Some(ollama_url.as_str())
        },
        if ollama_model.trim().is_empty() {
            None
        } else {
            Some(ollama_model.as_str())
        },
    )
    .await
}

#[tauri::command]
async fn scan_local_music(state: State<'_, AppState>) -> Result<Vec<TrackInfo>, String> {
    let settings = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .clone();
    state.media_state.sync_allowed_paths(&settings, &[]);
    let port = *state.media_port.read().map_err(|e| e.to_string())?;
    let token = state.media_state.auth_token.as_ref().clone();
    let dirs = settings.local_music_dirs;
    tokio::task::spawn_blocking(move || local_music::scan_local_tracks(&dirs, port, &token))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_spotify_desktop() -> Result<(), String> {
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let exe = PathBuf::from(appdata).join("Spotify").join("Spotify.exe");
            if exe.exists() {
                std::process::Command::new(exe)
                    .spawn()
                    .map_err(|e| e.to_string())?;
                return Ok(());
            }
        }
        let _ = tauri_plugin_opener::open_url("spotify:", None::<&str>);
    }
    Ok(())
}

#[tauri::command]
async fn spotify_get_artist_page(
    state: State<'_, AppState>,
    artist_id: String,
) -> Result<ArtistPage, String> {
    if state.mystify.is_connected().await {
        return state.mystify.get_artist_page(&artist_id).await;
    }
    state.spotify.get_artist_page(&artist_id).await
}

#[tauri::command]
async fn spotify_get_album_page(
    state: State<'_, AppState>,
    album_id: String,
) -> Result<AlbumPage, String> {
    if state.mystify.is_connected().await {
        return state.mystify.get_album_page(&album_id).await;
    }
    state.spotify.get_album_page(&album_id).await
}

#[tauri::command]
async fn spotify_get_new_releases(state: State<'_, AppState>) -> Result<Vec<AlbumSummary>, String> {
    if state.mystify.is_connected().await {
        return state.mystify.get_new_releases().await;
    }
    state.spotify.get_new_releases().await
}

#[tauri::command]
async fn spotify_get_radio(
    state: State<'_, AppState>,
    seed_track_id: String,
    artist_id: Option<String>,
    artist_name: String,
) -> Result<Vec<TrackInfo>, String> {
    if state.mystify.is_connected().await {
        if let Ok(list) = state.mystify.get_autoplay_radio(&seed_track_id).await {
            if !list.is_empty() {
                return Ok(list);
            }
        }
    }
    state
        .spotify
        .get_radio_tracks(&seed_track_id, artist_id.as_deref(), &artist_name)
        .await
}

#[tauri::command]
async fn ytm_search(query: String) -> Result<YtmSearchResults, String> {
    youtube_music::search(&query).await
}

#[tauri::command]
async fn ytm_get_home() -> Result<Vec<YtmHomeSection>, String> {
    youtube_music::get_home().await
}

#[tauri::command]
async fn ytm_get_artist_page(browse_id: String) -> Result<ArtistPage, String> {
    youtube_music::get_artist_page(&browse_id).await
}

#[tauri::command]
async fn ytm_get_album_page(browse_id: String) -> Result<AlbumPage, String> {
    youtube_music::get_album_page(&browse_id).await
}

#[tauri::command]
async fn ytm_get_radio(
    video_id: String,
    artist: Option<String>,
    title: Option<String>,
) -> Result<Vec<TrackInfo>, String> {
    youtube_music::get_track_radio_with_seed(&video_id, artist.as_deref(), title.as_deref()).await
}

#[tauri::command]
async fn ytm_prefetch(video_ids: Vec<String>) {
    youtube_music::prefetch_tracks(video_ids);
}

#[tauri::command]
fn ytm_get_stream_codec(video_id: String) -> Option<String> {
    youtube_music::get_spool_codec(&video_id)
}

// ==================== AERI YTM & SMART LISTENING COMMANDS ====================

#[tauri::command]
async fn aeri_sponsorblock_segments(video_id: String) -> Vec<SponsorBlockSegment> {
    aeri_features::fetch_sponsorblock_segments(&video_id).await
}

#[tauri::command]
async fn aeri_resolve_link(text: String) -> Option<ResolvedMusicLink> {
    aeri_features::resolve_music_link(&text).await
}

#[tauri::command]
fn aeri_set_keep_awake(playing: bool, keep_screen_on: bool) {
    aeri_features::set_keep_awake(playing, keep_screen_on);
}

#[tauri::command]
async fn ytm_get_moods() -> Result<Vec<YtmMoodGroup>, String> {
    youtube_music::get_moods().await
}

#[tauri::command]
async fn ytm_get_mood_sections(params: String) -> Result<Vec<YtmHomeSection>, String> {
    youtube_music::get_mood_sections(&params).await
}

#[tauri::command]
async fn ytm_get_charts(country: Option<String>) -> Result<Vec<YtmHomeSection>, String> {
    youtube_music::get_charts(country.as_deref()).await
}

#[tauri::command]
async fn ytm_search_suggestions(input: String) -> Result<Vec<String>, String> {
    youtube_music::get_search_suggestions(&input).await
}

#[tauri::command]
async fn ytm_get_comments(video_id: String) -> Result<Vec<YtmComment>, String> {
    youtube_music::get_comments(&video_id).await
}

#[tauri::command]
async fn ytm_get_track_info(video_id: String) -> Result<TrackInfo, String> {
    youtube_music::get_track_info(&video_id).await
}

#[tauri::command]
async fn ytm_download_track(track: TrackInfo) -> Result<YtmDownloadEntry, String> {
    youtube_music::download_track(track).await
}

#[tauri::command]
fn ytm_list_downloads() -> Vec<YtmDownloadEntry> {
    youtube_music::list_downloads()
}

#[tauri::command]
fn ytm_delete_download(video_id: String) -> Result<(), String> {
    youtube_music::delete_download(&video_id)
}

#[tauri::command]
async fn aeri_transfer_spotify_playlist_to_ytm(
    state: State<'_, AppState>,
    playlist_id: String,
    target_name: String,
) -> Result<(YtmPlaylist, usize, usize), String> {
    let source_tracks: Vec<TrackInfo> = if playlist_id == "liked" {
        if state.mystify.is_connected().await {
            state.mystify.get_liked_tracks().await?
        } else {
            state.spotify.get_liked_tracks().await?
        }
    } else if state.mystify.is_connected().await {
        state.mystify.get_playlist_tracks(&playlist_id).await?
    } else {
        state.spotify.get_playlist_tracks(&playlist_id).await?
    };

    let total = source_tracks.len();
    if total == 0 {
        return Err("La playlist de Spotify no contiene pistas para transferir.".to_string());
    }

    let sem = Arc::new(tokio::sync::Semaphore::new(4));
    let mut handles = Vec::with_capacity(total.min(80));
    for (idx, tr) in source_tracks.into_iter().take(80).enumerate() {
        let permit_sem = Arc::clone(&sem);
        let q = format!("{} {}", tr.artist.trim(), tr.title.trim())
            .trim()
            .to_string();
        handles.push(tokio::spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok()?;
            if q.is_empty() {
                return None;
            }
            let res = youtube_music::search(&q).await.ok()?;
            let matched = res.tracks.into_iter().next()?;
            Some((idx, matched))
        }));
    }

    let mut pairs: Vec<(usize, TrackInfo)> = Vec::new();
    for h in handles {
        if let Ok(Some(pair)) = h.await {
            pairs.push(pair);
        }
    }
    pairs.sort_by_key(|(idx, _)| *idx);
    let matched_tracks: Vec<TrackInfo> = pairs.into_iter().map(|(_, t)| t).collect();
    let matched_count = matched_tracks.len();

    let pl_name = if target_name.trim().is_empty() {
        "Importada de Spotify".to_string()
    } else {
        target_name.trim().to_string()
    };
    let created = ytm_playlists::create_playlist(
        &pl_name,
        &format!("Transferida desde Spotify ({matched_count}/{total} canciones)"),
        matched_tracks,
    )?;
    Ok((created, matched_count, total))
}

#[tauri::command]
fn ytm_list_playlists() -> Vec<YtmPlaylist> {
    ytm_playlists::list_playlists()
}

#[tauri::command]
fn ytm_create_playlist(
    name: String,
    description: Option<String>,
    initial_tracks: Option<Vec<TrackInfo>>,
) -> Result<YtmPlaylist, String> {
    ytm_playlists::create_playlist(
        &name,
        description.as_deref().unwrap_or(""),
        initial_tracks.unwrap_or_default(),
    )
}

#[tauri::command]
fn ytm_rename_playlist(
    playlist_id: String,
    name: String,
    description: Option<String>,
) -> Result<YtmPlaylist, String> {
    ytm_playlists::rename_playlist(&playlist_id, &name, description.as_deref().unwrap_or(""))
}

#[tauri::command]
fn ytm_delete_playlist(playlist_id: String) -> Result<(), String> {
    ytm_playlists::delete_playlist(&playlist_id)
}

#[tauri::command]
fn ytm_add_track_to_playlist(playlist_id: String, track: TrackInfo) -> Result<YtmPlaylist, String> {
    ytm_playlists::add_track(&playlist_id, track)
}

#[tauri::command]
fn ytm_remove_track_from_playlist(
    playlist_id: String,
    track_id: String,
) -> Result<YtmPlaylist, String> {
    ytm_playlists::remove_track(&playlist_id, &track_id)
}

#[tauri::command]
fn ytm_reorder_playlist_track(
    playlist_id: String,
    from_index: usize,
    to_index: usize,
) -> Result<YtmPlaylist, String> {
    ytm_playlists::reorder_track(&playlist_id, from_index, to_index)
}

#[tauri::command]
fn ytm_mark_playlist_played(playlist_id: String) -> Result<Option<YtmPlaylist>, String> {
    ytm_playlists::mark_playlist_played(&playlist_id)
}

#[tauri::command]
fn get_recent_playlists() -> Vec<RecentPlaylistEntry> {
    ytm_playlists::list_recent_playlists()
}

#[tauri::command]
fn record_recent_playlist(entry: RecentPlaylistEntry) -> Vec<RecentPlaylistEntry> {
    ytm_playlists::record_recent_playlist(entry)
}

#[tauri::command]
async fn get_listening_history() -> Result<Vec<HistoryEntry>, String> {
    tokio::task::spawn_blocking(scrobble::get_history)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn clear_listening_history() -> Result<(), String> {
    tokio::task::spawn_blocking(scrobble::clear_history)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn report_playback_activity(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    track: Option<TrackInfo>,
    is_playing: bool,
    progress_ms: u64,
    duration_ms: u64,
) -> Result<(), String> {
    let settings = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .clone();
    aeri_features::set_keep_awake(is_playing, settings.keep_screen_awake);
    state
        .discord_rpc
        .sync_presence(&settings, track.as_ref(), is_playing, progress_ms, duration_ms)
        .await;
    state
        .scrobble
        .on_playback_update(&settings, track.as_ref(), is_playing, progress_ms, duration_ms)
        .await;
    state
        .plugin_runtime
        .on_playback_update(&settings, track.as_ref(), is_playing, progress_ms, duration_ms)
        .await;
    let _ = app.emit("history-updated", ());
    Ok(())
}

#[tauri::command]
async fn librefm_login(
    state: State<'_, AppState>,
    username: String,
    password: String,
) -> Result<String, String> {
    let (sk, user) = scrobble::librefm_authenticate(&username, &password).await?;
    if let Ok(mut guard) = state.settings.write() {
        guard.librefm_username = user.clone();
        guard.librefm_session_key = sk;
        let _ = config::save_settings(&guard);
    }
    Ok(user)
}

#[tauri::command]
async fn subsonic_ping(
    state: State<'_, AppState>,
    url: String,
    user: String,
    password: String,
) -> Result<String, String> {
    let ver = providers::subsonic_ping(&url, &user, &password).await?;
    if let Ok(mut guard) = state.settings.write() {
        guard.subsonic_url = url.trim().to_string();
        guard.subsonic_user = user.trim().to_string();
        guard.subsonic_password = password;
        let _ = config::save_settings(&guard);
        state.media_state.sync_allowed_paths(&guard, &[]);
    }
    Ok(ver)
}

#[tauri::command]
async fn subsonic_search(state: State<'_, AppState>, query: String) -> Result<Vec<TrackInfo>, String> {
    let (u, usr, pw) = state
        .settings
        .read()
        .map(|s| (s.subsonic_url.clone(), s.subsonic_user.clone(), s.subsonic_password.clone()))
        .map_err(|e| e.to_string())?;
    providers::subsonic_search(&u, &usr, &pw, &query).await
}

#[tauri::command]
async fn subsonic_get_albums(
    state: State<'_, AppState>,
    list_type: Option<String>,
) -> Result<Vec<AlbumSummary>, String> {
    let (u, usr, pw) = state
        .settings
        .read()
        .map(|s| (s.subsonic_url.clone(), s.subsonic_user.clone(), s.subsonic_password.clone()))
        .map_err(|e| e.to_string())?;
    providers::subsonic_get_albums(&u, &usr, &pw, list_type.as_deref().unwrap_or("newest")).await
}

#[tauri::command]
async fn subsonic_get_album_tracks(
    state: State<'_, AppState>,
    album_id: String,
) -> Result<Vec<TrackInfo>, String> {
    let (u, usr, pw) = state
        .settings
        .read()
        .map(|s| (s.subsonic_url.clone(), s.subsonic_user.clone(), s.subsonic_password.clone()))
        .map_err(|e| e.to_string())?;
    providers::subsonic_get_album_tracks(&u, &usr, &pw, &album_id).await
}

#[tauri::command]
async fn subsonic_get_playlists(state: State<'_, AppState>) -> Result<Vec<PlaylistSummary>, String> {
    let (u, usr, pw) = state
        .settings
        .read()
        .map(|s| (s.subsonic_url.clone(), s.subsonic_user.clone(), s.subsonic_password.clone()))
        .map_err(|e| e.to_string())?;
    providers::subsonic_get_playlists(&u, &usr, &pw).await
}

#[tauri::command]
async fn subsonic_get_playlist_tracks(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<Vec<TrackInfo>, String> {
    let (u, usr, pw) = state
        .settings
        .read()
        .map(|s| (s.subsonic_url.clone(), s.subsonic_user.clone(), s.subsonic_password.clone()))
        .map_err(|e| e.to_string())?;
    providers::subsonic_get_playlist_tracks(&u, &usr, &pw, &playlist_id).await
}

#[tauri::command]
async fn jellyfin_login(
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: String,
) -> Result<(String, String), String> {
    let (token, user_id, name) = providers::jellyfin_authenticate(&url, &username, &password).await?;
    if let Ok(mut guard) = state.settings.write() {
        guard.jellyfin_url = url.trim().to_string();
        guard.jellyfin_api_key = token;
        guard.jellyfin_user_id = user_id.clone();
        let _ = config::save_settings(&guard);
        state.media_state.sync_allowed_paths(&guard, &[]);
    }
    Ok((user_id, name))
}

#[tauri::command]
async fn jellyfin_ping(
    state: State<'_, AppState>,
    url: String,
    api_key: String,
    user_id: String,
) -> Result<String, String> {
    let info = providers::jellyfin_ping(&url, &api_key).await?;
    if let Ok(mut guard) = state.settings.write() {
        guard.jellyfin_url = url.trim().to_string();
        guard.jellyfin_api_key = api_key.trim().to_string();
        if !user_id.trim().is_empty() {
            guard.jellyfin_user_id = user_id.trim().to_string();
        }
        let _ = config::save_settings(&guard);
        state.media_state.sync_allowed_paths(&guard, &[]);
    }
    Ok(info)
}

#[tauri::command]
async fn jellyfin_search(state: State<'_, AppState>, query: String) -> Result<Vec<TrackInfo>, String> {
    let (u, k, uid) = state
        .settings
        .read()
        .map(|s| (s.jellyfin_url.clone(), s.jellyfin_api_key.clone(), s.jellyfin_user_id.clone()))
        .map_err(|e| e.to_string())?;
    providers::jellyfin_search(&u, &k, &uid, &query).await
}

#[tauri::command]
async fn jellyfin_get_albums(state: State<'_, AppState>) -> Result<Vec<AlbumSummary>, String> {
    let (u, k, uid) = state
        .settings
        .read()
        .map(|s| (s.jellyfin_url.clone(), s.jellyfin_api_key.clone(), s.jellyfin_user_id.clone()))
        .map_err(|e| e.to_string())?;
    providers::jellyfin_get_albums(&u, &k, &uid).await
}

#[tauri::command]
async fn jellyfin_get_album_tracks(
    state: State<'_, AppState>,
    album_id: String,
) -> Result<Vec<TrackInfo>, String> {
    let (u, k, uid) = state
        .settings
        .read()
        .map(|s| (s.jellyfin_url.clone(), s.jellyfin_api_key.clone(), s.jellyfin_user_id.clone()))
        .map_err(|e| e.to_string())?;
    providers::jellyfin_get_album_tracks(&u, &k, &uid, &album_id).await
}

#[tauri::command]
async fn deezer_charts() -> Result<Vec<TrackInfo>, String> {
    providers::deezer_charts().await
}

#[tauri::command]
async fn deezer_search(query: String) -> Result<Vec<TrackInfo>, String> {
    providers::deezer_search(&query).await
}

#[tauri::command]
async fn deezer_resolve_play(artist: String, title: String) -> Result<String, String> {
    let q = if artist.trim().is_empty() {
        title.trim().to_string()
    } else {
        format!("{} {}", artist.trim(), title.trim())
    };
    let res = youtube_music::search(&q).await?;
    let best = res
        .tracks
        .first()
        .ok_or("No se encontró el flujo de audio para esta pista.")?;
    let _ = youtube_music::get_or_start_spool(&best.id);
    Ok(best.id.clone())
}

#[tauri::command]
async fn radio_search(query: String, tag: Option<String>) -> Result<Vec<RadioStation>, String> {
    providers::radio_search(&query, tag.as_deref()).await
}

#[tauri::command]
fn plugins_list() -> Vec<PluginManifest> {
    plugins::list_user_plugins()
}

#[tauri::command]
fn plugins_save(manifest: PluginManifest) -> Result<PluginManifest, String> {
    plugins::save_user_plugin(manifest)
}

#[tauri::command]
fn plugins_toggle(plugin_id: String, enabled: bool) -> Result<PluginManifest, String> {
    plugins::toggle_user_plugin(&plugin_id, enabled)
}

#[tauri::command]
fn plugins_delete(plugin_id: String) -> Result<(), String> {
    plugins::delete_user_plugin(&plugin_id)
}

#[tauri::command]
fn plugins_get_active_css(state: State<'_, AppState>) -> String {
    state
        .settings
        .read()
        .map(|s| plugins::collect_active_custom_css(&s))
        .unwrap_or_default()
}

#[tauri::command]
fn plugins_get_obs_dir() -> String {
    plugins::obs_export_dir().to_string_lossy().to_string()
}

#[tauri::command]
async fn scrobble_status(state: State<'_, AppState>) -> Result<ScrobbleStatus, String> {
    let settings = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .clone();
    Ok(state.scrobble.status(&settings).await)
}

#[tauri::command]
async fn lastfm_begin_auth(api_key: String, api_secret: String) -> Result<(String, String), String> {
    scrobble::lastfm_begin_auth(&api_key, &api_secret).await
}

#[tauri::command]
async fn lastfm_complete_auth(
    state: State<'_, AppState>,
    api_key: String,
    api_secret: String,
    token: String,
) -> Result<(String, String), String> {
    let (sk, user) = scrobble::lastfm_complete_auth(&api_key, &api_secret, &token).await?;
    if let Ok(mut guard) = state.settings.write() {
        guard.lastfm_api_key = api_key;
        guard.lastfm_api_secret = api_secret;
        guard.lastfm_session_key = sk.clone();
        guard.lastfm_username = user.clone();
        let _ = config::save_settings(&guard);
    }
    Ok((sk, user))
}

#[tauri::command]
fn list_eq_profiles() -> Vec<EqProfile> {
    eq_profiles::list_profiles()
}

#[tauri::command]
fn save_eq_profile(profile: EqProfile) -> Result<(), String> {
    eq_profiles::save_profile(profile)
}

#[tauri::command]
fn delete_eq_profile(name: String) -> Result<(), String> {
    eq_profiles::delete_profile(&name)
}

#[tauri::command]
fn get_autostart_enabled() -> bool {
    autostart::get_autostart_enabled()
}

#[tauri::command]
fn set_autostart_enabled(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    autostart::set_autostart_enabled(enabled)?;
    if let Ok(mut guard) = state.settings.write() {
        guard.open_at_login = enabled;
        let _ = config::save_settings(&guard);
    }
    Ok(())
}

#[tauri::command]
fn parse_m3u_file(path: String) -> Result<Vec<M3uEntry>, String> {
    playlist_io::parse_m3u_file(&path)
}

#[tauri::command]
fn export_playlist_m3u(
    path: String,
    playlist_name: String,
    tracks: Vec<TrackInfo>,
) -> Result<usize, String> {
    playlist_io::export_playlist_m3u(&path, &playlist_name, &tracks)
}

#[tauri::command]
async fn jam_start_host(
    state: State<'_, AppState>,
    host_name: String,
    permissions: Option<JamPermissions>,
) -> Result<JamStateSnapshot, String> {
    state.lan_jam.start_host(host_name, permissions).await
}

#[tauri::command]
fn jam_stop_host(state: State<'_, AppState>) -> JamStateSnapshot {
    state.lan_jam.stop_host()
}

#[tauri::command]
fn jam_get_status(state: State<'_, AppState>) -> JamStateSnapshot {
    state.lan_jam.status()
}

#[tauri::command]
fn jam_update_permissions(
    state: State<'_, AppState>,
    permissions: JamPermissions,
) -> JamStateSnapshot {
    state.lan_jam.update_permissions(permissions)
}

#[tauri::command]
fn jam_sync_state(
    state: State<'_, AppState>,
    now_playing: NowPlayingState,
    queue: Vec<TrackInfo>,
    current_lyric: Option<String>,
) {
    state
        .lan_jam
        .sync_state(now_playing, queue, current_lyric);
}

#[tauri::command]
fn jam_kick_guest(state: State<'_, AppState>, guest_id: String) -> JamStateSnapshot {
    state.lan_jam.kick_guest(&guest_id)
}

#[tauri::command]
fn jam_host_react(
    state: State<'_, AppState>,
    emoji: String,
    sender: String,
) -> JamStateSnapshot {
    state.lan_jam.host_react(emoji, sender)
}

#[tauri::command]
async fn jam_join_remote(
    host_url: String,
    room_code: String,
    nickname: String,
) -> Result<RemoteJoinResponse, String> {
    lan_jam::jam_join_remote(&host_url, &room_code, &nickname).await
}

#[tauri::command]
async fn jam_poll_remote(
    host_url: String,
    room_code: String,
    guest_id: String,
) -> Result<JamStateSnapshot, String> {
    lan_jam::jam_poll_remote(&host_url, &room_code, &guest_id).await
}

#[tauri::command]
async fn jam_remote_control(
    host_url: String,
    room_code: String,
    guest_id: String,
    action: String,
    value: Option<f64>,
) -> Result<(), String> {
    lan_jam::jam_remote_control(&host_url, &room_code, &guest_id, &action, value).await
}

#[tauri::command]
async fn jam_remote_queue_add(
    host_url: String,
    room_code: String,
    guest_id: String,
    track: TrackInfo,
) -> Result<(), String> {
    lan_jam::jam_remote_queue_add(&host_url, &room_code, &guest_id, track).await
}

#[tauri::command]
async fn jam_remote_vote_skip(
    host_url: String,
    room_code: String,
    guest_id: String,
) -> Result<bool, String> {
    lan_jam::jam_remote_vote_skip(&host_url, &room_code, &guest_id).await
}

#[tauri::command]
async fn jam_remote_react(
    host_url: String,
    room_code: String,
    guest_id: String,
    emoji: String,
) -> Result<(), String> {
    lan_jam::jam_remote_react(&host_url, &room_code, &guest_id, &emoji).await
}

/// Single-instance wakeup helper: if another Rustify instance is already running
/// (e.g. minimized in the Windows tray), tell it to show & focus its window instead
/// of letting a second WebView2 instance crash with HRESULT 0x800700AA.
fn try_focus_existing_instance() -> bool {
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;

    let lock_path = config::app_data_dir().join("instance.port");
    let Ok(raw) = std::fs::read_to_string(&lock_path) else {
        return false;
    };
    let port: u16 = match raw.trim().rsplit(':').next().and_then(|s| s.parse().ok()) {
        Some(p) if p > 0 => p,
        _ => return false,
    };
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(200)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(300)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(300)));
    if stream.write_all(b"SHOW\n").is_err() {
        return false;
    }
    let mut buf = [0u8; 8];
    matches!(stream.read(&mut buf), Ok(n) if n >= 2 && &buf[..2] == b"OK")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if try_focus_existing_instance() {
        return;
    }
    updater::cleanup_old_update_files();
    let settings = config::load_settings();
    let restored_tokens = config::load_tokens();
    let media_state = MediaServerState::default();
    media_state.sync_allowed_paths(&settings, &[]);
    let app_state = AppState {
        settings: RwLock::new(settings),
        media_port: RwLock::new(0),
        media_state: media_state.clone(),
        spotify: Arc::new(SpotifyClient::with_initial_tokens(restored_tokens)),
        mystify: MystifyEngine::new(),
        discord_rpc: Arc::new(DiscordRpcManager::new()),
        scrobble: Arc::new(ScrobbleManager::new()),
        lan_jam: Arc::new(LanJamManager::new()),
        plugin_runtime: Arc::new(plugins::PluginRuntime::new()),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let minimize = window
                    .app_handle()
                    .state::<AppState>()
                    .settings
                    .read()
                    .map(|s| s.minimize_to_tray)
                    .unwrap_or(true);
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                    perf::set_window_visible(false);
                    live_capture::release_capture_buffers();
                    perf::set_eco_qos(true);
                    tauri::async_runtime::spawn_blocking(|| {
                        perf::trim_working_set(true, false);
                    });
                }
            }
            WindowEvent::Focused(focused) => {
                perf::set_window_focused(*focused);
                if *focused {
                    perf::set_eco_qos(false);
                } else {
                    live_capture::release_capture_buffers();
                    perf::set_eco_qos(true);
                    tauri::async_runtime::spawn_blocking(|| {
                        perf::trim_working_set(true, false);
                    });
                }
            }
            tauri::WindowEvent::Resized(_) => {
                if let Ok(minimized) = window.is_minimized() {
                    let vis = !minimized;
                    let prev = perf::is_window_visible();
                    perf::set_window_visible(vis);
                    if !vis && prev {
                        live_capture::release_capture_buffers();
                        perf::set_eco_qos(true);
                        tauri::async_runtime::spawn_blocking(|| {
                            perf::trim_working_set(true, false);
                        });
                    } else if vis && !prev {
                        perf::set_eco_qos(false);
                    }
                }
            }
            _ => {}
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            let media_state_clone = media_state.clone();

            // Configure Windows System Tray
            let tray_toggle_play =
                MenuItem::with_id(app, "tray_play_pause", "Reproducir / Pausar", true, None::<&str>)?;
            let tray_next =
                MenuItem::with_id(app, "tray_next", "Siguiente pista", true, None::<&str>)?;
            let tray_prev =
                MenuItem::with_id(app, "tray_prev", "Pista anterior", true, None::<&str>)?;
            let tray_sep = PredefinedMenuItem::separator(app)?;
            let tray_show =
                MenuItem::with_id(app, "tray_show", "Mostrar / Ocultar Rustify", true, None::<&str>)?;
            let tray_quit = MenuItem::with_id(app, "tray_quit", "Salir", true, None::<&str>)?;
            let tray_menu = Menu::with_items(
                app,
                &[
                    &tray_toggle_play,
                    &tray_next,
                    &tray_prev,
                    &tray_sep,
                    &tray_show,
                    &tray_quit,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id("rustify-tray")
                .menu(&tray_menu)
                .tooltip("Rustify")
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id.as_ref() {
                    "tray_play_pause" => {
                        let _ = app_handle.emit("tray-media-action", "toggle");
                    }
                    "tray_next" => {
                        let _ = app_handle.emit("tray-media-action", "next");
                    }
                    "tray_prev" => {
                        let _ = app_handle.emit("tray-media-action", "prev");
                    }
                    "tray_show" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let visible = win.is_visible().unwrap_or(true);
                            if visible {
                                let _ = win.hide();
                                perf::set_window_visible(false);
                                perf::set_eco_qos(true);
                            } else {
                                perf::set_window_visible(true);
                                perf::set_eco_qos(false);
                                let _ = win.show();
                                let _ = win.unminimize();
                                let _ = win.set_focus();
                            }
                        }
                    }
                    "tray_quit" => {
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        if let Some(win) = app_handle.get_webview_window("main") {
                            perf::set_window_visible(true);
                            perf::set_eco_qos(false);
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app);

            let bridge_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let st = bridge_handle.state::<AppState>();
                st.mystify.set_app_handle(bridge_handle.clone()).await;
                st.lan_jam.set_app_handle(bridge_handle.clone());
                let cfg = st.settings.read().ok().map(|g| g.clone());
                if let Some(cfg) = cfg {
                    let _ = st.mystify.try_auto_connect(&cfg).await;
                }
            });

            tauri::async_runtime::spawn(async move {
                let token = media_state_clone.auth_token.as_ref().clone();
                if let Ok(port) = media_server::start_media_server(media_state_clone).await {
                    let st = handle.state::<AppState>();
                    if let Ok(mut p) = st.media_port.write() {
                        *p = port;
                    }
                    let _ = handle.emit(
                        "media-server-ready",
                        serde_json::json!({ "port": port, "token": token }),
                    );
                }
            });

            // Single-instance loopback listener so relaunching rustify.exe wakes the tray window cleanly
            let wake_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                use tokio::io::{AsyncReadExt, AsyncWriteExt};
                if let Ok(listener) = tokio::net::TcpListener::bind("127.0.0.1:0").await {
                    if let Ok(addr) = listener.local_addr() {
                        let lock_path = config::app_data_dir().join("instance.port");
                        let _ = std::fs::write(
                            &lock_path,
                            format!("{}:{}", std::process::id(), addr.port()),
                        );
                        loop {
                            let Ok((mut sock, _)) = listener.accept().await else {
                                break;
                            };
                            let mut buf = [0u8; 16];
                            if let Ok(n) = sock.read(&mut buf).await {
                                if n > 0 && buf[..n].starts_with(b"SHOW") {
                                    let _ = sock.write_all(b"OK\n").await;
                                    if let Some(win) = wake_handle.get_webview_window("main") {
                                        perf::set_window_visible(true);
                                        perf::set_eco_qos(false);
                                        let _ = win.show();
                                        let _ = win.unminimize();
                                        let _ = win.set_focus();
                                    }
                                }
                            }
                        }
                    }
                }
            });

            // Pre-warm YouTube Music InnerTube visitorData + TLS pool for instant first play
            tauri::async_runtime::spawn(async {
                youtube_music::prewarm();
            });

            let refresh_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let spotify = {
                    let st = refresh_handle.state::<AppState>();
                    st.spotify.clone()
                };
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(45 * 60)).await;
                    if spotify.status().await.0 {
                        let _ = spotify.refresh_access_token(false).await;
                    }
                }
            });

            let watch_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut last_mod = wallpaper_engine::config_modified_time();
                let mut was_visible = true;
                loop {
                    tokio::time::sleep(std::time::Duration::from_millis(5000)).await;
                    let vis = perf::is_window_visible();
                    if !vis {
                        was_visible = false;
                        continue;
                    }
                    let current = wallpaper_engine::config_modified_time();
                    if (current != last_mod || !was_visible) && current.is_some() {
                        if current != last_mod {
                            last_mod = current;
                            let _ = watch_handle.emit("wallpaper-engine-changed", ());
                        }
                    }
                    was_visible = true;
                }
            });

            // Reclaim cold startup/JIT working-set pages once settled, then keep footprint low when idle
            let mem_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mystify = {
                    let st = mem_handle.state::<AppState>();
                    st.mystify.clone()
                };
                tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
                let _ = tokio::task::spawn_blocking(move || {
                    perf::trim_working_set(true, false);
                })
                .await;

                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                    let active = mystify.is_playing().await;
                    let include_children = !perf::is_window_focused() || !perf::is_window_visible();
                    let _ = tokio::task::spawn_blocking(move || {
                        perf::trim_working_set(include_children, active);
                    })
                    .await;
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_info,
            mystify_status,
            mystify_try_auto_login,
            mystify_start_device_login,
            mystify_poll_device_login,
            mystify_logout,
            mystify_get_home,
            mystify_get_library,
            mystify_play_next,
            mystify_play_once,
            mystify_play_upcoming,
            mystify_move_upcoming,
            mystify_remove_upcoming,
            mystify_clear_queue,
            mystify_undo_queue,
            mystify_set_audio_quality,
            mystify_set_normalization,
            mystify_set_shuffle_mode,
            mystify_set_keep_queue,
            mystify_configure_eq,
            mystify_set_pitch,
            mystify_read_spectrum,
            mystify_list_audio_outputs,
            mystify_set_audio_output,
            mystify_set_ab_repeat,
            mystify_stop_playback,
            save_app_settings,
            minimize_main_window,
            set_ui_visibility,
            scan_wallpaper_engine,
            apply_wallpaper_to_desktop,
            get_now_playing,
            media_control,
            spotify_login,
            spotify_connect_builtin,
            spotify_disconnect_builtin,
            unified_spotify_login,
            spotify_refresh_session,
            spotify_login_with_refresh_token,
            spotify_logout,
            get_changelog_and_updates,
            install_app_update,
            spotify_search,
            spotify_get_playlists,
            spotify_get_playlist_tracks,
            spotify_get_liked_tracks,
            spotify_get_recently_played,
            spotify_get_top_tracks,
            spotify_get_queue,
            spotify_add_to_queue,
            spotify_get_devices,
            spotify_transfer_playback,
            spotify_play_track,
            spotify_play_uri,
            spotify_set_liked,
            soloist_status,
            soloist_start,
            soloist_stop,
            soloist_activate,
            get_lyrics,
            translate_lyrics,
            librefm_login,
            subsonic_ping,
            subsonic_search,
            subsonic_get_albums,
            subsonic_get_album_tracks,
            subsonic_get_playlists,
            subsonic_get_playlist_tracks,
            jellyfin_login,
            jellyfin_ping,
            jellyfin_search,
            jellyfin_get_albums,
            jellyfin_get_album_tracks,
            deezer_charts,
            deezer_search,
            deezer_resolve_play,
            radio_search,
            plugins_list,
            plugins_save,
            plugins_toggle,
            plugins_delete,
            plugins_get_active_css,
            plugins_get_obs_dir,
            scan_local_music,
            open_spotify_desktop,
            spotify_get_artist_page,
            spotify_get_album_page,
            spotify_get_new_releases,
            spotify_get_radio,
            ytm_search,
            ytm_get_home,
            ytm_get_artist_page,
            ytm_get_album_page,
            ytm_get_radio,
            ytm_prefetch,
            ytm_get_stream_codec,
            aeri_sponsorblock_segments,
            aeri_resolve_link,
            aeri_set_keep_awake,
            ytm_get_moods,
            ytm_get_mood_sections,
            ytm_get_charts,
            ytm_search_suggestions,
            ytm_get_comments,
            ytm_get_track_info,
            ytm_download_track,
            ytm_list_downloads,
            ytm_delete_download,
            aeri_transfer_spotify_playlist_to_ytm,
            ytm_list_playlists,
            ytm_create_playlist,
            ytm_rename_playlist,
            ytm_delete_playlist,
            ytm_add_track_to_playlist,
            ytm_remove_track_from_playlist,
            ytm_reorder_playlist_track,
            ytm_mark_playlist_played,
            get_recent_playlists,
            record_recent_playlist,
            get_listening_history,
            clear_listening_history,
            report_playback_activity,
            scrobble_status,
            lastfm_begin_auth,
            lastfm_complete_auth,
            list_eq_profiles,
            save_eq_profile,
            delete_eq_profile,
            get_autostart_enabled,
            set_autostart_enabled,
            parse_m3u_file,
            export_playlist_m3u,
            jam_start_host,
            jam_stop_host,
            jam_get_status,
            jam_update_permissions,
            jam_sync_state,
            jam_kick_guest,
            jam_host_react,
            jam_join_remote,
            jam_poll_remote,
            jam_remote_control,
            jam_remote_queue_add,
            jam_remote_vote_skip,
            jam_remote_react,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Rustify");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_lrc_parser() {
        let sample = "[00:12.34]First line\n[01:02.500]Second line\n[00:05.1]Intro";
        let lines = lyrics::parse_lrc(sample);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].time_ms, 5100);
        assert_eq!(lines[0].text, "Intro");
        assert_eq!(lines[1].time_ms, 12340);
        assert_eq!(lines[2].time_ms, 62500);
    }

    #[test]
    #[ignore = "requiere Wallpaper Engine instalado en el sistema"]
    fn test_wallpaper_engine_scan_live_system() {
        let (status, items) = wallpaper_engine::scan_all_wallpapers();
        assert!(status.installed, "Expected Wallpaper Engine to be detected");
        assert!(!items.is_empty(), "Expected at least one wallpaper");
        assert!(status.active_wallpaper.is_some(), "Expected active wallpaper");
    }

    #[test]
    fn test_client_id_shape_validation() {
        assert!(SpotifyClient::looks_like_client_id("65b708073fc0480ea92a077233ca87bd"));
        assert!(!SpotifyClient::looks_like_client_id("too-short"));
        assert!(!SpotifyClient::looks_like_client_id("65b708073fc0480ea92a077233ca87zz"));
    }

    #[test]
    fn test_audio_outputs_enumeration() {
        let _ = MystifyEngine::list_audio_outputs();
    }
}
