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

export interface LyricLine {
  time_ms: number;
  text: string;
}

export interface LyricsResponse {
  track_name: string;
  artist_name: string;
  synced: boolean;
  instrumental: boolean;
  lines: LyricLine[];
  plain_lyrics: string | null;
  source: string;
}

export interface BootstrapInfo {
  current_version: string;
  media_server_port: number;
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

export type NavTab =
  | "home"
  | "now"
  | "search"
  | "library"
  | "lyrics"
  | "equalizer"
  | "wallpaper"
  | "changelog"
  | "settings";
