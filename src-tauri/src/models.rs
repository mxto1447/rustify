use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WallpaperItem {
    pub id: String,
    pub title: String,
    pub wallpaper_type: String, // "scene" | "video" | "web" | "application" | "other"
    pub folder_path: String,
    pub file_path: String,
    pub preview_path: Option<String>,
    pub animated_preview_path: Option<String>,
    pub tags: Vec<String>,
    pub description: String,
    pub scheme_color: Option<String>, // "#RRGGBB"
    pub is_workshop: bool,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WallpaperEngineStatus {
    pub installed: bool,
    pub running: bool,
    pub install_dir: Option<String>,
    pub exe_path: Option<String>,
    pub active_profile: Option<String>,
    pub active_wallpaper: Option<WallpaperItem>,
    pub active_monitors: Vec<MonitorWallpaper>,
    pub total_wallpapers: usize,
    pub live_capture_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonitorWallpaper {
    pub monitor_id: String,
    pub file_path: String,
    pub wallpaper: Option<WallpaperItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackgroundMode {
    SyncWallpaperEngine,
    IndependentWallpaper,
    CustomFile,
    AmbientGlass,
}

impl Default for BackgroundMode {
    fn default() -> Self {
        Self::SyncWallpaperEngine
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WallpaperSettings {
    pub mode: BackgroundMode,
    pub selected_wallpaper_id: Option<String>,
    pub custom_file_path: Option<String>,
    pub custom_file_kind: Option<String>, // "video" | "image"
    pub prefer_live_capture_for_scenes: bool,
    pub blur_px: f32,
    pub dim_opacity: f32,
    pub ambient_tint: f32,
    pub subtle_motion: bool,
    pub monitor_index: usize,
}

impl Default for WallpaperSettings {
    fn default() -> Self {
        Self {
            mode: BackgroundMode::SyncWallpaperEngine,
            selected_wallpaper_id: None,
            custom_file_path: None,
            custom_file_kind: None,
            prefer_live_capture_for_scenes: true,
            blur_px: 14.0,
            dim_opacity: 0.44,
            ambient_tint: 0.32,
            subtle_motion: true,
            monitor_index: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpotifyTokens {
    pub client_id: String,
    #[serde(default)]
    pub client_secret: String,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at_epoch: u64,
    pub user_display_name: Option<String>,
    pub user_product: Option<String>,
    #[serde(default)]
    pub has_streaming_scope: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SoloistStatus {
    pub installed: bool,
    pub running: bool,
    pub paired: bool,
    pub is_active: bool,
    pub device_name: String,
    pub exe_path: Option<String>,
    pub ws_port: Option<u16>,
    pub stream_quality: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub wallpaper: WallpaperSettings,
    pub spotify_client_id: String,
    #[serde(default)]
    pub spotify_client_secret: String,
    #[serde(default = "default_redirect_uri")]
    pub spotify_redirect_uri: String,
    #[serde(default)]
    pub soloist_api_key: String,
    #[serde(default)]
    pub soloist_exe_path: String,
    #[serde(default)]
    pub playback_engine: String, // "soloist" | "builtin" | ""
    pub local_music_dirs: Vec<String>,
    pub eq_enabled: bool,
    pub eq_preset: String,
    pub eq_bands: Vec<f32>,
    pub visualizer_style: String, // "bars" | "wave" | "halo" | "off"
    pub sidebar_collapsed: bool,
    #[serde(default = "default_theme_preset")]
    pub theme_preset: String, // "adaptive" | "midnight" | "oled" | "nord" | "rose" | "emerald"
    #[serde(default = "default_true")]
    pub adaptive_theme: bool,
    #[serde(default = "default_true")]
    pub lyrics_romanization: bool,
    #[serde(default)]
    pub open_at_login: bool,
    #[serde(default)]
    pub discord_rpc_enabled: bool,
    #[serde(default = "default_discord_client_id")]
    pub discord_client_id: String,
    #[serde(default = "default_true")]
    pub discord_show_album: bool,
    #[serde(default = "default_discord_small_badge")]
    pub discord_small_badge: String, // "source" | "rustify" | "none"
    #[serde(default)]
    pub lastfm_api_key: String,
    #[serde(default)]
    pub lastfm_api_secret: String,
    #[serde(default)]
    pub lastfm_session_key: String,
    #[serde(default)]
    pub lastfm_username: String,
    #[serde(default)]
    pub listenbrainz_token: String,
    #[serde(default)]
    pub maloja_url: String,
    #[serde(default)]
    pub maloja_api_key: String,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default = "default_true")]
    pub ytm_auto_radio: bool,
    #[serde(default = "default_true")]
    pub smart_spotify_bridge: bool,
    #[serde(default)]
    pub crossfade_secs: f32,
    #[serde(default)]
    pub normalize_volume: bool,
    #[serde(default)]
    pub bass_boost_db: f32,
    #[serde(default)]
    pub stereo_pan: f32,
    #[serde(default)]
    pub lyrics_offset_ms: i32,
    #[serde(default = "default_lyrics_font_scale")]
    pub lyrics_font_scale: f32,
    #[serde(default)]
    pub subsonic_url: String,
    #[serde(default)]
    pub subsonic_user: String,
    #[serde(default)]
    pub subsonic_password: String,
    #[serde(default)]
    pub jellyfin_url: String,
    #[serde(default)]
    pub jellyfin_api_key: String,
    #[serde(default)]
    pub jellyfin_user_id: String,
    #[serde(default)]
    pub librefm_username: String,
    #[serde(default)]
    pub librefm_session_key: String,
    #[serde(default)]
    pub lyrics_translate_lang: String,
    #[serde(default)]
    pub ollama_url: String,
    #[serde(default)]
    pub ollama_model: String,
    #[serde(default)]
    pub obs_export_enabled: bool,
    #[serde(default)]
    pub webhook_url: String,
    #[serde(default)]
    pub custom_css: String,
    #[serde(default)]
    pub font_family: String,
    #[serde(default)]
    pub ui_language: String,
    #[serde(default)]
    pub parametric_eq_enabled: bool,
    #[serde(default)]
    pub parametric_bands: Vec<ParametricBand>,
    // Mystify Native Engine & UI settings
    #[serde(default = "default_layout_mode")]
    pub layout_mode: String, // "liquid_glass" | "flat_mystify"
    #[serde(default = "default_glass_blur")]
    pub glass_blur: f32,
    #[serde(default = "default_glass_opacity")]
    pub glass_opacity: f32,
    #[serde(default = "default_audio_quality")]
    pub audio_quality: String, // "auto" | "lossless" | "very_high" | "high" | "normal" | "low"
    #[serde(default = "default_normalization_mode")]
    pub normalization_mode: String, // "normal" | "loud" | "quiet" | "off"
    #[serde(default = "default_true")]
    pub smart_crossfade: bool,
    #[serde(default = "default_shuffle_mode")]
    pub shuffle_mode: String, // "random" | "balanced" | "fresh" | "smart"
    #[serde(default)]
    pub keep_queue_on_switch: bool,
    #[serde(default)]
    pub eq_pro_mode: bool,
    #[serde(default = "default_eq_bands_12")]
    pub eq_bands_12: Vec<f32>,
    #[serde(default = "default_true")]
    pub eq_auto_preamp: bool,
    #[serde(default)]
    pub eq_preamp_db: f32,
    #[serde(default = "default_eq_effect")]
    pub eq_effect: String,
    #[serde(default)]
    pub pitch_semitones: f32,
    #[serde(default)]
    pub pitch_current_only: bool,
    #[serde(default)]
    pub audio_output_device: Option<String>,
    #[serde(default = "default_true")]
    pub sidebar_pinned: bool,
    #[serde(default = "default_library_view_mode")]
    pub library_view_mode: String,
    // Aeri YouTube Music & Listening settings
    #[serde(default = "default_true")]
    pub sponsorblock_enabled: bool,
    #[serde(default)]
    pub hide_explicit: bool,
    #[serde(default)]
    pub keep_screen_awake: bool,
    #[serde(default = "default_true")]
    pub preserve_pitch_on_speed: bool,
    #[serde(default)]
    pub skip_silence: bool,
    #[serde(default)]
    pub ytm_show_comments: bool,
}

fn default_layout_mode() -> String {
    "liquid_glass".to_string()
}
fn default_glass_blur() -> f32 {
    18.0
}
fn default_glass_opacity() -> f32 {
    0.72
}
fn default_audio_quality() -> String {
    "auto".to_string()
}
fn default_normalization_mode() -> String {
    "normal".to_string()
}
fn default_shuffle_mode() -> String {
    "random".to_string()
}
fn default_eq_bands_12() -> Vec<f32> {
    vec![0.0; 12]
}
fn default_eq_effect() -> String {
    "none".to_string()
}
fn default_library_view_mode() -> String {
    "list".to_string()
}

fn default_redirect_uri() -> String {
    crate::spotify_api::OAUTH_REDIRECT_URI.to_string()
}

fn default_theme_preset() -> String {
    "adaptive".to_string()
}

fn default_true() -> bool {
    true
}

fn default_discord_client_id() -> String {
    "1336795384136278046".to_string()
}

fn default_discord_small_badge() -> String {
    "source".to_string()
}

fn default_lyrics_font_scale() -> f32 {
    1.0
}

impl Default for AppSettings {
    fn default() -> Self {
        let mut dirs_vec = Vec::new();
        if let Some(audio_dir) = dirs::audio_dir() {
            if audio_dir.exists() {
                dirs_vec.push(audio_dir.to_string_lossy().to_string());
            }
        }
        Self {
            wallpaper: WallpaperSettings::default(),
            spotify_client_id: String::new(),
            spotify_client_secret: String::new(),
            spotify_redirect_uri: default_redirect_uri(),
            soloist_api_key: String::new(),
            soloist_exe_path: String::new(),
            playback_engine: String::new(),
            local_music_dirs: dirs_vec,
            eq_enabled: false,
            eq_preset: "Flat".to_string(),
            eq_bands: vec![0.0; 10],
            visualizer_style: "bars".to_string(),
            sidebar_collapsed: false,
            theme_preset: default_theme_preset(),
            adaptive_theme: true,
            lyrics_romanization: true,
            open_at_login: false,
            discord_rpc_enabled: false,
            discord_client_id: default_discord_client_id(),
            discord_show_album: true,
            discord_small_badge: default_discord_small_badge(),
            lastfm_api_key: String::new(),
            lastfm_api_secret: String::new(),
            lastfm_session_key: String::new(),
            lastfm_username: String::new(),
            listenbrainz_token: String::new(),
            maloja_url: String::new(),
            maloja_api_key: String::new(),
            minimize_to_tray: true,
            ytm_auto_radio: true,
            smart_spotify_bridge: true,
            crossfade_secs: 0.0,
            normalize_volume: false,
            bass_boost_db: 0.0,
            stereo_pan: 0.0,
            lyrics_offset_ms: 0,
            lyrics_font_scale: 1.0,
            subsonic_url: String::new(),
            subsonic_user: String::new(),
            subsonic_password: String::new(),
            jellyfin_url: String::new(),
            jellyfin_api_key: String::new(),
            jellyfin_user_id: String::new(),
            librefm_username: String::new(),
            librefm_session_key: String::new(),
            lyrics_translate_lang: String::new(),
            ollama_url: String::new(),
            ollama_model: "llama3.2".to_string(),
            obs_export_enabled: false,
            webhook_url: String::new(),
            custom_css: String::new(),
            font_family: "default".to_string(),
            ui_language: "es".to_string(),
            parametric_eq_enabled: false,
            parametric_bands: Vec::new(),
            layout_mode: default_layout_mode(),
            glass_blur: default_glass_blur(),
            glass_opacity: default_glass_opacity(),
            audio_quality: default_audio_quality(),
            normalization_mode: default_normalization_mode(),
            smart_crossfade: true,
            shuffle_mode: default_shuffle_mode(),
            keep_queue_on_switch: false,
            eq_pro_mode: false,
            eq_bands_12: default_eq_bands_12(),
            eq_auto_preamp: true,
            eq_preamp_db: 0.0,
            eq_effect: default_eq_effect(),
            pitch_semitones: 0.0,
            pitch_current_only: false,
            audio_output_device: None,
            sidebar_pinned: true,
            library_view_mode: default_library_view_mode(),
            sponsorblock_enabled: true,
            hide_explicit: false,
            keep_screen_awake: false,
            preserve_pitch_on_speed: true,
            skip_silence: false,
            ytm_show_comments: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RgbColor {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

impl Default for RgbColor {
    fn default() -> Self {
        Self {
            r: 59,
            g: 228,
            b: 119,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackInfo {
    pub id: String,
    pub uri: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    pub cover_url: Option<String>,
    pub source: String, // "spotify_api" | "smtc" | "local" | "youtube" | "demo"
    pub local_path: Option<String>,
    pub explicit: bool,
    #[serde(default)]
    pub artist_id: Option<String>,
    #[serde(default)]
    pub album_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NowPlayingState {
    pub is_playing: bool,
    pub source: String, // "spotify_api" | "smtc" | "local" | "none"
    pub track: Option<TrackInfo>,
    pub progress_ms: u64,
    pub duration_ms: u64,
    pub volume_percent: u8,
    pub shuffle: bool,
    pub repeat_mode: String, // "off" | "context" | "track"
    pub is_liked: bool,
    pub device_name: Option<String>,
    pub accent_color: RgbColor,
    pub smtc_app_name: Option<String>,
    #[serde(default)]
    pub format_label: Option<String>,
    #[serde(default)]
    pub sample_rate: u32,
    #[serde(default)]
    pub audio_loading: bool,
    #[serde(default)]
    pub can_undo: bool,
    #[serde(default)]
    pub shuffle_mode: Option<String>,
    #[serde(default)]
    pub ab_repeat_a_ms: Option<u64>,
    #[serde(default)]
    pub ab_repeat_b_ms: Option<u64>,
    #[serde(default)]
    pub engine_error: Option<String>,
}

impl Default for NowPlayingState {
    fn default() -> Self {
        Self {
            is_playing: false,
            source: "none".to_string(),
            track: None,
            progress_ms: 0,
            duration_ms: 0,
            volume_percent: 80,
            shuffle: false,
            repeat_mode: "off".to_string(),
            is_liked: false,
            device_name: None,
            accent_color: RgbColor::default(),
            smtc_app_name: None,
            format_label: None,
            sample_rate: 0,
            audio_loading: false,
            can_undo: false,
            shuffle_mode: Some("random".to_string()),
            ab_repeat_a_ms: None,
            ab_repeat_b_ms: None,
            engine_error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistSummary {
    pub id: String,
    pub uri: String,
    pub name: String,
    pub description: String,
    pub cover_url: Option<String>,
    pub track_count: u32,
    pub owner: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResults {
    pub tracks: Vec<TrackInfo>,
    pub playlists: Vec<PlaylistSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectDevice {
    pub id: String,
    pub name: String,
    pub device_type: String,
    pub is_active: bool,
    pub volume_percent: u8,
    pub is_restricted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueState {
    pub currently_playing: Option<TrackInfo>,
    pub queue: Vec<TrackInfo>,
    #[serde(default)]
    pub can_undo: bool,
    #[serde(default)]
    pub context_label: String,
    #[serde(default)]
    pub queued_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricWord {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricLine {
    pub time_ms: u64,
    pub text: String,
    #[serde(default)]
    pub end_ms: Option<u64>,
    #[serde(default)]
    pub words: Vec<LyricWord>,
    #[serde(default)]
    pub romanized: Option<String>,
    #[serde(default)]
    pub background_text: Option<String>,
    #[serde(default)]
    pub is_background: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricsResponse {
    pub track_name: String,
    pub artist_name: String,
    pub synced: bool,
    #[serde(default)]
    pub word_synced: bool,
    pub instrumental: bool,
    pub lines: Vec<LyricLine>,
    pub plain_lyrics: Option<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BootstrapInfo {
    pub current_version: String,
    pub media_server_port: u16,
    #[serde(default)]
    pub media_server_token: String,
    pub settings: AppSettings,
    pub spotify_connected: bool,
    pub spotify_user: Option<String>,
    pub spotify_product: Option<String>,
    pub oauth_redirect_uri: String,
    pub needs_streaming_reauth: bool,
    pub builtin_ready: bool,
    pub soloist_status: SoloistStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnifiedLoginResult {
    pub soloist_status: SoloistStatus,
    pub spotify_connected: bool,
    pub spotify_user: Option<String>,
    pub spotify_product: Option<String>,
    pub oauth_redirect_uri: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangelogEntry {
    pub version: String,
    pub tag: String,
    pub title: String,
    pub published_at: Option<String>,
    pub body: String,
    pub html_url: Option<String>,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateStatusInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_title: Option<String>,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
    pub html_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size_bytes: u64,
    pub changelog: Vec<ChangelogEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub percent: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlbumSummary {
    pub id: String,
    pub uri: String,
    pub name: String,
    pub artist: String,
    #[serde(default)]
    pub artist_id: Option<String>,
    pub cover_url: Option<String>,
    pub release_date: Option<String>,
    pub album_type: String,
    pub total_tracks: u32,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtistSummary {
    pub id: String,
    pub uri: String,
    pub name: String,
    pub image_url: Option<String>,
    pub followers: Option<u64>,
    #[serde(default)]
    pub genres: Vec<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtistPage {
    pub artist: ArtistSummary,
    pub top_tracks: Vec<TrackInfo>,
    pub albums: Vec<AlbumSummary>,
    pub singles: Vec<AlbumSummary>,
    pub related_artists: Vec<ArtistSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlbumPage {
    pub album: AlbumSummary,
    pub label: Option<String>,
    #[serde(default)]
    pub copyrights: Vec<String>,
    pub tracks: Vec<TrackInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub track: TrackInfo,
    pub played_at_epoch: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EqProfile {
    pub name: String,
    pub bands: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmHomeSection {
    pub title: String,
    pub tracks: Vec<TrackInfo>,
    pub albums: Vec<AlbumSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmSearchResults {
    pub tracks: Vec<TrackInfo>,
    pub artists: Vec<ArtistSummary>,
    pub albums: Vec<AlbumSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScrobbleStatus {
    pub lastfm_connected: bool,
    pub lastfm_user: Option<String>,
    #[serde(default)]
    pub librefm_connected: bool,
    #[serde(default)]
    pub librefm_user: Option<String>,
    pub listenbrainz_configured: bool,
    pub maloja_configured: bool,
    pub last_scrobble: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParametricBand {
    pub id: String,
    pub frequency: f32,
    pub gain: f32,
    pub q: f32,
    pub filter_type: String, // "peaking" | "lowshelf" | "highshelf" | "lowpass" | "highpass"
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RadioStation {
    pub id: String,
    pub name: String,
    pub stream_url: String,
    pub favicon: Option<String>,
    pub country: String,
    pub tags: String,
    pub codec: String,
    pub bitrate: u32,
    pub votes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub kind: String, // "theme_css" | "webhook" | "obs_overlay" | "radio_pack"
    pub enabled: bool,
    #[serde(default)]
    pub custom_css: Option<String>,
    #[serde(default)]
    pub webhook_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmPlaylist {
    pub id: String,
    pub name: String,
    pub description: String,
    pub cover_url: Option<String>,
    pub created_at_epoch: u64,
    pub updated_at_epoch: u64,
    pub last_played_epoch: Option<u64>,
    pub tracks: Vec<TrackInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentPlaylistEntry {
    pub id: String,
    pub uri: String,
    pub name: String,
    pub subtitle: String,
    pub cover_url: Option<String>,
    pub track_count: u32,
    pub source: String, // "spotify_api" | "youtube"
    pub played_at_epoch: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct M3uEntry {
    pub title: String,
    pub artist: String,
    pub duration_ms: u64,
    pub raw_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JamPermissions {
    pub allow_controls: bool,
    pub allow_queue: bool,
    pub allow_vote_skip: bool,
}

impl Default for JamPermissions {
    fn default() -> Self {
        Self {
            allow_controls: true,
            allow_queue: true,
            allow_vote_skip: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JamParticipant {
    pub id: String,
    pub name: String,
    pub joined_at_epoch: u64,
    pub last_seen_epoch: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JamReaction {
    pub id: String,
    pub emoji: String,
    pub sender: String,
    pub timestamp_epoch: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JamStateSnapshot {
    pub active: bool,
    pub host_name: String,
    pub room_code: String,
    pub lan_url: String,
    pub join_url: String,
    pub port: u16,
    pub permissions: JamPermissions,
    pub now_playing: Option<NowPlayingState>,
    pub queue: Vec<TrackInfo>,
    pub current_lyric: Option<String>,
    pub participants: Vec<JamParticipant>,
    pub vote_skip_count: usize,
    pub vote_skip_required: usize,
    pub reactions: Vec<JamReaction>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceLoginStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceLoginPollResult {
    pub status: String, // "pending" | "slow_down" | "approved" | "expired" | "denied"
    pub user_name: Option<String>,
    pub product: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MystifyHomeChip {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MystifyCard {
    pub uri: String,
    pub id: String,
    pub kind: String, // "album" | "playlist" | "artist" | "track" | "other"
    pub title: String,
    pub subtitle: String,
    pub cover_url: Option<String>,
    pub round: bool,
    pub track: Option<TrackInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MystifyHomeSection {
    pub uri: String,
    pub title: String,
    pub subtitle: String,
    pub cards: Vec<MystifyCard>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MystifyHomeData {
    pub greeting: String,
    pub chips: Vec<MystifyHomeChip>,
    pub sections: Vec<MystifyHomeSection>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MystifyLibraryItem {
    pub uri: String,
    pub id: String,
    pub kind: String, // "liked_songs" | "playlist" | "album" | "artist" | "show" | "folder" | "other"
    pub name: String,
    pub subtitle: String,
    pub cover_url: Option<String>,
    pub pinned: bool,
    pub count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioOutputDevice {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MystifyEngineStatus {
    pub connected: bool,
    pub user_name: Option<String>,
    pub username: Option<String>,
    pub product: Option<String>,
    pub avatar_url: Option<String>,
    pub audio_quality: String,
    pub format_label: Option<String>,
    pub audio_backend: String,
    pub dbrts_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SponsorBlockSegment {
    pub start_secs: f64,
    pub end_secs: f64,
    pub category: String,
    pub video_duration: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedMusicLink {
    pub kind: String, // "ytm_track" | "ytm_album" | "ytm_artist" | "spotify_track" | "spotify_album" | "spotify_artist" | "spotify_playlist" | "search_query"
    pub id: String,
    pub query: Option<String>,
    pub start_secs: Option<u32>,
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmMoodItem {
    pub title: String,
    pub params: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmMoodGroup {
    pub title: String,
    pub moods: Vec<YtmMoodItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmComment {
    pub author: String,
    pub avatar_url: Option<String>,
    pub text: String,
    pub likes: String,
    pub published: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmDownloadEntry {
    pub video_id: String,
    pub file_path: String,
    pub mime_type: String,
    pub codec_label: String,
    pub size_bytes: u64,
    pub downloaded_at_epoch: u64,
    pub track: TrackInfo,
}
