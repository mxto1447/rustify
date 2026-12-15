export type BackgroundMode =
  | "sync_wallpaper_engine"
  | "independent_wallpaper"
  | "custom_file"
  | "ambient_glass";

export interface WallpaperItem {
  id: string;
  title: string;
  wallpaper_type: string; // "scene" | "video" | "web" | "application" | "other"
  folder_path: string;
  file_path: string;
  preview_path: string | null;
  animated_preview_path: string | null;
  tags: string[];
  description: string;
  scheme_color: string | null;
  is_workshop: boolean;
  is_active: boolean;
}

export interface MonitorWallpaper {
  monitor_id: string;
  file_path: string;
  wallpaper: WallpaperItem | null;
}

export interface WallpaperEngineStatus {
  installed: boolean;
  running: boolean;
  install_dir: string | null;
  exe_path: string | null;
  active_profile: string | null;
  active_wallpaper: WallpaperItem | null;
  active_monitors: MonitorWallpaper[];
  total_wallpapers: number;
  live_capture_available: boolean;
}

export interface WallpaperSettings {
  mode: BackgroundMode;
  selected_wallpaper_id: string | null;
  custom_file_path: string | null;
  custom_file_kind: string | null;
  prefer_live_capture_for_scenes: boolean;
  blur_px: number;
  dim_opacity: number;
  ambient_tint: number;
  subtle_motion: boolean;
  monitor_index: number;
}

export interface SoloistStatus {
  installed: boolean;
  running: boolean;
  paired: boolean;
  is_active: boolean;
  device_name: string;
  exe_path: string | null;
  ws_port: number | null;
  stream_quality: string | null;
  last_error: string | null;
}

export interface AppSettings {
  wallpaper: WallpaperSettings;
  spotify_client_id: string;
  spotify_client_secret: string;
  spotify_redirect_uri: string;
  soloist_api_key: string;
  soloist_exe_path: string;
  playback_engine: string;
  local_music_dirs: string[];
  eq_enabled: boolean;
  eq_preset: string;
  eq_bands: number[];
  visualizer_style: "bars" | "wave" | "halo" | "off";
  sidebar_collapsed: boolean;
  theme_preset: "adaptive" | "midnight" | "oled" | "nord" | "rose" | "emerald" | string;
  adaptive_theme: boolean;
  lyrics_romanization: boolean;
  open_at_login: boolean;
  discord_rpc_enabled: boolean;
  discord_client_id: string;
  discord_show_album: boolean;
  discord_small_badge: "source" | "rustify" | "none" | string;
  lastfm_api_key: string;
  lastfm_api_secret: string;
  lastfm_session_key: string;
  lastfm_username: string;
  listenbrainz_token: string;
  maloja_url: string;
  maloja_api_key: string;
  minimize_to_tray: boolean;
  ytm_auto_radio: boolean;
  smart_spotify_bridge: boolean;
  crossfade_secs: number;
  normalize_volume: boolean;
  bass_boost_db: number;
  stereo_pan: number;
  lyrics_offset_ms: number;
  lyrics_font_scale: number;
  subsonic_url?: string;
  subsonic_user?: string;
  subsonic_password?: string;
  jellyfin_url?: string;
  jellyfin_api_key?: string;
  jellyfin_user_id?: string;
  librefm_username?: string;
  librefm_session_key?: string;
  lyrics_translate_lang?: string;
  ollama_url?: string;
  ollama_model?: string;
  obs_export_enabled?: boolean;
  webhook_url?: string;
  custom_css?: string;
  font_family?: string;
  ui_language?: string;
  parametric_eq_enabled?: boolean;
  parametric_bands?: ParametricBand[];
}

export interface ParametricBand {
  id: string;
  frequency: number;
  gain: number;
  q: number;
  filter_type: "peaking" | "lowshelf" | "highshelf" | "lowpass" | "highpass";
  enabled: boolean;
}

export interface RadioStation {
  id: string;
  name: string;
  stream_url: string;
  favicon: string | null;
  country: string;
  tags: string;
  codec: string;
  bitrate: number;
  votes: number;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  kind: "theme_css" | "webhook" | "obs_overlay" | "radio_pack" | string;
  enabled: boolean;
  custom_css?: string | null;
  webhook_url?: string | null;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface TrackInfo {
  id: string;
  uri: string;
  title: string;
  artist: string;
  album: string;
  duration_ms: number;
  cover_url: string | null;
  source: string;
  local_path: string | null;
  explicit: boolean;
  artist_id?: string | null;
  album_id?: string | null;
}

export interface NowPlayingState {
  is_playing: boolean;
  source: string;
  track: TrackInfo | null;
  progress_ms: number;
  duration_ms: number;
  volume_percent: number;
  shuffle: boolean;
  repeat_mode: "off" | "context" | "track" | string;
  is_liked: boolean;
  device_name: string | null;
  accent_color: RgbColor;
  smtc_app_name: string | null;
}

export interface PlaylistSummary {
  id: string;
  uri: string;
  name: string;
  description: string;
  cover_url: string | null;
  track_count: number;
  owner: string;
}

export interface SearchResults {
  tracks: TrackInfo[];
  playlists: PlaylistSummary[];
}

export interface ConnectDevice {
  id: string;
  name: string;
  device_type: string;
  is_active: boolean;
  volume_percent: number;
  is_restricted: boolean;
}

export interface QueueState {
  currently_playing: TrackInfo | null;
  queue: TrackInfo[];
}

export interface LyricWord {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface LyricLine {
  time_ms: number;
  text: string;
  end_ms?: number | null;
  words?: LyricWord[];
  romanized?: string | null;
}

export interface LyricsResponse {
  track_name: string;
  artist_name: string;
  synced: boolean;
  word_synced?: boolean;
  instrumental: boolean;
  lines: LyricLine[];
  plain_lyrics: string | null;
  source: string;
}

export interface BootstrapInfo {
  current_version: string;
  media_server_port: number;
  media_server_token: string;
  settings: AppSettings;
  spotify_connected: boolean;
  spotify_user: string | null;
  spotify_product: string | null;
  oauth_redirect_uri: string;
  needs_streaming_reauth: boolean;
  builtin_ready: boolean;
  soloist_status: SoloistStatus;
}

export interface UnifiedLoginResult {
  soloist_status: SoloistStatus;
  spotify_connected: boolean;
  spotify_user: string | null;
  spotify_product: string | null;
  oauth_redirect_uri: string;
}

export interface ChangelogEntry {
  version: string;
  tag: string;
  title: string;
  published_at: string | null;
  body: string;
  html_url: string | null;
  is_current: boolean;
}

export interface UpdateStatusInfo {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  release_title: string | null;
  release_notes: string | null;
  published_at: string | null;
  html_url: string | null;
  asset_name: string | null;
  asset_size_bytes: number;
  changelog: ChangelogEntry[];
}

export interface UpdateProgressEvent {
  stage: string;
  percent: number;
  message: string;
}

export interface AlbumSummary {
  id: string;
  uri: string;
  name: string;
  artist: string;
  artist_id?: string | null;
  cover_url: string | null;
  release_date: string | null;
  album_type: string;
  total_tracks: number;
  source: string;
}

export interface ArtistSummary {
  id: string;
  uri: string;
  name: string;
  image_url: string | null;
  followers: number | null;
  genres: string[];
  source: string;
}

export interface ArtistPage {
  artist: ArtistSummary;
  top_tracks: TrackInfo[];
  albums: AlbumSummary[];
  singles: AlbumSummary[];
  related_artists: ArtistSummary[];
}

export interface AlbumPage {
  album: AlbumSummary;
  label: string | null;
  copyrights: string[];
  tracks: TrackInfo[];
}

export interface HistoryEntry {
  track: TrackInfo;
  played_at_epoch: number;
}

export interface EqProfile {
  name: string;
  bands: number[];
}

export interface YtmHomeSection {
  title: string;
  tracks: TrackInfo[];
  albums: AlbumSummary[];
}

export interface YtmSearchResults {
  tracks: TrackInfo[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
}

export interface ScrobbleStatus {
  lastfm_connected: boolean;
  lastfm_user: string | null;
  listenbrainz_configured: boolean;
  maloja_configured: boolean;
  last_scrobble: string | null;
}

export interface YtmPlaylist {
  id: string;
  name: string;
  description: string;
  cover_url: string | null;
  created_at_epoch: number;
  updated_at_epoch: number;
  last_played_epoch: number | null;
  tracks: TrackInfo[];
}

export interface RecentPlaylistEntry {
  id: string;
  uri: string;
  name: string;
  subtitle: string;
  cover_url: string | null;
  track_count: number;
  source: "spotify_api" | "youtube" | string;
  played_at_epoch: number;
}

export interface M3uEntry {
  title: string;
  artist: string;
  duration_ms: number;
  raw_path: string;
}

export interface JamPermissions {
  allow_controls: boolean;
  allow_queue: boolean;
  allow_vote_skip: boolean;
}

export interface JamParticipant {
  id: string;
  name: string;
  joined_at_epoch: number;
  last_seen_epoch: number;
}

export interface JamReaction {
  id: string;
  emoji: string;
  sender: string;
  timestamp_epoch: number;
}

export interface JamStateSnapshot {
  active: boolean;
  host_name: string;
  room_code: string;
  lan_url: string;
  join_url: string;
  port: number;
  permissions: JamPermissions;
  now_playing: NowPlayingState | null;
  queue: TrackInfo[];
  current_lyric: string | null;
  participants: JamParticipant[];
  vote_skip_count: number;
  vote_skip_required: number;
  reactions: JamReaction[];
}

export interface RemoteJoinResponse {
  guest_id: string;
  state: JamStateSnapshot;
}

export type WindowMode = "full" | "mini" | "island";

export type NavTab =
  | "home"
  | "now"
  | "search"
  | "youtube"
  | "providers"
  | "library"
  | "jam"
  | "history"
  | "plugins"
  | "artist"
  | "album"
  | "lyrics"
  | "equalizer"
  | "wallpaper"
  | "changelog"
  | "settings";
