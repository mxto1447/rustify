import { invoke } from "@tauri-apps/api/core";
import type {
  AlbumPage,
  AlbumSummary,
  AppSettings,
  ArtistPage,
  BootstrapInfo,
  ConnectDevice,
  EqProfile,
  HistoryEntry,
  LyricsResponse,
  NowPlayingState,
  PlaylistSummary,
  QueueState,
  RecentPlaylistEntry,
  ScrobbleStatus,
  SearchResults,
  SoloistStatus,
  TrackInfo,
  UnifiedLoginResult,
  UpdateStatusInfo,
  WallpaperEngineStatus,
  WallpaperItem,
  YtmHomeSection,
  YtmPlaylist,
  YtmSearchResults,
} from "./types";

export const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const DEMO_TRACKS: TrackInfo[] = [
  {
    id: "demo-1",
    uri: "spotify:track:demo1",
    title: "Midnight City",
    artist: "M83",
    album: "Hurry Up, We're Dreaming",
    duration_ms: 243000,
    cover_url: "https://picsum.photos/seed/rustify1/640/640",
    source: "spotify_api",
    local_path: null,
    explicit: false,
  },
  {
    id: "demo-2",
    uri: "spotify:track:demo2",
    title: "Starboy",
    artist: "The Weeknd, Daft Punk",
    album: "Starboy",
    duration_ms: 230000,
    cover_url: "https://picsum.photos/seed/rustify2/640/640",
    source: "spotify_api",
    local_path: null,
    explicit: true,
  },
  {
    id: "demo-3",
    uri: "spotify:track:demo3",
    title: "Veridis Quo",
    artist: "Daft Punk",
    album: "Discovery",
    duration_ms: 345000,
    cover_url: "https://picsum.photos/seed/rustify3/640/640",
    source: "spotify_api",
    local_path: null,
    explicit: false,
  },
  {
    id: "demo-4",
    uri: "spotify:track:demo4",
    title: "Resonance",
    artist: "HOME",
    album: "Odyssey",
    duration_ms: 212000,
    cover_url: "https://picsum.photos/seed/rustify4/640/640",
    source: "spotify_api",
    local_path: null,
    explicit: false,
  },
];

const DEMO_PLAYLISTS: PlaylistSummary[] = [
  {
    id: "pl-1",
    uri: "spotify:playlist:pl1",
    name: "Rust Night Coding",
    description: "Synthwave & electronic focus",
    cover_url: "https://picsum.photos/seed/rustpl1/400/400",
    track_count: 48,
    owner: "jhsl337_",
  },
  {
    id: "pl-2",
    uri: "spotify:playlist:pl2",
    name: "Late Night Vibes",
    description: "Ambient & electronic classics",
    cover_url: "https://picsum.photos/seed/rustpl2/400/400",
    track_count: 72,
    owner: "jhsl337_",
  },
  {
    id: "pl-3",
    uri: "spotify:playlist:pl3",
    name: "Favoritas 2026",
    description: "Tus canciones más escuchadas",
    cover_url: "https://picsum.photos/seed/rustpl3/400/400",
    track_count: 115,
    owner: "jhsl337_",
  },
  {
    id: "pl-4",
    uri: "spotify:playlist:pl4",
    name: "Lo-Fi & Chill",
    description: "Instrumental beats",
    cover_url: "https://picsum.photos/seed/rustpl4/400/400",
    track_count: 64,
    owner: "Spotify",
  },
];

let previewConnected = typeof window !== "undefined" && window.location.search.includes("preview=app");
let mediaServerToken = "";

export function setMediaServerToken(token: string): void {
  mediaServerToken = token || "";
}

export function getMediaServerToken(): string {
  return mediaServerToken;
}

async function safeInvoke<T>(cmd: string, args?: Record<string, unknown>, fallback?: () => T): Promise<T> {
  if (isTauriRuntime()) {
    return invoke<T>(cmd, args);
  }
  if (fallback) {
    return fallback();
  }
  return undefined as unknown as T;
}

export const api = {
  getBootstrapInfo: () =>
    safeInvoke<BootstrapInfo>("get_bootstrap_info", undefined, () => ({
      current_version: "1.4.0",
      media_server_port: 0,
      media_server_token: "",
      settings: {
        wallpaper: {
          mode: "ambient_glass",
          selected_wallpaper_id: null,
          custom_file_path: null,
          custom_file_kind: null,
          prefer_live_capture_for_scenes: true,
          blur_px: 18,
          dim_opacity: 0.48,
          ambient_tint: 0.35,
          subtle_motion: true,
          monitor_index: 0,
        },
        spotify_client_id: "",
        spotify_client_secret: "",
        spotify_redirect_uri: "http://127.0.0.1:5173/callback",
        soloist_api_key: "",
        soloist_exe_path: "",
        playback_engine: previewConnected ? "builtin" : "",
        local_music_dirs: [],
        eq_enabled: false,
        eq_preset: "Flat",
        eq_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        visualizer_style: "bars",
        sidebar_collapsed: false,
        theme_preset: "adaptive",
        adaptive_theme: true,
        lyrics_romanization: true,
        open_at_login: false,
        discord_rpc_enabled: false,
        discord_client_id: "1336795384136278046",
        discord_show_album: true,
        discord_small_badge: "source",
        lastfm_api_key: "",
        lastfm_api_secret: "",
        lastfm_session_key: "",
        lastfm_username: "",
        listenbrainz_token: "",
        maloja_url: "",
        maloja_api_key: "",
        minimize_to_tray: true,
        ytm_auto_radio: true,
      },
      spotify_connected: previewConnected,
      spotify_user: previewConnected ? "jhsl337_" : null,
      spotify_product: previewConnected ? "premium" : null,
      oauth_redirect_uri: "http://127.0.0.1:5173/callback",
      needs_streaming_reauth: false,
      builtin_ready: previewConnected,
      soloist_status: {
        installed: true,
        running: false,
        paired: false,
        is_active: false,
        device_name: "Rustify Soloist",
        exe_path: "C:\\Users\\WinterOS\\AppData\\Local\\soloist\\soloist.exe",
        ws_port: null,
        stream_quality: null,
        last_error: null,
      },
    })),
  saveSettings: (settings: AppSettings) =>
    safeInvoke<void>("save_app_settings", { settings }),
  setUiVisibility: (visible: boolean) =>
    safeInvoke<void>("set_ui_visibility", { visible }),
  scanWallpaperEngine: () =>
    safeInvoke<[WallpaperEngineStatus, WallpaperItem[]]>(
      "scan_wallpaper_engine",
      undefined,
      () => [
        {
          installed: true,
          running: true,
          install_dir: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\wallpaper_engine",
          exe_path: null,
          active_profile: "Config",
          active_wallpaper: null,
          active_monitors: [],
          total_wallpapers: 115,
          live_capture_available: true,
        },
        [],
      ]
    ),
  applyWallpaperToDesktop: (filePath: string, monitorIndex?: number) =>
    safeInvoke<void>("apply_wallpaper_to_desktop", {
      filePath,
      monitorIndex: monitorIndex ?? null,
    }),
  getNowPlaying: () =>
    safeInvoke<NowPlayingState>("get_now_playing", undefined, () => ({
      is_playing: previewConnected,
      source: previewConnected ? "spotify_api" : "none",
      track: previewConnected ? DEMO_TRACKS[0] : null,
      progress_ms: previewConnected ? 74000 : 0,
      duration_ms: previewConnected ? 243000 : 0,
      volume_percent: 82,
      shuffle: true,
      repeat_mode: "context",
      is_liked: true,
      device_name: previewConnected ? "Rustify (Audio Nativo Rust)" : null,
      accent_color: { r: 224, g: 90, b: 54 },
      smtc_app_name: null,
    })),
  mediaControl: (
    action: string,
    opts?: { valueU64?: number; valueBool?: boolean; valueStr?: string }
  ) =>
    safeInvoke<void>("media_control", {
      action,
      valueU64: opts?.valueU64 ?? null,
      valueBool: opts?.valueBool ?? null,
      valueStr: opts?.valueStr ?? null,
    }),
  spotifyLogin: (clientId: string, clientSecret?: string, redirectUri?: string) =>
    safeInvoke<[string, string | null]>(
      "spotify_login",
      {
        clientId,
        clientSecret: clientSecret ?? null,
        redirectUri: redirectUri ?? null,
      },
      () => {
        previewConnected = true;
        return ["jhsl337_", "premium"];
      }
    ),
  spotifyRefreshSession: () =>
    safeInvoke<[boolean, string | null, string | null]>(
      "spotify_refresh_session",
      undefined,
      () => [previewConnected, previewConnected ? "jhsl337_" : null, previewConnected ? "premium" : null]
    ),
  spotifyLoginWithRefreshToken: (
    clientId: string,
    refreshToken: string,
    clientSecret?: string
  ) =>
    safeInvoke<[boolean, string | null, string | null]>(
      "spotify_login_with_refresh_token",
      {
        clientId,
        refreshToken,
        clientSecret: clientSecret ?? null,
      },
      () => {
        previewConnected = true;
        return [true, "jhsl337_", "premium"];
      }
    ),
  unifiedSpotifyLogin: (
    soloistApiKey: string,
    soloistExePath: string,
    clientId: string,
    clientSecret?: string,
    redirectUri?: string
  ) =>
    safeInvoke<UnifiedLoginResult>(
      "unified_spotify_login",
      {
        soloistApiKey,
        soloistExePath: soloistExePath || null,
        clientId,
        clientSecret: clientSecret ?? null,
        redirectUri: redirectUri ?? null,
      },
      () => {
        previewConnected = true;
        return {
          soloist_status: {
            installed: true,
            running: true,
            paired: true,
            is_active: true,
            device_name: "Rustify Soloist",
            exe_path: null,
            ws_port: 16286,
            stream_quality: "Lossless",
            last_error: null,
          },
          spotify_connected: Boolean(clientId.trim()),
          spotify_user: clientId.trim() ? "jhsl337_" : null,
          spotify_product: clientId.trim() ? "premium" : null,
          oauth_redirect_uri: redirectUri || "http://127.0.0.1:5173/callback",
        };
      }
    ),
  getChangelogAndUpdates: (online = false) =>
    safeInvoke<UpdateStatusInfo>(
      "get_changelog_and_updates",
      { online },
      () => ({
        current_version: "1.4.0",
        latest_version: "1.4.0",
        update_available: false,
        release_title: "Rustify v1.4.0",
        release_notes: "YouTube Music, funciones de Sonora en Rust y corrección de Soloist.",
        published_at: null,
        html_url: "https://github.com/mxto1447/rustify/releases",
        asset_name: "rustify.exe",
        asset_size_bytes: 0,
        changelog: [
          {
            version: "1.1.0",
            tag: "v1.1.0",
            title: "Rustify v1.1.0",
            published_at: null,
            body: "- Inicio de sesión doble en un solo paso (Soloist + Biblioteca).\n- Actualizador automático sin reinstalar.\n- Historial de versiones integrado y 0 % CPU en segundo plano.",
            html_url: "https://github.com/mxto1447/rustify/releases/tag/v1.1.0",
            is_current: true,
          },
        ],
      })
    ),
  installAppUpdate: () => safeInvoke<void>("install_app_update"),
  spotifyLogout: () =>
    safeInvoke<void>("spotify_logout", undefined, () => {
      previewConnected = false;
    }),
  spotifySearch: (query: string) =>
    safeInvoke<SearchResults>("spotify_search", { query }, () => ({
      tracks: DEMO_TRACKS.filter(
        (t) =>
          t.title.toLowerCase().includes(query.toLowerCase()) ||
          t.artist.toLowerCase().includes(query.toLowerCase())
      ),
      playlists: DEMO_PLAYLISTS,
    })),
  spotifyGetPlaylists: () =>
    safeInvoke<PlaylistSummary[]>("spotify_get_playlists", undefined, () => DEMO_PLAYLISTS),
  spotifyGetPlaylistTracks: (playlistId: string) =>
    safeInvoke<TrackInfo[]>("spotify_get_playlist_tracks", { playlistId }, () => DEMO_TRACKS),
  spotifyGetLikedTracks: () =>
    safeInvoke<TrackInfo[]>("spotify_get_liked_tracks", undefined, () => DEMO_TRACKS),
  spotifyGetRecentlyPlayed: () =>
    safeInvoke<TrackInfo[]>("spotify_get_recently_played", undefined, () => DEMO_TRACKS),
  spotifyGetTopTracks: () =>
    safeInvoke<TrackInfo[]>("spotify_get_top_tracks", undefined, () => DEMO_TRACKS),
  spotifyGetQueue: () =>
    safeInvoke<QueueState>("spotify_get_queue", undefined, () => ({
      currently_playing: DEMO_TRACKS[0],
      queue: DEMO_TRACKS.slice(1),
    })),
  spotifyAddToQueue: (track: TrackInfo) =>
    safeInvoke<void>("spotify_add_to_queue", { track }),
  spotifyGetDevices: () =>
    safeInvoke<ConnectDevice[]>("spotify_get_devices", undefined, () => []),
  spotifyTransferPlayback: (deviceId: string, play = true) =>
    safeInvoke<void>("spotify_transfer_playback", { deviceId, play }),
  spotifyPlayTrack: (
    track: TrackInfo,
    upcoming?: TrackInfo[] | null,
    contextUri?: string | null
  ) =>
    safeInvoke<string>(
      "spotify_play_track",
      {
        track,
        upcoming: upcoming ?? null,
        contextUri: contextUri ?? null,
      },
      () => "native"
    ),
  spotifyPlayUri: (contextUri?: string | null, trackUri?: string | null) =>
    safeInvoke<void>("spotify_play_uri", {
      contextUri: contextUri ?? null,
      trackUri: trackUri ?? null,
    }),
  spotifySetLiked: (trackId: string, liked: boolean) =>
    safeInvoke<void>("spotify_set_liked", { trackId, liked }),
  soloistStatus: () =>
    safeInvoke<SoloistStatus>("soloist_status", undefined, () => ({
      installed: true,
      running: false,
      paired: false,
      is_active: false,
      device_name: "Rustify Soloist",
      exe_path: "C:\\Users\\WinterOS\\AppData\\Local\\soloist\\soloist.exe",
      ws_port: null,
      stream_quality: null,
      last_error: null,
    })),
  soloistStart: (apiKey: string, exePath?: string) =>
    safeInvoke<SoloistStatus>(
      "soloist_start",
      {
        apiKey,
        exePath: exePath ?? null,
      },
      () => ({
        installed: true,
        running: true,
        paired: true,
        is_active: true,
        device_name: "Rustify Soloist",
        exe_path: "C:\\Users\\WinterOS\\AppData\\Local\\soloist\\soloist.exe",
        ws_port: 16286,
        stream_quality: "FLAC Lossless · 44.1 kHz",
        last_error: null,
      })
    ),
  soloistStop: () =>
    safeInvoke<SoloistStatus>("soloist_stop", undefined, () => ({
      installed: true,
      running: false,
      paired: false,
      is_active: false,
      device_name: "Rustify Soloist",
      exe_path: null,
      ws_port: null,
      stream_quality: null,
      last_error: null,
    })),
  soloistActivate: () =>
    safeInvoke<SoloistStatus>("soloist_activate", undefined, () => ({
      installed: true,
      running: true,
      paired: true,
      is_active: true,
      device_name: "Rustify Soloist",
      exe_path: null,
      ws_port: 16286,
      stream_quality: "FLAC Lossless · 44.1 kHz",
      last_error: null,
    })),
  getLyrics: (
    artist: string,
    track: string,
    album?: string | null,
    durationMs?: number | null
  ) =>
    safeInvoke<LyricsResponse>(
      "get_lyrics",
      {
        artist,
        track,
        album: album ?? null,
        durationMs: durationMs ?? null,
      },
      () => ({
        track_name: track,
        artist_name: artist,
        synced: true,
        instrumental: false,
        source: "LRCLIB",
        plain_lyrics: null,
        lines: [
          { time_ms: 12000, text: "Waiting in a car" },
          { time_ms: 18000, text: "Waiting for a ride in the dark" },
          { time_ms: 68000, text: "The night city grows" },
          { time_ms: 73000, text: "Look and see her eyes, they glow" },
          { time_ms: 82000, text: "Waiting in a car" },
          { time_ms: 89000, text: "Waiting for a ride in the dark" },
          { time_ms: 96000, text: "Drinking in the lounge" },
          { time_ms: 103000, text: "Following the neon signs" },
        ],
      })
    ),
  scanLocalMusic: () => safeInvoke<TrackInfo[]>("scan_local_music", undefined, () => []),
  openSpotifyDesktop: () => safeInvoke<void>("open_spotify_desktop"),
  spotifyGetArtistPage: (artistId: string) =>
    safeInvoke<ArtistPage>("spotify_get_artist_page", { artistId }),
  spotifyGetAlbumPage: (albumId: string) =>
    safeInvoke<AlbumPage>("spotify_get_album_page", { albumId }),
  spotifyGetNewReleases: () =>
    safeInvoke<AlbumSummary[]>("spotify_get_new_releases", undefined, () => []),
  spotifyGetRadio: (seedTrackId: string, artistId: string | null | undefined, artistName: string) =>
    safeInvoke<TrackInfo[]>(
      "spotify_get_radio",
      { seedTrackId, artistId: artistId ?? null, artistName },
      () => []
    ),
  ytmSearch: (query: string) =>
    safeInvoke<YtmSearchResults>("ytm_search", { query }, () => ({
      tracks: [],
      artists: [],
      albums: [],
    })),
  ytmGetHome: () => safeInvoke<YtmHomeSection[]>("ytm_get_home", undefined, () => []),
  ytmGetArtistPage: (browseId: string) =>
    safeInvoke<ArtistPage>("ytm_get_artist_page", { browseId }),
  ytmGetAlbumPage: (browseId: string) =>
    safeInvoke<AlbumPage>("ytm_get_album_page", { browseId }),
  ytmGetRadio: (videoId: string) =>
    safeInvoke<TrackInfo[]>("ytm_get_radio", { videoId }, () => []),
  ytmListPlaylists: () =>
    safeInvoke<YtmPlaylist[]>("ytm_list_playlists", undefined, () => []),
  ytmCreatePlaylist: (
    name: string,
    description = "",
    initialTracks: TrackInfo[] = []
  ) =>
    safeInvoke<YtmPlaylist>("ytm_create_playlist", {
      name,
      description,
      initialTracks,
    }),
  ytmRenamePlaylist: (playlistId: string, name: string, description = "") =>
    safeInvoke<YtmPlaylist>("ytm_rename_playlist", {
      playlistId,
      name,
      description,
    }),
  ytmDeletePlaylist: (playlistId: string) =>
    safeInvoke<void>("ytm_delete_playlist", { playlistId }),
  ytmAddTrackToPlaylist: (playlistId: string, track: TrackInfo) =>
    safeInvoke<YtmPlaylist>("ytm_add_track_to_playlist", { playlistId, track }),
  ytmRemoveTrackFromPlaylist: (playlistId: string, trackId: string) =>
    safeInvoke<YtmPlaylist>("ytm_remove_track_from_playlist", {
      playlistId,
      trackId,
    }),
  ytmReorderPlaylistTrack: (
    playlistId: string,
    fromIndex: number,
    toIndex: number
  ) =>
    safeInvoke<YtmPlaylist>("ytm_reorder_playlist_track", {
      playlistId,
      fromIndex,
      toIndex,
    }),
  ytmMarkPlaylistPlayed: (playlistId: string) =>
    safeInvoke<YtmPlaylist | null>("ytm_mark_playlist_played", { playlistId }),
  getRecentPlaylists: () =>
    safeInvoke<RecentPlaylistEntry[]>("get_recent_playlists", undefined, () => []),
  recordRecentPlaylist: (entry: RecentPlaylistEntry) =>
    safeInvoke<RecentPlaylistEntry[]>("record_recent_playlist", { entry }, () => []),
  getListeningHistory: () =>
    safeInvoke<HistoryEntry[]>("get_listening_history", undefined, () => []),
  clearListeningHistory: () => safeInvoke<void>("clear_listening_history"),
  reportPlaybackActivity: (
    track: TrackInfo | null,
    isPlaying: boolean,
    progressMs: number,
    durationMs: number
  ) =>
    safeInvoke<void>("report_playback_activity", {
      track,
      isPlaying,
      progressMs,
      durationMs,
    }),
  scrobbleStatus: () =>
    safeInvoke<ScrobbleStatus>("scrobble_status", undefined, () => ({
      lastfm_connected: false,
      lastfm_user: null,
      listenbrainz_configured: false,
      maloja_configured: false,
      last_scrobble: null,
    })),
  lastfmBeginAuth: (apiKey: string, apiSecret: string) =>
    safeInvoke<[string, string]>("lastfm_begin_auth", { apiKey, apiSecret }),
  lastfmCompleteAuth: (apiKey: string, apiSecret: string, token: string) =>
    safeInvoke<[string, string]>("lastfm_complete_auth", { apiKey, apiSecret, token }),
  listEqProfiles: () => safeInvoke<EqProfile[]>("list_eq_profiles", undefined, () => []),
  saveEqProfile: (profile: EqProfile) => safeInvoke<void>("save_eq_profile", { profile }),
  deleteEqProfile: (name: string) => safeInvoke<void>("delete_eq_profile", { name }),
  getAutostartEnabled: () => safeInvoke<boolean>("get_autostart_enabled", undefined, () => false),
  setAutostartEnabled: (enabled: boolean) =>
    safeInvoke<void>("set_autostart_enabled", { enabled }),
};

export function ytmStreamUrl(port: number, videoId: string, token = mediaServerToken): string {
  if (!port || !videoId) return "";
  const base = `http://127.0.0.1:${port}/ytm-stream/${encodeURIComponent(videoId)}`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export function mediaFileUrl(
  port: number,
  absPath: string | null | undefined,
  token = mediaServerToken
): string {
  if (!port || !absPath) return "";
  const base = `http://127.0.0.1:${port}/file?path=${encodeURIComponent(absPath)}`;
  return token ? `${base}&token=${encodeURIComponent(token)}` : base;
}

export function webWallpaperUrl(port: number, item: WallpaperItem): string {
  if (!port) return "";
  const normalizedFolder = item.folder_path.replace(/\\/g, "/").replace(/\/+$/, "");
  const normalizedFile = item.file_path.replace(/\\/g, "/");
  let rel = normalizedFile.startsWith(normalizedFolder)
    ? normalizedFile.slice(normalizedFolder.length).replace(/^\/+/, "")
    : "index.html";
  if (!rel) rel = "index.html";
  return `http://127.0.0.1:${port}/web-wallpaper/${encodeURIComponent(item.id)}/${rel}`;
}

export function liveWallpaperFrameUrl(
  port: number,
  nonce: number,
  blurPx = 14,
  etag?: string | null,
  token = mediaServerToken
): string {
  if (!port) return "";
  let base = `http://127.0.0.1:${port}/live-wallpaper/frame?t=${nonce}&blur=${Math.round(blurPx)}`;
  if (etag) base += `&etag=${encodeURIComponent(etag)}`;
  if (token) base += `&token=${encodeURIComponent(token)}`;
  return base;
}

export function formatMs(ms: number): string {
  if (!ms || ms < 0) return "0:00";
  const totalSecs = Math.floor(ms / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
