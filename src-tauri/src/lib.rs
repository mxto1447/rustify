mod audio_player;
mod config;
mod live_capture;
mod local_music;
mod lyrics;
mod media_server;
mod models;
mod smtc;
mod soloist;
mod spotify_api;
mod wallpaper_engine;

use audio_player::NativeAudioPlayer;
use media_server::MediaServerState;
use models::{
    AppSettings, BootstrapInfo, ConnectDevice, LyricsResponse, NowPlayingState, PlaylistSummary,
    QueueState, SearchResults, SoloistStatus, TrackInfo, WallpaperEngineStatus, WallpaperItem,
};
use soloist::SoloistManager;
use spotify_api::{SpotifyClient, OAUTH_REDIRECT_URI};
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tauri::{Emitter, Manager, State};

pub struct AppState {
    pub settings: RwLock<AppSettings>,
    pub media_port: RwLock<u16>,
    pub media_state: MediaServerState,
    pub spotify: Arc<SpotifyClient>,
    pub native_player: Arc<NativeAudioPlayer>,
    pub soloist: Arc<SoloistManager>,
    pub wallpapers_cache: RwLock<Vec<WallpaperItem>>,
}

#[tauri::command]
async fn get_bootstrap_info(state: State<'_, AppState>) -> Result<BootstrapInfo, String> {
    let settings = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .clone();
    let media_server_port = *state.media_port.read().map_err(|e| e.to_string())?;
    let (spotify_connected, spotify_user, spotify_product, _) = state.spotify.status().await;
    let soloist_status = state.soloist.status(&settings.soloist_exe_path).await;
    let builtin_ready =
        state.native_player.has_cached_credentials() || state.native_player.is_connected().await;
    let needs_streaming_reauth = !soloist_status.paired && !builtin_ready;
    let oauth_redirect_uri = if settings.spotify_redirect_uri.trim().is_empty() {
        OAUTH_REDIRECT_URI.to_string()
    } else {
        settings.spotify_redirect_uri.clone()
    };

    Ok(BootstrapInfo {
        media_server_port,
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

#[tauri::command]
async fn soloist_status(state: State<'_, AppState>) -> Result<SoloistStatus, String> {
    let exe_path = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .soloist_exe_path
        .clone();
    Ok(state.soloist.status(&exe_path).await)
}

#[tauri::command]
async fn soloist_start(
    state: State<'_, AppState>,
    api_key: String,
    exe_path: Option<String>,
) -> Result<SoloistStatus, String> {
    let clean_key = api_key.trim().to_string();
    let clean_exe = exe_path.unwrap_or_default().trim().to_string();
    {
        if let Ok(mut guard) = state.settings.write() {
            guard.soloist_api_key = clean_key.clone();
            guard.soloist_exe_path = clean_exe.clone();
            guard.playback_engine = "soloist".to_string();
            let _ = config::save_settings(&guard);
        }
    }
    state.native_player.disconnect().await;
    state.soloist.start(&clean_key, &clean_exe).await
}

#[tauri::command]
async fn soloist_stop(state: State<'_, AppState>) -> Result<SoloistStatus, String> {
    {
        if let Ok(mut guard) = state.settings.write() {
            if guard.playback_engine == "soloist" {
                guard.playback_engine = if state.native_player.has_cached_credentials() {
                    "builtin".to_string()
                } else {
                    String::new()
                };
                let _ = config::save_settings(&guard);
            }
        }
    }
    Ok(state.soloist.stop().await)
}

#[tauri::command]
async fn soloist_activate(state: State<'_, AppState>) -> Result<SoloistStatus, String> {
    if let Some(dev) = state
        .spotify
        .find_device_by_name(soloist::SOLOIST_DEVICE_NAME)
        .await
    {
        let _ = state.spotify.transfer_playback(&dev.id, true).await;
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    let _ = state.soloist.refresh_auth_state().await;
    let exe_path = state
        .settings
        .read()
        .map(|s| s.soloist_exe_path.clone())
        .unwrap_or_default();
    Ok(state.soloist.status(&exe_path).await)
}

#[tauri::command]
async fn spotify_connect_builtin_player(state: State<'_, AppState>) -> Result<bool, String> {
    let token = state.spotify.start_librespot_oauth_token().await?;
    let _ = state.soloist.stop().await;
    state
        .native_player
        .connect_with_playback_token(&token)
        .await?;
    {
        if let Ok(mut guard) = state.settings.write() {
            guard.playback_engine = "builtin".to_string();
            let _ = config::save_settings(&guard);
        }
    }
    Ok(true)
}

#[tauri::command]
fn save_app_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<(), String> {
    config::save_settings(&settings)?;
    if let Ok(mut guard) = state.settings.write() {
        *guard = settings;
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

    if let Ok(mut map) = state.media_state.wallpaper_folders.write() {
        map.clear();
        for item in &items {
            map.insert(item.id.clone(), PathBuf::from(&item.folder_path));
        }
    }
    if let Ok(mut cache) = state.wallpapers_cache.write() {
        *cache = items.clone();
    }

    Ok((status, items))
}

#[tauri::command]
fn apply_wallpaper_to_desktop(
    file_path: String,
    monitor_index: Option<usize>,
) -> Result<(), String> {
    wallpaper_engine::apply_wallpaper_to_desktop(&file_path, monitor_index)
}

#[tauri::command]
async fn get_now_playing(state: State<'_, AppState>) -> Result<NowPlayingState, String> {
    // 1. Prefer official Spotify Soloist headless audio engine when running & playing
    if let Some(soloist_state) = state.soloist.get_now_playing().await {
        return Ok(soloist_state);
    }

    // 2. Fallback to Rustify's built-in Rust librespot audio player when active
    if let Some(native_state) = state.native_player.get_now_playing().await {
        return Ok(native_state);
    }

    let (connected, _, _, _) = state.spotify.status().await;

    // 3. When connected to Spotify, check throttled Web API Connect state (never fall back to SMTC)
    if connected {
        if let Ok(Some(api_state)) = state.spotify.get_playback_state().await {
            if api_state.track.is_some() {
                return Ok(api_state);
            }
        }
        return Ok(NowPlayingState::default());
    }

    // 4. Guest mode only: Windows SMTC bridge
    let smtc_state = tokio::task::spawn_blocking(smtc::read_smtc_state)
        .await
        .ok()
        .flatten();

    if let Some(st) = smtc_state {
        return Ok(st);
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
    // 1. Route directly to official Spotify Soloist when running & paired
    if state.soloist.is_paired().await {
        match action.as_str() {
            "toggle" => {
                let snap = state.soloist.get_now_playing().await;
                if let Some(s) = snap {
                    if s.is_playing {
                        state.soloist.pause().await?;
                    } else {
                        state.soloist.play(None).await?;
                    }
                    return Ok(());
                }
            }
            "play" => {
                state.soloist.play(None).await?;
                return Ok(());
            }
            "pause" => {
                state.soloist.pause().await?;
                return Ok(());
            }
            "next" => {
                state.soloist.next().await?;
                return Ok(());
            }
            "previous" => {
                state.soloist.previous().await?;
                return Ok(());
            }
            "seek" => {
                if let Some(ms) = value_u64 {
                    state.soloist.seek(ms).await?;
                }
                return Ok(());
            }
            "volume" => {
                if let Some(vol) = value_u64 {
                    state.soloist.set_volume(vol as u8).await?;
                }
                return Ok(());
            }
            "shuffle" => {
                state
                    .soloist
                    .set_shuffle(value_bool.unwrap_or(false))
                    .await?;
                return Ok(());
            }
            "repeat" => {
                state
                    .soloist
                    .set_repeat(value_str.as_deref().unwrap_or("off"))
                    .await?;
                return Ok(());
            }
            _ => {}
        }
    }

    // 2. Route to Rustify's built-in Rust librespot audio engine if active
    if state.native_player.has_active_track().await {
        match action.as_str() {
            "toggle" => {
                let _ = state.native_player.toggle_play_pause().await?;
                return Ok(());
            }
            "play" => {
                state.native_player.play().await?;
                return Ok(());
            }
            "pause" => {
                state.native_player.pause().await?;
                return Ok(());
            }
            "next" => {
                let _ = state.native_player.next_track().await?;
                return Ok(());
            }
            "previous" => {
                let _ = state.native_player.previous_track().await?;
                return Ok(());
            }
            "seek" => {
                if let Some(ms) = value_u64 {
                    state.native_player.seek(ms).await?;
                }
                return Ok(());
            }
            "volume" => {
                if let Some(vol) = value_u64 {
                    state.native_player.set_volume(vol as u8).await?;
                }
                return Ok(());
            }
            "shuffle" => {
                state
                    .native_player
                    .set_shuffle(value_bool.unwrap_or(false))
                    .await;
                return Ok(());
            }
            "repeat" => {
                state
                    .native_player
                    .set_repeat(value_str.unwrap_or_else(|| "off".to_string()))
                    .await;
                return Ok(());
            }
            _ => {}
        }
    }

    let (connected, _, _, _) = state.spotify.status().await;

    if connected {
        // Auto-start playback of recent or liked tracks natively in Rustify when pressing Play
        if matches!(action.as_str(), "toggle" | "play") {
            let mut list = state.spotify.get_recently_played().await.unwrap_or_default();
            if list.is_empty() {
                list = state.spotify.get_liked_tracks().await.unwrap_or_default();
            }
            if let Some((first, rest)) = list.split_first() {
                if state.soloist.is_paired().await {
                    state.soloist.play(Some(&first.uri)).await?;
                    return Ok(());
                }
                if state.native_player.has_cached_credentials() {
                    state
                        .native_player
                        .play_track("", "", first.clone(), Some(rest.to_vec()))
                        .await?;
                    return Ok(());
                }
            }
            return Err("Elige una canción en Buscar o Tu Biblioteca para reproducir.".to_string());
        }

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
    state.native_player.disconnect().await;
    let tokens = state
        .spotify
        .start_oauth_pkce(client_id, client_secret, redirect_uri)
        .await?;

    // Warm up native Rust librespot audio engine immediately in background
    let player_clone = state.native_player.clone();
    let tok = tokens.access_token.clone();
    let cid = tokens.client_id.clone();
    tokio::spawn(async move {
        let _ = player_clone.ensure_connected(&tok, &cid).await;
    });

    Ok((
        tokens
            .user_display_name
            .unwrap_or_else(|| "Usuario de Spotify".to_string()),
        tokens.user_product,
    ))
}

#[tauri::command]
async fn spotify_logout(state: State<'_, AppState>) -> Result<(), String> {
    state.native_player.disconnect().await;
    state.native_player.clear_cache().await;
    state.spotify.logout().await
}

#[tauri::command]
async fn spotify_search(
    state: State<'_, AppState>,
    query: String,
) -> Result<SearchResults, String> {
    state.spotify.search(&query).await
}

#[tauri::command]
async fn spotify_get_playlists(state: State<'_, AppState>) -> Result<Vec<PlaylistSummary>, String> {
    state.spotify.get_playlists().await
}

#[tauri::command]
async fn spotify_get_playlist_tracks(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<Vec<TrackInfo>, String> {
    state.spotify.get_playlist_tracks(&playlist_id).await
}

#[tauri::command]
async fn spotify_get_liked_tracks(state: State<'_, AppState>) -> Result<Vec<TrackInfo>, String> {
    state.spotify.get_liked_tracks().await
}

#[tauri::command]
async fn spotify_get_recently_played(state: State<'_, AppState>) -> Result<Vec<TrackInfo>, String> {
    state.spotify.get_recently_played().await
}

#[tauri::command]
async fn spotify_get_top_tracks(state: State<'_, AppState>) -> Result<Vec<TrackInfo>, String> {
    state.spotify.get_top_tracks().await
}

#[tauri::command]
async fn spotify_get_queue(state: State<'_, AppState>) -> Result<QueueState, String> {
    if let Some(q) = state.soloist.get_queue().await {
        return Ok(q);
    }
    if state.native_player.has_active_track().await {
        return Ok(state.native_player.get_queue().await);
    }
    state.spotify.get_queue().await
}

#[tauri::command]
async fn spotify_add_to_queue(
    state: State<'_, AppState>,
    track: TrackInfo,
) -> Result<(), String> {
    if state.soloist.is_running().await {
        return state.soloist.add_to_queue(&track.uri).await;
    }
    if state.native_player.has_active_track().await {
        state.native_player.add_to_queue(track).await;
        return Ok(());
    }
    state.spotify.add_to_queue(&track.uri).await
}

#[tauri::command]
async fn spotify_get_devices(state: State<'_, AppState>) -> Result<Vec<ConnectDevice>, String> {
    state.spotify.get_devices().await
}

#[tauri::command]
async fn spotify_transfer_playback(
    state: State<'_, AppState>,
    device_id: String,
    play: bool,
) -> Result<(), String> {
    state.native_player.disconnect().await;
    state.spotify.transfer_playback(&device_id, play).await
}

#[tauri::command]
async fn spotify_play_track(
    state: State<'_, AppState>,
    track: TrackInfo,
    upcoming: Option<Vec<TrackInfo>>,
    context_uri: Option<String>,
) -> Result<String, String> {
    // 1. Prefer official Spotify Soloist headless receiver when running & paired
    if state.soloist.is_running().await {
        if state.soloist.is_paired().await || state.soloist.refresh_auth_state().await {
            // Just like Spotifast: preserve playlist/album context & selected offset via Connect device ID when available
            if let Some(ref ctx) = context_uri {
                if !ctx.is_empty() && track.uri.starts_with("spotify:track:") {
                    if let Some(dev) = state
                        .spotify
                        .find_device_by_name(soloist::SOLOIST_DEVICE_NAME)
                        .await
                    {
                        if state
                            .spotify
                            .play_uri_on_device(
                                Some(&dev.id),
                                Some(ctx.clone()),
                                Some(track.uri.clone()),
                            )
                            .await
                            .is_ok()
                        {
                            return Ok("soloist".to_string());
                        }
                    }
                }
            }

            let target_uri = context_uri
                .as_deref()
                .filter(|u| !u.is_empty() && !track.uri.starts_with("spotify:track:"))
                .unwrap_or(&track.uri);
            if state.soloist.play(Some(target_uri)).await.is_ok() {
                return Ok("soloist".to_string());
            }
            if target_uri != track.uri && !track.uri.is_empty() {
                if state.soloist.play(Some(&track.uri)).await.is_ok() {
                    return Ok("soloist".to_string());
                }
            }
        } else if !state.native_player.has_cached_credentials() {
            return Err(format!(
                "Soloist está esperando vinculación. Elige '{}' una sola vez en la lista de dispositivos de Spotify, o activa el Reproductor Integrado (1 clic) en Ajustes.",
                soloist::SOLOIST_DEVICE_NAME
            ));
        }
    }

    // 2. Built-in Rust librespot audio engine (zero Spotify Desktop needed!)
    let (connected, _, _, _) = state.spotify.status().await;
    if state.native_player.has_cached_credentials() || state.native_player.is_connected().await {
        if track.uri.starts_with("spotify:track:") {
            if state
                .native_player
                .play_track("", "", track.clone(), upcoming)
                .await
                .is_ok()
            {
                return Ok("native".to_string());
            }
        } else if connected {
            if let Some(ref ctx) = context_uri {
                if let Some(pl_id) = ctx.strip_prefix("spotify:playlist:") {
                    if let Ok(tracks) = state.spotify.get_playlist_tracks(pl_id).await {
                        if let Some((first, rest)) = tracks.split_first() {
                            if state
                                .native_player
                                .play_track("", "", first.clone(), Some(rest.to_vec()))
                                .await
                                .is_ok()
                            {
                                return Ok("native".to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    // 3. Fallback: try remote Spotify Connect Web API if another device is open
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

    Err(
        "No hay motor de audio activo. Activa el Reproductor Integrado en Rust (1 clic) o empareja Spotify Soloist en Ajustes."
            .to_string(),
    )
}

#[tauri::command]
async fn spotify_play_uri(
    state: State<'_, AppState>,
    context_uri: Option<String>,
    track_uri: Option<String>,
) -> Result<(), String> {
    state.spotify.play_uri(context_uri, track_uri).await
}

#[tauri::command]
async fn spotify_set_liked(
    state: State<'_, AppState>,
    track_id: String,
    liked: bool,
) -> Result<(), String> {
    state.spotify.set_track_liked(&track_id, liked).await
}

#[tauri::command]
async fn get_lyrics(
    artist: String,
    track: String,
    album: Option<String>,
    duration_ms: Option<u64>,
) -> Result<LyricsResponse, String> {
    lyrics::fetch_lyrics(&artist, &track, album.as_deref(), duration_ms).await
}

#[tauri::command]
async fn scan_local_music(state: State<'_, AppState>) -> Result<Vec<TrackInfo>, String> {
    let dirs = state
        .settings
        .read()
        .map_err(|e| e.to_string())?
        .local_music_dirs
        .clone();
    tokio::task::spawn_blocking(move || local_music::scan_local_tracks(&dirs))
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let settings = config::load_settings();
    let initial_soloist_key = settings.soloist_api_key.clone();
    let initial_soloist_exe = settings.soloist_exe_path.clone();
    let initial_engine = settings.playback_engine.clone();
    let media_state = MediaServerState::default();
    let app_state = AppState {
        settings: RwLock::new(settings),
        media_port: RwLock::new(0),
        media_state: media_state.clone(),
        spotify: Arc::new(SpotifyClient::new()),
        native_player: NativeAudioPlayer::new(),
        soloist: SoloistManager::new(),
        wallpapers_cache: RwLock::new(Vec::new()),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .setup(move |app| {
            let handle = app.handle().clone();
            let media_state_clone = media_state.clone();

            tauri::async_runtime::spawn(async move {
                if let Ok(port) = media_server::start_media_server(media_state_clone).await {
                    let st = handle.state::<AppState>();
                    if let Ok(mut p) = st.media_port.write() {
                        *p = port;
                    }
                    let _ = handle.emit("media-server-ready", port);
                }
            });

            let soloist_handle = app.handle().clone();
            let solo_key = initial_soloist_key.clone();
            let solo_exe = initial_soloist_exe.clone();
            let engine_pref = initial_engine.clone();
            tauri::async_runtime::spawn(async move {
                let st = soloist_handle.state::<AppState>();
                if engine_pref != "builtin" && !solo_key.trim().is_empty() {
                    let _ = st.soloist.start(&solo_key, &solo_exe).await;
                } else if st.native_player.has_cached_credentials() {
                    let _ = st.native_player.ensure_connected("", "").await;
                }
            });

            let watch_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut last_mod = wallpaper_engine::config_modified_time();
                loop {
                    tokio::time::sleep(std::time::Duration::from_millis(1600)).await;
                    let current = wallpaper_engine::config_modified_time();
                    if current != last_mod && current.is_some() {
                        last_mod = current;
                        let _ = watch_handle.emit("wallpaper-engine-changed", ());
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_info,
            save_app_settings,
            scan_wallpaper_engine,
            apply_wallpaper_to_desktop,
            get_now_playing,
            media_control,
            spotify_login,
            spotify_logout,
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
            spotify_connect_builtin_player,
            soloist_status,
            soloist_start,
            soloist_stop,
            soloist_activate,
            get_lyrics,
            scan_local_music,
            open_spotify_desktop,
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
    fn test_soloist_binary_discovery() {
        let found = soloist::discover_soloist_exe("");
        assert!(found.is_some(), "Expected soloist.exe to be auto-discovered on this system");
    }
}
