import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasSpotifySession } from "./session";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalSize, PhysicalSize } from "@tauri-apps/api/window";
import {
  api,
  isTauriRuntime,
  jellyfinStreamUrl,
  mediaFileUrl,
  radioStreamUrl,
  setMediaServerToken,
  subsonicStreamUrl,
  ytmStreamUrl,
} from "./api";
import { audioEngine } from "./audioEngine";
import { getPlaybackProgressMs, setPlaybackProgressMs } from "./playbackProgressStore";
import rustifyLogo from "./assets/rustify-logo.png";
import { AddToYtmPlaylistModal } from "./components/AddToYtmPlaylistModal";
import { AlbumView } from "./components/AlbumView";
import { AppleMusicFullscreen } from "./components/AppleMusicFullscreen";
import { ArtistView } from "./components/ArtistView";
import { BackgroundLayer } from "./components/BackgroundLayer";
import { ChangelogView } from "./components/ChangelogView";
import { CommandPalette } from "./components/CommandPalette";
import { CoverLightbox } from "./components/CoverLightbox";
import { DevicesModal } from "./components/DevicesModal";
import { EqualizerView } from "./components/EqualizerView";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { HistoryView } from "./components/HistoryView";
import { HomeView } from "./components/HomeView";
import { IslandWidgetView } from "./components/IslandWidgetView";
import { JamView } from "./components/JamView";
import { LibrarySection, LibraryView } from "./components/LibraryView";
import { LoginView } from "./components/LoginView";
import { LyricsView } from "./components/LyricsView";
import { MiniPlayerView } from "./components/MiniPlayerView";
import { NowPlayingView } from "./components/NowPlayingView";
import { PlayerDock } from "./components/PlayerDock";
import { PlaylistImportModal } from "./components/PlaylistImportModal";
import { PluginsView } from "./components/PluginsView";
import { ProvidersView } from "./components/ProvidersView";
import { QueueDrawer } from "./components/QueueDrawer";
import { SearchView } from "./components/SearchView";
import { SettingsView } from "./components/SettingsView";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { TrackContextMenu, type TrackContextMenuState } from "./components/TrackContextMenu";
import { WallpaperView } from "./components/WallpaperView";
import { WhatsNewView } from "./components/WhatsNewView";
import { YouTubeMusicView } from "./components/YouTubeMusicView";
import { findMystifyTheme } from "./themes";
import { Search as SearchIcon } from "lucide-react";
import type {
  AlbumSummary,
  AppSettings,
  ConnectDevice,
  JamStateSnapshot,
  LyricsResponse,
  MystifyEngineStatus,
  MystifyHomeData,
  MystifyLibraryItem,
  NavTab,
  NowPlayingState,
  PlaylistSummary,
  QueueState,
  RadioStation,
  RecentPlaylistEntry,
  SoloistStatus,
  TrackInfo,
  UpdateProgressEvent,
  UpdateStatusInfo,
  WallpaperEngineStatus,
  WallpaperItem,
  WallpaperSettings,
  WindowMode,
  YtmPlaylist,
} from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  wallpaper: {
    mode: "sync_wallpaper_engine",
    selected_wallpaper_id: null,
    custom_file_path: null,
    custom_file_kind: null,
    prefer_live_capture_for_scenes: true,
    blur_px: 14,
    dim_opacity: 0.44,
    ambient_tint: 0.32,
    subtle_motion: true,
    monitor_index: 0,
  },
  spotify_client_id: "",
  spotify_client_secret: "",
  spotify_redirect_uri: "http://127.0.0.1:5173/callback",
  soloist_api_key: "",
  soloist_exe_path: "",
  playback_engine: "",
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
  smart_spotify_bridge: true,
  crossfade_secs: 0,
  normalize_volume: false,
  bass_boost_db: 0,
  stereo_pan: 0,
  lyrics_offset_ms: 0,
  lyrics_font_scale: 1,
};

const DEFAULT_NOW_PLAYING: NowPlayingState = {
  is_playing: false,
  source: "none",
  track: null,
  progress_ms: 0,
  duration_ms: 0,
  volume_percent: 80,
  shuffle: false,
  repeat_mode: "off",
  is_liked: false,
  device_name: null,
  accent_color: { r: 29, g: 185, b: 84 },
  smtc_app_name: null,
};

export default function App() {
  const [mediaPort, setMediaPort] = useState(0);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [zenMode, setZenMode] = useState(false);
  const [appleFullscreen, setAppleFullscreen] = useState(false);
  const [bootstrapped, setBootstrapped] = useState(false);

  const [spotifyConnected, setSpotifyConnected] = useState(false);
  const [spotifyUser, setSpotifyUser] = useState<string | null>(null);
  const [spotifyProduct, setSpotifyProduct] = useState<string | null>(null);
  const [builtinReady, setBuiltinReady] = useState(false);
  const [redirectUri, setRedirectUri] = useState("http://127.0.0.1:5173/callback");
  const [soloistStatus, setSoloistStatus] = useState<SoloistStatus | null>(null);
  const [mystifyStatus, setMystifyStatus] = useState<MystifyEngineStatus | null>(null);
  const [mystifyHome, setMystifyHome] = useState<MystifyHomeData | null>(null);
  const [homeFacet, setHomeFacet] = useState<string>("");
  const [libraryItems, setLibraryItems] = useState<MystifyLibraryItem[]>([]);
  const [newReleases, setNewReleases] = useState<AlbumSummary[]>([]);
  const [newReleasesLoading, setNewReleasesLoading] = useState(false);
  const [navHistory, setNavHistory] = useState<NavTab[]>(["home"]);
  const [navIndex, setNavIndex] = useState(0);

  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [recentTracks, setRecentTracks] = useState<TrackInfo[]>([]);
  const [topTracks, setTopTracks] = useState<TrackInfo[]>([]);
  const [likedTracks, setLikedTracks] = useState<TrackInfo[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<PlaylistSummary | null>(null);
  const [librarySection, setLibrarySection] = useState<LibrarySection | null>(null);

  const [weStatus, setWeStatus] = useState<WallpaperEngineStatus | null>(null);
  const [wallpapers, setWallpapers] = useState<WallpaperItem[]>([]);
  const [weLoading, setWeLoading] = useState(false);

  const [nowPlaying, setNowPlaying] = useState<NowPlayingState>(DEFAULT_NOW_PLAYING);
  const [isVisible, setIsVisible] = useState(() =>
    typeof document !== "undefined" ? !document.hidden : true
  );
  const [isFocused, setIsFocused] = useState(() =>
    typeof document !== "undefined" ? document.hasFocus() : true
  );
  const isForeground = isVisible && isFocused;
  const lastSyncEpochRef = useRef<number>(Date.now());
  const lastBaseProgressRef = useRef<number>(0);

  const [currentVersion, setCurrentVersion] = useState("2.0.0");
  const [updateInfo, setUpdateInfo] = useState<UpdateStatusInfo>({
    current_version: "2.0.0",
    latest_version: "2.0.0",
    update_available: false,
    release_title: "Rustify v2.0.0",
    release_notes: null,
    published_at: null,
    html_url: "https://github.com/mxto1447/rustify/releases",
    asset_name: null,
    asset_size_bytes: 0,
    changelog: [],
  });
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);

  const [localTracks, setLocalTracks] = useState<TrackInfo[]>([]);
  const [localActiveTrack, setLocalActiveTrack] = useState<TrackInfo | null>(null);
  const [ytmQueue, setYtmQueue] = useState<TrackInfo[]>([]);
  const [ytmQueueMode, setYtmQueueMode] = useState<"radio" | "playlist" | "album">("radio");
  const [ytmRadioSeed, setYtmRadioSeed] = useState<TrackInfo | null>(null);
  const [ytmPlaylists, setYtmPlaylists] = useState<YtmPlaylist[]>([]);
  const [selectedYtmPlaylistId, setSelectedYtmPlaylistId] = useState<string | null>(null);
  const [recentPlaylists, setRecentPlaylists] = useState<RecentPlaylistEntry[]>([]);
  const [addToPlaylistTracks, setAddToPlaylistTracks] = useState<TrackInfo[]>([]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<TrackContextMenuState | null>(null);
  const [guestMode, setGuestMode] = useState(() => {
    try {
      return localStorage.getItem("rustify_guest_mode_v2") === "1";
    } catch {
      return false;
    }
  });
  const [jamStatus, setJamStatus] = useState<JamStateSnapshot>({
    active: false,
    host_name: "Rustify Host",
    room_code: "",
    lan_url: "",
    join_url: "",
    port: 0,
    permissions: { allow_controls: true, allow_queue: true, allow_vote_skip: true },
    now_playing: null,
    queue: [],
    current_lyric: null,
    participants: [],
    vote_skip_count: 0,
    vote_skip_required: 1,
    reactions: [],
  });
  const [floatingReactions, setFloatingReactions] = useState<
    { id: string; emoji: string; sender: string }[]
  >([]);
  const [localVolume, setLocalVolume] = useState(80);
  const ytmQueueModeRef = useRef(ytmQueueMode);
  ytmQueueModeRef.current = ytmQueueMode;
  const ytmRadioSeedRef = useRef<TrackInfo | null>(ytmRadioSeed);
  ytmRadioSeedRef.current = ytmRadioSeed;
  const ytmExtendingRef = useRef(false);
  const lastHomeRefreshRef = useRef(0);
  const [ytmFavorites, setYtmFavorites] = useState<TrackInfo[]>(() => {
    try {
      const raw = localStorage.getItem("rustify_ytm_favorites_v1");
      return raw ? (JSON.parse(raw) as TrackInfo[]) : [];
    } catch {
      return [];
    }
  });
  const ytmFavoriteIds = useMemo(() => new Set(ytmFavorites.map((t) => t.id)), [ytmFavorites]);
  const [sleepTimerMode, setSleepTimerMode] = useState<"off" | "countdown" | "end_of_track">("off");
  const [sleepTimerRemainingSec, setSleepTimerRemainingSec] = useState(0);
  const sleepTimerModeRef = useRef(sleepTimerMode);
  sleepTimerModeRef.current = sleepTimerMode;
  const preSleepVolumeRef = useRef(80);
  const [windowMode, setWindowMode] = useState<WindowMode>("full");
  const windowModeRef = useRef<WindowMode>(windowMode);
  windowModeRef.current = windowMode;
  const savedWindowSizeRef = useRef<PhysicalSize | null>(null);
  const restoreFullscreenOnFocusRef = useRef(false);
  const [selectedArtist, setSelectedArtist] = useState<{
    id: string;
    source: "spotify_api" | "youtube";
  } | null>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<{
    id: string;
    source: "spotify_api" | "youtube";
  } | null>(null);
  const [prevTab, setPrevTab] = useState<NavTab>("home");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [extSearchQuery, setExtSearchQuery] = useState("");
  const [coverLightbox, setCoverLightbox] = useState<{
    url: string;
    title: string;
    subtitle: string;
  } | null>(null);

  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const lastLyricsKeyRef = useRef("");

  const [queueOpen, setQueueOpen] = useState(false);
  const [queueLoading, setQueueLoading] = useState(false);
  const [queue, setQueue] = useState<QueueState>({ currently_playing: null, queue: [] });

  const [devicesOpen, setDevicesOpen] = useState(false);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [devices, setDevices] = useState<ConnectDevice[]>([]);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3400);
  }, []);

  const appleFullscreenRef = useRef(appleFullscreen);
  appleFullscreenRef.current = appleFullscreen;

  const toggleAppleFullscreen = useCallback(async (next?: boolean) => {
    const target = typeof next === "boolean" ? next : !appleFullscreenRef.current;
    restoreFullscreenOnFocusRef.current = false;
    setAppleFullscreen(target);
    if (isTauriRuntime()) {
      try {
        await getCurrentWindow().setFullscreen(target);
      } catch {
        // ignore
      }
    }
  }, []);

  const restoreFullscreenAfterRef = useRef(0);

  const handleMinimizeFromFullscreen = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      restoreFullscreenOnFocusRef.current = true;
      restoreFullscreenAfterRef.current = Date.now() + 1400;
      await api.minimizeMainWindow();
    } catch {
      try {
        const win = getCurrentWindow();
        await win.setFullscreen(false);
        await new Promise((r) => window.setTimeout(r, 90));
        await win.minimize();
      } catch {
        // ignore
      }
    }
  }, []);

  const toggleYtmFavorite = useCallback(
    (track: TrackInfo) => {
      setYtmFavorites((prev) => {
        const exists = prev.some((t) => t.id === track.id);
        const next = exists ? prev.filter((t) => t.id !== track.id) : [track, ...prev];
        try {
          localStorage.setItem("rustify_ytm_favorites_v1", JSON.stringify(next));
        } catch {
          // ignore
        }
        showToast(
          exists
            ? `Quitada de Favoritos de YouTube Music`
            : `Guardada en Favoritos de YouTube Music`
        );
        return next;
      });
    },
    [showToast]
  );

  const switchWindowMode = useCallback(async (target: WindowMode) => {
    setWindowMode(target);
    if (target !== "full") {
      setZenMode(false);
      setPaletteOpen(false);
      if (appleFullscreenRef.current) {
        restoreFullscreenOnFocusRef.current = false;
        setAppleFullscreen(false);
      }
    }
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    try {
      if (target !== "full") {
        if (windowModeRef.current === "full") {
          savedWindowSizeRef.current = await win.innerSize();
        }
        await win.setFullscreen(false);
        if (target === "island") {
          await win.setMinSize(new LogicalSize(320, 68));
          await win.setSize(new LogicalSize(390, 78));
        } else {
          await win.setMinSize(new LogicalSize(360, 140));
          await win.setSize(new LogicalSize(400, 156));
        }
        await win.setAlwaysOnTop(true);
      } else {
        await win.setAlwaysOnTop(false);
        await win.setMinSize(new LogicalSize(940, 640));
        if (savedWindowSizeRef.current) {
          await win.setSize(savedWindowSizeRef.current);
        } else {
          await win.setSize(new LogicalSize(1280, 820));
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleMiniPlayer = useCallback(
    async (next?: boolean) => {
      const target: WindowMode =
        typeof next === "boolean"
          ? next
            ? "mini"
            : "full"
          : windowModeRef.current === "mini"
            ? "full"
            : "mini";
      await switchWindowMode(target);
    },
    [switchWindowMode]
  );

  const toggleIslandWidget = useCallback(
    async (next?: boolean) => {
      const target: WindowMode =
        typeof next === "boolean"
          ? next
            ? "island"
            : "full"
          : windowModeRef.current === "island"
            ? "full"
            : "island";
      await switchWindowMode(target);
    },
    [switchWindowMode]
  );

  const persistSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    void api.saveSettings(next);
  }, []);

  const updateSettingsPatch = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next: AppSettings = { ...prev, ...patch };
      void api.saveSettings(next);
      return next;
    });
  }, []);

  // Aeri Smart Listening sync: preservePitch, skipSilence, Windows Keep Awake
  useEffect(() => {
    audioEngine.setPreservePitch(settings.preserve_pitch_on_speed !== false);
    audioEngine.setSkipSilence(Boolean(settings.skip_silence));
  }, [settings.preserve_pitch_on_speed, settings.skip_silence]);

  useEffect(() => {
    void api
      .aeriSetKeepAwake(nowPlaying.is_playing, Boolean(settings.keep_screen_awake))
      .catch(() => {});
  }, [nowPlaying.is_playing, settings.keep_screen_awake]);

  // Aeri SponsorBlock: auto-skip non-music intros/sponsors/skits on YouTube Music tracks
  useEffect(() => {
    const vid = nowPlaying.track?.id;
    const enabled = settings.sponsorblock_enabled !== false;
    if (!enabled || nowPlaying.source !== "youtube" || !vid || vid.length !== 11) {
      audioEngine.setSponsorBlockSegments([]);
      return;
    }
    let cancelled = false;
    void api
      .aeriSponsorBlockSegments(vid)
      .then((segs) => {
        if (cancelled) return;
        audioEngine.setSponsorBlockSegments(segs, (seg) => {
          const label =
            seg.category === "music_offtopic"
              ? "intro/outro no musical"
              : seg.category === "sponsor"
                ? "patrocinio"
                : "segmento omitible";
          showToast(`SponsorBlock: saltado ${label}`);
        });
      })
      .catch(() => {
        if (!cancelled) audioEngine.setSponsorBlockSegments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [nowPlaying.track?.id, nowPlaying.source, settings.sponsorblock_enabled, showToast]);

  const openArtistPage = useCallback(
    (id: string, source: "spotify_api" | "youtube") => {
      setZenMode(false);
      setActiveTab((cur) => {
        if (cur !== "artist" && cur !== "album") setPrevTab(cur);
        return "artist";
      });
      setSelectedArtist({ id, source });
    },
    []
  );

  const openAlbumPage = useCallback(
    (id: string, source: "spotify_api" | "youtube") => {
      setZenMode(false);
      setActiveTab((cur) => {
        if (cur !== "artist" && cur !== "album") setPrevTab(cur);
        return "album";
      });
      setSelectedAlbum({ id, source });
    },
    []
  );

  // Aeri Universal Link Resolver (YouTube, YTM, Spotify, Apple Music, TikTok)
  const handleResolveMusicLink = useCallback(
    async (raw: string): Promise<boolean> => {
      const trimmed = raw.trim();
      if (!trimmed) return false;
      try {
        const resolved = await api.aeriResolveLink(trimmed);
        if (!resolved) {
          showToast("No se reconoció el enlace musical.");
          return false;
        }
        if (resolved.kind === "ytm_track") {
          const track = await api.ytmGetTrackInfo(resolved.id);
          await handlePlayTrackRef.current(track);
          if (resolved.start_secs && resolved.start_secs > 0) {
            window.setTimeout(() => {
              audioEngine.seek(resolved.start_secs! * 1000);
            }, 600);
          }
          showToast(`Reproduciendo enlace de YouTube: ${track.title}`);
          return true;
        }
        if (resolved.kind === "ytm_album") {
          openAlbumPage(resolved.id, "youtube");
          return true;
        }
        if (resolved.kind === "ytm_artist") {
          openArtistPage(resolved.id, "youtube");
          return true;
        }
        if (resolved.kind === "spotify_track") {
          const track: TrackInfo = {
            id: resolved.id,
            uri: `spotify:track:${resolved.id}`,
            title: resolved.title || "Pista de Spotify",
            artist: "Spotify",
            album: "",
            duration_ms: 0,
            cover_url: null,
            source: "spotify_api",
            local_path: null,
            explicit: false,
          };
          await handlePlayTrackRef.current(track);
          showToast("Abriendo pista de Spotify desde enlace");
          return true;
        }
        if (resolved.kind === "spotify_album") {
          openAlbumPage(resolved.id, "spotify_api");
          return true;
        }
        if (resolved.kind === "spotify_artist") {
          openArtistPage(resolved.id, "spotify_api");
          return true;
        }
        if (resolved.kind === "spotify_playlist") {
          await api.spotifyPlayUri(`spotify:playlist:${resolved.id}`, null);
          showToast("Reproduciendo playlist de Spotify");
          return true;
        }
        if (resolved.kind === "search_query" && resolved.query) {
          const ytmRes = await api.ytmSearch(resolved.query);
          if (ytmRes.tracks.length > 0) {
            await handlePlayTrackRef.current(ytmRes.tracks[0]);
            showToast(`Reproduciendo "${ytmRes.tracks[0].title}" desde enlace externo`);
            return true;
          }
          setExtSearchQuery(resolved.query);
          setActiveTab("search");
          return true;
        }
        return false;
      } catch (e) {
        showToast(`Error abriendo enlace: ${String(e)}`);
        return false;
      }
    },
    [openAlbumPage, openArtistPage, showToast]
  );

  const updateWallpaperSettings = useCallback((patch: Partial<WallpaperSettings>) => {
    setSettings((prev) => {
      const next: AppSettings = {
        ...prev,
        wallpaper: { ...prev.wallpaper, ...patch },
      };
      void api.saveSettings(next);
      return next;
    });
  }, []);

  const rescanWallpapers = useCallback(async () => {
    setWeLoading(true);
    try {
      const [st, items] = await api.scanWallpaperEngine();
      setWeStatus(st);
      setWallpapers(items);
    } catch (e) {
      showToast(`Error leyendo Wallpaper Engine: ${String(e)}`);
    } finally {
      setWeLoading(false);
    }
  }, [showToast]);

  const rescanLocalMusic = useCallback(async () => {
    try {
      const list = await api.scanLocalMusic();
      setLocalTracks(list);
    } catch {
      // ignore
    }
  }, []);

  const refreshLibraryData = useCallback(async (isCurrent: () => boolean) => {
    try {
      const [pls, rec, top, liked] = await Promise.all([
        api.spotifyGetPlaylists().catch(() => []),
        api.spotifyGetRecentlyPlayed().catch(() => []),
        api.spotifyGetTopTracks().catch(() => []),
        api.spotifyGetLikedTracks().catch(() => []),
      ]);
      if (!isCurrent()) return;
      setPlaylists(pls);
      setRecentTracks(rec);
      setTopTracks(top);
      setLikedTracks(liked);
    } catch {
      // ignore
    }
  }, []);

  const soloistPairedRef = useRef(false);
  soloistPairedRef.current = Boolean(soloistStatus?.paired);
  const localActiveTrackRef = useRef<TrackInfo | null>(null);
  localActiveTrackRef.current = localActiveTrack;
  const ytmQueueRef = useRef<TrackInfo[]>([]);
  ytmQueueRef.current = ytmQueue;
  const localVolumeRef = useRef(localVolume);
  localVolumeRef.current = localVolume;
  const mediaPortRef = useRef(mediaPort);
  mediaPortRef.current = mediaPort;
  const localShuffleRef = useRef(false);
  const localRepeatRef = useRef<"off" | "context" | "track">("off");
  const [audioBuffering, setAudioBuffering] = useState(false);
  const [ytmCodecLabel, setYtmCodecLabel] = useState<string | null>(null);

  const resolveMediaPort = useCallback(async (): Promise<number> => {
    if (mediaPortRef.current > 0) return mediaPortRef.current;
    try {
      const boot = await api.getBootstrapInfo();
      if (boot.media_server_port > 0) {
        mediaPortRef.current = boot.media_server_port;
        setMediaPort(boot.media_server_port);
        return boot.media_server_port;
      }
    } catch {
      // ignore
    }
    return mediaPortRef.current;
  }, []);

  const prefetchUpcomingYtm = useCallback(
    (queueList: TrackInfo[], currentIdx: number, port: number) => {
      if (queueList.length === 0) return;
      const upcomingIds: string[] = [];
      for (let offset = 1; offset <= 2; offset++) {
        const candidate = queueList[currentIdx + offset];
        if (candidate && candidate.source === "youtube" && candidate.id) {
          upcomingIds.push(candidate.id);
        }
      }
      if (upcomingIds.length > 0) {
        void api.ytmPrefetch(upcomingIds).catch(() => {});
        if (port > 0) {
          // Warm standby HTMLAudio deck for near-instant gapless transition
          const nextId = upcomingIds[0];
          window.setTimeout(() => {
            if (mediaPortRef.current > 0) {
              audioEngine.preloadUrl(ytmStreamUrl(mediaPortRef.current, nextId));
            }
          }, 900);
        }
      }
    },
    []
  );

  const syncSoloistStatus = useCallback(async () => {
    try {
      const st = await api.soloistStatus();
      const wasPaired = soloistPairedRef.current;
      setSoloistStatus(st);
      if (wasPaired && !hasSpotifySession(st)) {
        setSpotifyConnected(false);
        setSpotifyUser(null);
        setSpotifyProduct(null);
        void api.spotifyLogout().catch((e) => showToast(String(e)));
      }
      if (st.paired && !wasPaired) {
        showToast("Spotify Soloist vinculado y listo");
      }
    } catch {
      setSoloistStatus(null);
    }
  }, [showToast]);

  const syncNowPlaying = useCallback(async () => {
    const locTrack = localActiveTrackRef.current;
    if (locTrack) {
      const isYtm = locTrack.source === "youtube";
      const srcKind =
        locTrack.source === "youtube" ||
        locTrack.source === "subsonic" ||
        locTrack.source === "jellyfin" ||
        locTrack.source === "deezer" ||
        locTrack.source === "radio"
          ? locTrack.source
          : "local";
      const defaultDevice =
        srcKind === "youtube"
          ? "Rustify · YouTube Music"
          : srcKind === "subsonic"
            ? "Rustify · Subsonic"
            : srcKind === "jellyfin"
              ? "Rustify · Jellyfin"
              : srcKind === "deezer"
                ? "Rustify · Deezer"
                : srcKind === "radio"
                  ? "Rustify · Radio en vivo"
                  : "Rustify Audio Local";
      const prog = audioEngine.getProgressMs();
      const dur = audioEngine.getDurationMs() || locTrack.duration_ms;
      const playing = audioEngine.isPlaying();
      setAudioBuffering(audioEngine.isBuffering());
      setNowPlaying((prev) => ({
        is_playing: playing || audioEngine.isBuffering(),
        source: srcKind,
        track: { ...locTrack, duration_ms: dur },
        progress_ms: prog,
        duration_ms: dur,
        volume_percent: localVolumeRef.current,
        shuffle: localShuffleRef.current,
        repeat_mode: localRepeatRef.current,
        is_liked: false,
        device_name:
          prev.device_name?.startsWith("Smart Bridge")
            ? prev.device_name
            : defaultDevice,
        accent_color: isYtm ? { r: 255, g: 78, b: 69 } : { r: 96, g: 165, b: 250 },
        smtc_app_name: null,
      }));
      setPlaybackProgressMs(prog);
      lastBaseProgressRef.current = prog;
      lastSyncEpochRef.current = Date.now();
      if (playing) {
        void api.reportPlaybackActivity(locTrack, true, prog, dur).catch(() => {});
      }
      return;
    }

    try {
      const st = await api.getNowPlaying();
      if (st.track || !locTrack) {
        setNowPlaying(st);
        setPlaybackProgressMs(st.progress_ms);
        lastBaseProgressRef.current = st.progress_ms;
        lastSyncEpochRef.current = Date.now();
      } else if (locTrack) {
        setNowPlaying((prev) => ({
          ...prev,
          is_playing: false,
          progress_ms: audioEngine.getProgressMs(),
          duration_ms: audioEngine.getDurationMs(),
        }));
      }
    } catch {
      // ignore transient errors
    }
  }, []);

  // Track window visibility + focus to suspend ALL rendering/timers at 0% CPU when unfocused or minimized
  useEffect(() => {
    const syncForeground = (vis: boolean, foc: boolean) => {
      setIsVisible(vis);
      setIsFocused(foc);
      void api.setUiVisibility(vis && foc);
      if (
        vis &&
        foc &&
        Date.now() > restoreFullscreenAfterRef.current &&
        restoreFullscreenOnFocusRef.current &&
        appleFullscreenRef.current &&
        isTauriRuntime()
      ) {
        restoreFullscreenOnFocusRef.current = false;
        void getCurrentWindow().setFullscreen(true).catch(() => {});
      }
      if (vis && foc && soloistPairedRef.current) {
        if (nowPlayingRef.current.is_playing && nowPlayingRef.current.source !== "local") {
          const elapsed = Math.max(0, Date.now() - lastSyncEpochRef.current);
          const dur = nowPlayingRef.current.duration_ms;
          const est = lastBaseProgressRef.current + elapsed;
          setPlaybackProgressMs(dur > 0 ? Math.min(dur, est) : est);
        }
        void syncNowPlaying();
      }
    };

    const onVis = () => syncForeground(!document.hidden, document.hasFocus());
    const onFocus = () => syncForeground(!document.hidden, true);
    const onBlur = () => syncForeground(!document.hidden, false);

    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, [syncNowPlaying]);

  // Freeze CSS background animations whenever unfocused, hidden, or playback is idle (0% GPU/CPU)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("app-hidden", !isForeground);
    root.classList.toggle("app-idle", !isForeground || !nowPlaying.is_playing);
  }, [isForeground, nowPlaying.is_playing]);

  const checkUpdatesOnline = useCallback(
    async (notifyIfUpToDate = false) => {
      setUpdateChecking(true);
      try {
        const res = await api.getChangelogAndUpdates(true);
        setUpdateInfo(res);
        if (res.current_version) setCurrentVersion(res.current_version);
        if (res.update_available && res.latest_version) {
          showToast(`Nueva versión v${res.latest_version} disponible en Novedades`);
        } else if (notifyIfUpToDate) {
          showToast(`Rustify v${res.current_version} está al día`);
        }
      } catch (e) {
        if (notifyIfUpToDate) {
          showToast(String(e));
        }
      } finally {
        setUpdateChecking(false);
      }
    },
    [showToast]
  );

  const handleInstallUpdate = useCallback(async () => {
    setUpdateInstalling(true);
    setUpdateProgress({
      stage: "checking",
      percent: 2,
      message: "Iniciando actualización automática…",
    });
    try {
      await api.installAppUpdate();
    } catch (e) {
      setUpdateInstalling(false);
      setUpdateProgress(null);
      showToast(String(e));
    }
  }, [showToast]);

  // Bootstrap app & subscribe to native Rust push events
  useEffect(() => {
    let unlistenPort: (() => void) | null = null;
    let unlistenWe: (() => void) | null = null;
    let unlistenSoloist: (() => void) | null = null;
    let unlistenPlayback: (() => void) | null = null;
    let unlistenMystifyState: (() => void) | null = null;
    let unlistenMystifyWoke: (() => void) | null = null;
    let unlistenUpdate: (() => void) | null = null;
    let unlistenTray: (() => void) | null = null;
    let unlistenJam: (() => void) | null = null;
    let updateCheckTimer: number | null = null;

    const init = async () => {
      try {
        const [info, bundled, ytmPls, recPls] = await Promise.all([
          api.getBootstrapInfo(),
          api.getChangelogAndUpdates(false).catch(() => null),
          api.ytmListPlaylists().catch(() => []),
          api.getRecentPlaylists().catch(() => []),
        ]);
        if (info.current_version) setCurrentVersion(info.current_version);
        if (bundled) setUpdateInfo(bundled);
        if (info.media_server_token) setMediaServerToken(info.media_server_token);
        if (info.media_server_port > 0) setMediaPort(info.media_server_port);
        setYtmPlaylists(ytmPls);
        setRecentPlaylists(recPls);
        setSettings(info.settings);
        setSpotifyConnected(info.spotify_connected);
        setSpotifyUser(info.spotify_user);
        setSpotifyProduct(info.spotify_product);
        setBuiltinReady(info.builtin_ready);
        setRedirectUri(info.oauth_redirect_uri);
        setSoloistStatus(info.soloist_status);
        void api.mystifyStatus().then(setMystifyStatus).catch(() => {});
        audioEngine.setEq(info.settings.eq_enabled, info.settings.eq_bands);
        audioEngine.setCrossfadeSecs(info.settings.crossfade_secs ?? 0);
        audioEngine.setNormalizeVolume(Boolean(info.settings.normalize_volume));
        audioEngine.setBassBoostDb(info.settings.bass_boost_db ?? 0);
        audioEngine.setStereoPan(info.settings.stereo_pan ?? 0);
        audioEngine.setPreservePitch(info.settings.preserve_pitch_on_speed !== false);
        audioEngine.setSkipSilence(Boolean(info.settings.skip_silence));
      } catch {
        // ignore
      } finally {
        setBootstrapped(true);
      }

      if (isTauriRuntime()) {
        unlistenPort = await listen<number | { port: number; token?: string }>(
          "media-server-ready",
          (ev) => {
            if (typeof ev.payload === "number") {
              if (ev.payload > 0) setMediaPort(ev.payload);
            } else if (ev.payload) {
              if (ev.payload.token) setMediaServerToken(ev.payload.token);
              if (ev.payload.port > 0) setMediaPort(ev.payload.port);
            }
          }
        );
        unlistenWe = await listen("wallpaper-engine-changed", () => {
          void rescanWallpapers();
        });
        unlistenSoloist = await listen("soloist-updated", () => {
          void syncSoloistStatus();
        });
        unlistenPlayback = await listen("playback-updated", () => {
          void syncNowPlaying();
        });
        unlistenMystifyState = await listen<NowPlayingState>("mystify-state-updated", (ev) => {
          if (ev.payload && !localActiveTrackRef.current) {
            setNowPlaying(ev.payload);
            setPlaybackProgressMs(ev.payload.progress_ms || 0);
            lastBaseProgressRef.current = ev.payload.progress_ms || 0;
            lastSyncEpochRef.current = Date.now();
          }
        });
        unlistenMystifyWoke = await listen("mystify-player-woke", () => {
          if (!localActiveTrackRef.current) {
            void syncNowPlaying();
          }
        });
        unlistenUpdate = await listen<UpdateProgressEvent>("update-progress", (ev) => {
          setUpdateProgress(ev.payload);
        });
        unlistenTray = await listen<string>("tray-media-action", (ev) => {
          if (ev.payload === "toggle") void handleTogglePlayRef.current();
          else if (ev.payload === "next") void handleNextRef.current();
          else if (ev.payload === "prev") void handlePrevRef.current();
        });
        unlistenJam = await listen<{
          kind: string;
          action?: string;
          value?: number;
          track?: TrackInfo;
          sender?: string;
          name?: string;
          emoji?: string;
        }>("jam-action", (ev) => {
          const p = ev.payload;
          if (!p) return;
          if (p.kind === "guest_joined") {
            showToast(`${p.name || "Invitado"} se unió al Jam`);
            void api.jamGetStatus().then(setJamStatus).catch(() => {});
          } else if (p.kind === "control") {
            if (p.action === "play_pause") void handleTogglePlayRef.current();
            else if (p.action === "next") void handleNextRef.current();
            else if (p.action === "prev") void handlePrevRef.current();
            else if (p.action === "volume" && typeof p.value === "number") {
              void handleVolumeRef.current(Math.max(0, Math.min(100, Math.round(p.value))));
            }
          } else if (p.kind === "queue_add" && p.track) {
            void handleAddToQueueRef.current(p.track);
            showToast(`${p.sender || "Invitado"} añadió: ${p.track.title}`);
          } else if (p.kind === "vote_skip_triggered") {
            showToast("Vote-Skip completado — saltando pista");
            void handleNextRef.current();
          } else if (p.kind === "reaction" && p.emoji) {
            const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            setFloatingReactions((prev) => [
              ...prev.slice(-6),
              { id, emoji: p.emoji!, sender: p.sender || "Jam" },
            ]);
            window.setTimeout(() => {
              setFloatingReactions((prev) => prev.filter((r) => r.id !== id));
            }, 3200);
          }
        });
      }

      await rescanWallpapers();
      await rescanLocalMusic();

      // Single quiet check for new GitHub Releases 4s after startup (zero recurring polling)
      updateCheckTimer = window.setTimeout(() => {
        void api
          .getChangelogAndUpdates(true)
          .then((res) => {
            setUpdateInfo(res);
            if (res.current_version) setCurrentVersion(res.current_version);
          })
          .catch(() => {});
      }, 4000);
    };

    void init();
    return () => {
      if (updateCheckTimer !== null) window.clearTimeout(updateCheckTimer);
      unlistenPort?.();
      unlistenWe?.();
      unlistenSoloist?.();
      unlistenPlayback?.();
      unlistenMystifyState?.();
      unlistenMystifyWoke?.();
      unlistenUpdate?.();
      unlistenTray?.();
      unlistenJam?.();
    };
  }, [rescanWallpapers, rescanLocalMusic, syncSoloistStatus, syncNowPlaying]);

  // Load playlists, Mystify Home shelves & LibraryV3 whenever Spotify connects
  useEffect(() => {
    if (!spotifyConnected) {
      setSelectedPlaylist(null);
      setPlaylists([]);
      setLibraryItems([]);
      setMystifyHome(null);
      setNewReleases([]);
      setRecentTracks([]);
      setTopTracks([]);
      setLikedTracks([]);
      return;
    }
    let active = true;
    void refreshLibraryData(() => active);
    void api.mystifyStatus().then((st) => {
      if (active) setMystifyStatus(st);
    }).catch(() => {});
    void api.mystifyGetHome(homeFacet || null).then((h) => {
      if (active) setMystifyHome(h);
    }).catch(() => {});
    void api.mystifyGetLibrary().then((items) => {
      if (active) setLibraryItems(items);
    }).catch(() => {});
    return () => { active = false; };
  }, [spotifyConnected, refreshLibraryData, homeFacet]);

  const loadNewReleases = useCallback(async () => {
    if (!spotifyConnected) return;
    setNewReleasesLoading(true);
    try {
      const list = await api.spotifyGetNewReleases();
      setNewReleases(list);
    } catch {
      // ignore
    } finally {
      setNewReleasesLoading(false);
    }
  }, [spotifyConnected]);

  useEffect(() => {
    if (activeTab === "whatsnew" && spotifyConnected && newReleases.length === 0) {
      void loadNewReleases();
    }
  }, [activeTab, spotifyConnected, newReleases.length, loadNewReleases]);

  // Apply Mystify Theme Gallery preset, Liquid Glass blur/opacity, layout mode & dynamic artwork accent
  useEffect(() => {
    const root = document.documentElement;
    const presetId = settings.theme_preset || "adaptive";
    const theme = findMystifyTheme(presetId);
    const layoutMode = settings.layout_mode || "liquid_glass";
    const blurPx = Math.max(0, Math.min(32, settings.glass_blur ?? 18));
    const opacity = Math.max(0.35, Math.min(0.95, settings.glass_opacity ?? 0.72));

    root.setAttribute("data-theme", presetId);
    root.setAttribute("data-layout", layoutMode);
    root.setAttribute("data-color-scheme", theme.light ? "light" : "dark");

    root.style.setProperty("--bg-void", theme.bg);
    root.style.setProperty("--theme-surface", theme.surface);
    root.style.setProperty("--theme-card", theme.card);
    root.style.setProperty("--ink-primary", theme.inkPrimary);
    root.style.setProperty("--ink-secondary", theme.inkSecondary);
    root.style.setProperty("--ink-muted", theme.inkMuted);
    root.style.setProperty("--glass-blur", `${blurPx}px`);
    root.style.setProperty("--glass-opacity", String(opacity));

    if (settings.adaptive_theme && nowPlaying.track) {
      const { r, g, b } = nowPlaying.accent_color;
      root.style.setProperty("--accent-r", String(r));
      root.style.setProperty("--accent-g", String(g));
      root.style.setProperty("--accent-b", String(b));
    } else {
      root.style.setProperty("--accent-r", String(theme.accentRgb[0]));
      root.style.setProperty("--accent-g", String(theme.accentRgb[1]));
      root.style.setProperty("--accent-b", String(theme.accentRgb[2]));
    }
  }, [
    nowPlaying.accent_color,
    nowPlaying.track,
    settings.theme_preset,
    settings.adaptive_theme,
    settings.layout_mode,
    settings.glass_blur,
    settings.glass_opacity,
  ]);

  // Always keep audioEngine state changes synchronized (works for Local & YouTube Music even without Soloist)
  useEffect(() => {
    audioEngine.onStateChange(() => {
      void syncNowPlaying();
    });
    return () => {
      audioEngine.onStateChange(null);
    };
  }, [syncNowPlaying]);

  // Event-driven Now Playing sync (0 polling when unfocused/hidden, local, Soloist, or Built-in Rust)
  useEffect(() => {
    const hasSpotifyEngine = Boolean(soloistStatus?.paired || builtinReady || spotifyConnected);
    if (!hasSpotifyEngine) {
      if (!localActiveTrackRef.current) {
        audioEngine.pause();
      }
      return;
    }

    if (!isForeground) {
      return;
    }

    if (!localActiveTrackRef.current) {
      void syncNowPlaying();
    }

    // Local audio, Soloist, and Built-in librespot rely on instant push events (0% background polling)
    if (localActiveTrack || soloistStatus?.paired || builtinReady) {
      return;
    }

    const intervalMs = nowPlaying.is_playing ? 3000 : 8000;
    const id = window.setInterval(() => void syncNowPlaying(), intervalMs);
    return () => {
      window.clearInterval(id);
    };
  }, [
    isForeground,
    localActiveTrack,
    nowPlaying.is_playing,
    soloistStatus?.paired,
    builtinReady,
    spotifyConnected,
    syncNowPlaying,
  ]);

  // Adaptive progress interpolation: 0 Hz when paused or unfocused/hidden!
  const needsFineLyricsSync =
    appleFullscreen || activeTab === "lyrics" || (activeTab === "now" && !zenMode);

  useEffect(() => {
    if (!nowPlaying.is_playing || !isForeground) return;
    const stepMs = needsFineLyricsSync ? 300 : 1000;
    const id = window.setInterval(() => {
      if (localActiveTrackRef.current) {
        setPlaybackProgressMs(audioEngine.getProgressMs());
      } else {
        const elapsed = Math.max(0, Date.now() - lastSyncEpochRef.current);
        const nextPos = lastBaseProgressRef.current + elapsed;
        setPlaybackProgressMs(
          nowPlaying.duration_ms > 0 ? Math.min(nowPlaying.duration_ms, nextPos) : nextPos
        );
      }
    }, stepMs);
    return () => window.clearInterval(id);
  }, [
    nowPlaying.is_playing,
    nowPlaying.duration_ms,
    nowPlaying.source,
    isForeground,
    needsFineLyricsSync,
  ]);

  // Report scrobble/Discord progress every ~10s while playing Local or YouTube Music
  useEffect(() => {
    if (!localActiveTrack || !nowPlaying.is_playing) return;
    if (nowPlaying.source !== "local" && nowPlaying.source !== "youtube") return;
    const id = window.setInterval(() => {
      if (audioEngine.isPlaying()) {
        const prog = audioEngine.getProgressMs();
        const dur = audioEngine.getDurationMs() || localActiveTrack.duration_ms;
        void api.reportPlaybackActivity(localActiveTrack, true, prog, dur).catch(() => {});
      }
    }, 10000);
    return () => window.clearInterval(id);
  }, [localActiveTrack, nowPlaying.is_playing, nowPlaying.source]);

  const pushRecentTrackOptimistic = useCallback((track: TrackInfo) => {
    if (!track.title || track.uri.startsWith("spotify:playlist:") || track.uri.startsWith("spotify:album:")) {
      return;
    }
    setRecentTracks((prev) => {
      const filtered = prev.filter((t) => t.id !== track.id);
      return [track, ...filtered].slice(0, 30);
    });
  }, []);

  const recordRecentPlaylistActivity = useCallback(
    (entry: Omit<RecentPlaylistEntry, "played_at_epoch">) => {
      const full: RecentPlaylistEntry = {
        ...entry,
        played_at_epoch: Math.floor(Date.now() / 1000),
      };
      setRecentPlaylists((prev) => {
        const filtered = prev.filter(
          (e) => !(e.id === full.id && e.source === full.source)
        );
        return [full, ...filtered].slice(0, 12);
      });
      void api
        .recordRecentPlaylist(full)
        .then((saved) => {
          if (saved && saved.length > 0) setRecentPlaylists(saved);
        })
        .catch(() => {});
    },
    []
  );

  const extendYtmRadioIfNeeded = useCallback(
    (currentTrack: TrackInfo, queueList: TrackInfo[], currentIdx: number) => {
      const remaining = queueList.length - 1 - currentIdx;
      const shouldExtend =
        ytmQueueModeRef.current === "radio" || settingsRef.current.ytm_auto_radio;
      if (!shouldExtend || remaining > 2 || ytmExtendingRef.current) return;

      ytmExtendingRef.current = true;
      void api
        .ytmGetRadio(currentTrack.id, currentTrack.artist, currentTrack.title)
        .then((more) => {
          if (!more || more.length === 0) return;
          setYtmQueue((prev) => {
            const existing = new Set(prev.map((t) => t.id));
            const additions = more.filter((t) => !existing.has(t.id));
            if (additions.length === 0) return prev;
            const updated = [...prev, ...additions].slice(-60);
            ytmQueueRef.current = updated;
            return updated;
          });
        })
        .catch(() => {})
        .finally(() => {
          ytmExtendingRef.current = false;
        });
    },
    []
  );

  const playYtmQueueTrack = useCallback(
    (next: TrackInfo, queueList: TrackInfo[], nextIdx: number) => {
      const port = mediaPortRef.current;
      if (port <= 0) return;
      localActiveTrackRef.current = next;
      setLocalActiveTrack(next);
      setPlaybackProgressMs(0);
      setYtmCodecLabel(null);
      audioEngine.setVolume(localVolumeRef.current);
      audioEngine.setEq(settingsRef.current.eq_enabled, settingsRef.current.eq_bands);
      pushRecentTrackOptimistic(next);
      prefetchUpcomingYtm(queueList, nextIdx, port);
      void audioEngine
        .playUrl(ytmStreamUrl(port, next.id))
        .then(() => {
          void api
            .ytmGetStreamCodec(next.id)
            .then((codec) => {
              if (localActiveTrackRef.current?.id === next.id) setYtmCodecLabel(codec);
            })
            .catch(() => {});
        })
        .catch((e) => {
          showToast(`No se pudo reproducir YouTube Music: ${String(e)}`);
        });
      extendYtmRadioIfNeeded(next, queueList, nextIdx);
    },
    [pushRecentTrackOptimistic, prefetchUpcomingYtm, extendYtmRadioIfNeeded, showToast]
  );

  // Auto-advance local and YouTube Music tracks on end (or stop on sleep timer)
  useEffect(() => {
    audioEngine.onEnded(() => {
      if (!localActiveTrack) return;
      if (sleepTimerModeRef.current === "end_of_track") {
        setSleepTimerMode("off");
        setSleepTimerRemainingSec(0);
        setNowPlaying((p) => ({ ...p, is_playing: false }));
        showToast("Temporizador de apagado finalizado");
        return;
      }
      const repeatMode = nowPlayingRef.current.repeat_mode;
      const isShuffle = nowPlayingRef.current.shuffle;

      if (repeatMode === "track") {
        audioEngine.seek(0);
        if (localActiveTrack.source === "youtube" && mediaPort > 0) {
          void audioEngine.playUrl(ytmStreamUrl(mediaPort, localActiveTrack.id));
        } else if (localActiveTrack.local_path && mediaPort > 0) {
          void audioEngine.playUrl(mediaFileUrl(mediaPort, localActiveTrack.local_path));
        }
        return;
      }

      if (localActiveTrack.source === "youtube") {
        const q = ytmQueueRef.current;
        if (q.length > 1 && mediaPort > 0) {
          const idx = q.findIndex((t) => t.id === localActiveTrack.id);
          let nextIdx = -1;
          if (isShuffle && q.length > 2) {
            const candidates = q.map((_, i) => i).filter((i) => i !== idx);
            nextIdx = candidates[Math.floor(Math.random() * candidates.length)] ?? -1;
          } else if (idx >= 0 && idx + 1 < q.length) {
            nextIdx = idx + 1;
          } else if (repeatMode === "context" || ytmQueueModeRef.current === "radio") {
            nextIdx = 0;
          }
          if (nextIdx >= 0 && q[nextIdx]) {
            playYtmQueueTrack(q[nextIdx], q, nextIdx);
            return;
          }
        }
        // If a playlist/album ended with Auto-Radio enabled, seamlessly continue with recommendations
        if (settingsRef.current.ytm_auto_radio && mediaPort > 0) {
          setYtmQueueMode("radio");
          setYtmRadioSeed(localActiveTrack);
          void api
            .ytmGetRadio(localActiveTrack.id, localActiveTrack.artist, localActiveTrack.title)
            .then((radioTracks) => {
              if (radioTracks.length > 0) {
                const nextQueue = [localActiveTrack, ...radioTracks];
                ytmQueueRef.current = nextQueue;
                setYtmQueue(nextQueue);
                playYtmQueueTrack(radioTracks[0], nextQueue, 1);
                showToast(`Auto-Radio · Recomendaciones basadas en ${localActiveTrack.title}`);
              }
            })
            .catch(() => {});
        }
        return;
      }

      if (localTracks.length === 0) return;
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const nextIdx = isShuffle && localTracks.length > 1
        ? Math.floor(Math.random() * localTracks.length)
        : (idx + 1) % localTracks.length;
      const next = localTracks[nextIdx];
      if (next && next.local_path && mediaPort > 0) {
        localActiveTrackRef.current = next;
        setLocalActiveTrack(next);
        pushRecentTrackOptimistic(next);
        void audioEngine.playUrl(mediaFileUrl(mediaPort, next.local_path));
      }
    });
  }, [
    localActiveTrack,
    localTracks,
    mediaPort,
    playYtmQueueTrack,
    pushRecentTrackOptimistic,
    showToast,
  ]);

  // Auto-fetch synced lyrics from LRCLIB whenever track changes
  useEffect(() => {
    const tr = nowPlaying.track;
    if (!tr || !tr.title) {
      setLyrics(null);
      lastLyricsKeyRef.current = "";
      return;
    }
    const key = `${tr.artist}|${tr.title}`;
    if (key === lastLyricsKeyRef.current) return;
    lastLyricsKeyRef.current = key;

    let cancelled = false;
    setLyricsLoading(true);
    api
      .getLyrics(
        tr.artist,
        tr.title,
        tr.album,
        tr.duration_ms || nowPlaying.duration_ms,
        tr.local_path ?? null,
        tr.uri || null
      )
      .then((res) => {
        if (!cancelled) setLyrics(res);
      })
      .catch(() => {
        if (!cancelled) setLyrics(null);
      })
      .finally(() => {
        if (!cancelled) setLyricsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [nowPlaying.track?.title, nowPlaying.track?.artist, nowPlaying.track?.album, nowPlaying.duration_ms]);

  // Auth & Audio Engine Handlers
  const handleSpotifyLogin = useCallback(
    async (cid: string, csec: string, redir: string) => {
      const cleanCid = cid.trim();
      const cleanSec = csec.trim();
      const cleanRedir = redir.trim() || "http://127.0.0.1:5173/callback";
      const [name, product] = await api.spotifyLogin(cleanCid, cleanSec, cleanRedir);
      setSpotifyConnected(true);
      setSpotifyUser(name);
      setSpotifyProduct(product);
      setRedirectUri(cleanRedir);
      setSettings((prev) => ({
        ...prev,
        spotify_client_id: cleanCid,
        spotify_client_secret: cleanSec,
        spotify_redirect_uri: cleanRedir,
      }));
      showToast(`Sesión iniciada como ${name}`);
    },
    [showToast]
  );

  const handleUnifiedLogin = useCallback(
    async (soloKey: string, soloExe: string, cid: string, redir: string) => {
      const cleanRedir = redir.trim() || "http://127.0.0.1:5173/callback";
      const res = await api.unifiedSpotifyLogin(
        soloKey.trim(),
        soloExe.trim(),
        cid.trim(),
        "",
        cleanRedir
      );
      setSoloistStatus(res.soloist_status);
      setSpotifyConnected(res.spotify_connected);
      setSpotifyUser(res.spotify_user);
      setSpotifyProduct(res.spotify_product);
      setRedirectUri(res.oauth_redirect_uri);
      setSettings((prev) => ({
        ...prev,
        soloist_api_key: soloKey.trim() || prev.soloist_api_key,
        soloist_exe_path: soloExe.trim(),
        playback_engine: "soloist",
        spotify_client_id: cid.trim() || prev.spotify_client_id,
        spotify_redirect_uri: res.oauth_redirect_uri,
      }));
      if (res.soloist_status.paired && res.spotify_connected) {
        showToast(
          `Conectado a Soloist y Biblioteca (${res.spotify_user || "Spotify"})`
        );
      } else if (res.spotify_connected) {
        showToast(
          `Biblioteca lista (${res.spotify_user || "Spotify"}) · Elige '${res.soloist_status.device_name}' en Spotify`
        );
      }
    },
    [showToast]
  );

  const startSoloist = useCallback(
    async (apiKey: string, exePath: string) => {
      const st = await api.soloistStart(apiKey, exePath);
      setSoloistStatus(st);
      setSettings((prev) => ({
        ...prev,
        soloist_api_key: apiKey.trim(),
        soloist_exe_path: exePath.trim(),
        playback_engine: "soloist",
      }));
      if (st.paired) {
        showToast("Spotify Soloist activo y vinculado");
      } else {
        showToast(`Elige '${st.device_name}' una vez en tus dispositivos de Spotify`);
      }
    },
    [showToast]
  );

  const handleStartSoloistFromSettings = useCallback(
    async (apiKey: string, exePath: string) => {
      try {
        await startSoloist(apiKey, exePath);
      } catch (e) {
        setSoloistStatus(await api.soloistStatus().catch(() => null));
        showToast(String(e));
      }
    },
    [startSoloist, showToast]
  );

  const handleStopSoloist = useCallback(async () => {
    try {
      const st = await api.soloistStop();
      setSoloistStatus(st);
      setSpotifyConnected(false);
      setSpotifyUser(null);
      setSpotifyProduct(null);
      setSettings(prev => ({ ...prev, soloist_api_key: "", playback_engine: "" }));
      showToast("Spotify Soloist apagado");
    } catch (e) {
      showToast(String(e));
    }
  }, [showToast]);

  const handleActivateSoloist = useCallback(async () => {
    try {
      const st = await api.soloistActivate();
      setSoloistStatus(st);
      if (st.paired) {
        showToast("Spotify Soloist vinculado y listo para reproducir");
      } else {
        showToast(`Aún esperando que elijas '${st.device_name}' en Spotify`);
      }
    } catch (e) {
      showToast(String(e));
    }
  }, [showToast]);

  const handleRefreshSession = useCallback(async () => {
    const [connected, name, product] = await api.spotifyRefreshSession();
    setSpotifyConnected(connected);
    if (name) setSpotifyUser(name);
    if (product) setSpotifyProduct(product);
    showToast("Token de Spotify renovado correctamente");
  }, [showToast]);

  const handleLoginWithRefreshToken = useCallback(
    async (soloKey: string, soloExe: string, cid: string, rtok: string) => {
      const cleanKey = soloKey.trim();
      const cleanExe = soloExe.trim();
      const cleanCid = cid.trim();
      if (cleanKey && !soloistStatus?.running) {
        const st = await api.soloistStart(cleanKey, cleanExe);
        setSoloistStatus(st);
      }
      const [connected, name, product] = await api.spotifyLoginWithRefreshToken(
        cleanCid,
        rtok.trim()
      );
      setSpotifyConnected(connected);
      setSpotifyUser(name);
      setSpotifyProduct(product);
      setSettings((prev) => ({
        ...prev,
        soloist_api_key: cleanKey || prev.soloist_api_key,
        soloist_exe_path: cleanExe || prev.soloist_exe_path,
        spotify_client_id: cleanCid || prev.spotify_client_id,
      }));
      showToast(`Sesión iniciada con Refresh Token (${name || "Spotify"})`);
    },
    [soloistStatus?.running, showToast]
  );

  // Playback handlers
  const handleTogglePlay = useCallback(async () => {
    const loc = localActiveTrackRef.current;
    if (loc) {
      await audioEngine.togglePlay();
      const playing = audioEngine.isPlaying();
      setNowPlaying((p) => ({ ...p, is_playing: playing }));
      void api
        .reportPlaybackActivity(
          loc,
          playing,
          audioEngine.getProgressMs(),
          audioEngine.getDurationMs() || loc.duration_ms
        )
        .catch(() => {});
      return;
    }
    try {
      const action =
        nowPlaying.source === "spotify_api" && nowPlaying.track
          ? nowPlaying.is_playing
            ? "pause"
            : "play"
          : "toggle";
      await api.mediaControl(action);
      setNowPlaying((p) => ({ ...p, is_playing: !p.is_playing }));
    } catch (e) {
      showToast(String(e));
    }
  }, [nowPlaying.source, nowPlaying.track, nowPlaying.is_playing, localActiveTrack, showToast]);

  const handleNext = useCallback(async () => {
    const loc = localActiveTrackRef.current;
    const port = mediaPortRef.current;
    if (
      loc &&
      (loc.source === "subsonic" || loc.source === "jellyfin" || loc.source === "deezer")
    ) {
      const q = ytmQueueRef.current;
      if (q.length > 1) {
        const idx = q.findIndex((t) => t.id === loc.id);
        const nextIdx =
          nowPlayingRef.current.shuffle && q.length > 2
            ? Math.floor(Math.random() * q.length)
            : (idx + 1) % q.length;
        const next = q[nextIdx];
        if (next) {
          void handlePlayTrackRef.current(next, undefined, q.slice(nextIdx + 1));
        }
      }
      return;
    }
    if (nowPlaying.source === "youtube" && loc && port > 0) {
      const q = ytmQueueRef.current;
      if (q.length > 1) {
        const idx = q.findIndex((t) => t.id === loc.id);
        const nextIdx =
          nowPlayingRef.current.shuffle && q.length > 2
            ? Math.floor(Math.random() * q.length)
            : (idx + 1) % q.length;
        const next = q[nextIdx];
        if (next) {
          playYtmQueueTrack(next, q, nextIdx);
        }
        return;
      }
      // If queue only has 1 track, fetch YTM Radio on-demand so Next ALWAYS works!
      try {
        const radioTracks = await api.ytmGetRadio(loc.id, loc.artist, loc.title);
        if (radioTracks.length > 0) {
          const nextQueue = [loc, ...radioTracks];
          ytmQueueRef.current = nextQueue;
          setYtmQueue(nextQueue);
          setYtmQueueMode("radio");
          setYtmRadioSeed(loc);
          playYtmQueueTrack(radioTracks[0], nextQueue, 1);
        }
      } catch {
        // ignore
      }
      return;
    }
    if (nowPlaying.source === "local" && localActiveTrack && localTracks.length > 0) {
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const nextIdx =
        nowPlayingRef.current.shuffle && localTracks.length > 1
          ? Math.floor(Math.random() * localTracks.length)
          : (idx + 1) % localTracks.length;
      const next = localTracks[nextIdx];
      if (next?.local_path && mediaPort > 0) {
        localActiveTrackRef.current = next;
        setLocalActiveTrack(next);
        pushRecentTrackOptimistic(next);
        await audioEngine.playUrl(mediaFileUrl(mediaPort, next.local_path));
      }
      return;
    }
    try {
      await api.mediaControl("next");
    } catch (e) {
      showToast(String(e));
    }
  }, [
    nowPlaying.source,
    localActiveTrack,
    localTracks,
    mediaPort,
    playYtmQueueTrack,
    pushRecentTrackOptimistic,
    showToast,
  ]);

  const handlePrev = useCallback(async () => {
    if (nowPlaying.source === "youtube" && localActiveTrack && mediaPort > 0) {
      const q = ytmQueueRef.current;
      if (q.length > 1) {
        const idx = q.findIndex((t) => t.id === localActiveTrack.id);
        const prevIdx = (idx - 1 + q.length) % q.length;
        const prev = q[prevIdx];
        if (prev) {
          playYtmQueueTrack(prev, q, prevIdx);
        }
      }
      return;
    }
    if (nowPlaying.source === "local" && localActiveTrack && localTracks.length > 0) {
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const prev = localTracks[(idx - 1 + localTracks.length) % localTracks.length];
      if (prev?.local_path && mediaPort > 0) {
        localActiveTrackRef.current = prev;
        setLocalActiveTrack(prev);
        pushRecentTrackOptimistic(prev);
        await audioEngine.playUrl(mediaFileUrl(mediaPort, prev.local_path));
      }
      return;
    }
    try {
      await api.mediaControl("previous");
    } catch (e) {
      showToast(String(e));
    }
  }, [
    nowPlaying.source,
    localActiveTrack,
    localTracks,
    mediaPort,
    playYtmQueueTrack,
    pushRecentTrackOptimistic,
    showToast,
  ]);

  const [pluginCssTick, setPluginCssTick] = useState(0);

  // Inject active custom CSS plugins & typography settings live
  useEffect(() => {
    const fontMap: Record<string, string> = {
      default: "'Inter', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
      system: "system-ui, -apple-system, 'Segoe UI', sans-serif",
      mono: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
      serif: "Georgia, 'Times New Roman', serif",
    };
    const font = fontMap[settings.font_family || "default"] || fontMap.default;
    document.documentElement.style.setProperty("--font-sans", font);

    void api
      .pluginsGetActiveCss()
      .then((css) => {
        let styleEl = document.getElementById("rustify-plugin-css") as HTMLStyleElement | null;
        if (!styleEl) {
          styleEl = document.createElement("style");
          styleEl.id = "rustify-plugin-css";
          document.head.appendChild(styleEl);
        }
        styleEl.textContent = css || "";
      })
      .catch(() => {});
  }, [settings.font_family, settings.custom_css, pluginCssTick]);

  // Keep AudioEngine DSP & Parametric EQ synced with settings
  useEffect(() => {
    audioEngine.setCrossfadeSecs(settings.crossfade_secs ?? 0);
    audioEngine.setNormalizeVolume(Boolean(settings.normalize_volume));
    audioEngine.setBassBoostDb(settings.bass_boost_db ?? 0);
    audioEngine.setStereoPan(settings.stereo_pan ?? 0);
    audioEngine.setParametricEq(
      Boolean(settings.parametric_eq_enabled),
      settings.parametric_bands ?? []
    );
  }, [
    settings.crossfade_secs,
    settings.normalize_volume,
    settings.bass_boost_db,
    settings.stereo_pan,
    settings.parametric_eq_enabled,
    settings.parametric_bands,
  ]);

  // Crossfade auto-advance before silence
  useEffect(() => {
    audioEngine.onNearEnd(() => {
      if (sleepTimerModeRef.current === "end_of_track") return;
      if (nowPlayingRef.current.repeat_mode === "track") return;
      if (localActiveTrackRef.current) {
        void handleNextRef.current();
      }
    });
    return () => audioEngine.onNearEnd(null);
  }, []);

  // Sync Jam host state when active
  useEffect(() => {
    if (!jamStatus.active) return;
    const syncJam = () => {
      const syncedMs = getPlaybackProgressMs() + (settingsRef.current.lyrics_offset_ms ?? 0);
      let lyricText: string | null = null;
      if (lyrics?.synced && lyrics.lines.length > 0) {
        for (let i = 0; i < lyrics.lines.length; i++) {
          if (lyrics.lines[i].time_ms <= syncedMs + 280) {
            lyricText = lyrics.lines[i].text || null;
          } else {
            break;
          }
        }
      }
      const activeQueue =
        nowPlayingRef.current.source === "youtube"
          ? ytmQueueRef.current.filter((t) => t.id !== localActiveTrackRef.current?.id)
          : queue.queue;
      void api
        .jamSyncState(
          { ...nowPlayingRef.current, progress_ms: getPlaybackProgressMs() },
          activeQueue.slice(0, 25),
          lyricText
        )
        .catch(() => {});
    };
    syncJam();
    const id = window.setInterval(syncJam, 1200);
    return () => window.clearInterval(id);
  }, [jamStatus.active, nowPlaying, lyrics, queue.queue]);

  const handleTogglePlayRef = useRef(handleTogglePlay);
  handleTogglePlayRef.current = handleTogglePlay;
  const handleNextRef = useRef(handleNext);
  handleNextRef.current = handleNext;
  const handlePrevRef = useRef(handlePrev);
  handlePrevRef.current = handlePrev;

  const handleSeek = useCallback(
    async (ms: number) => {
      const targetMs = Math.max(0, Math.floor(ms));
      setPlaybackProgressMs(targetMs);
      lastBaseProgressRef.current = targetMs;
      lastSyncEpochRef.current = Date.now();
      if (localActiveTrackRef.current) {
        audioEngine.seek(targetMs);
        return;
      }
      try {
        await api.mediaControl("seek", { valueU64: targetMs });
      } catch {
        // ignore
      }
    },
    [nowPlaying.source]
  );

  const handleVolume = useCallback(
    async (percent: number) => {
      setNowPlaying((p) => ({ ...p, volume_percent: percent }));
      if (localActiveTrackRef.current) {
        setLocalVolume(percent);
        audioEngine.setVolume(percent);
        return;
      }
      try {
        await api.mediaControl("volume", { valueU64: percent });
      } catch {
        // ignore
      }
    },
    [nowPlaying.source]
  );

  const handleVolumeRef = useRef(handleVolume);
  handleVolumeRef.current = handleVolume;

  const handleSetSleepTimer = useCallback(
    (mode: "off" | "countdown" | "end_of_track", minutes = 15) => {
      if (mode === "off") {
        setSleepTimerMode("off");
        setSleepTimerRemainingSec(0);
        showToast("Temporizador cancelado");
        return;
      }
      if (mode === "end_of_track") {
        setSleepTimerMode("end_of_track");
        setSleepTimerRemainingSec(0);
        showToast("La música se pausará al terminar esta pista");
        return;
      }
      preSleepVolumeRef.current = nowPlayingRef.current.volume_percent || localVolumeRef.current || 80;
      setSleepTimerMode("countdown");
      setSleepTimerRemainingSec(minutes * 60);
      showToast(`Temporizador configurado: ${minutes} min`);
    },
    [showToast]
  );

  useEffect(() => {
    if (sleepTimerMode !== "countdown") return;
    const id = window.setInterval(() => {
      setSleepTimerRemainingSec((prev) => {
        if (prev <= 1) {
          if (localActiveTrackRef.current) {
            audioEngine.pause();
            audioEngine.setVolume(preSleepVolumeRef.current);
          } else {
            void api.mediaControl("pause").catch(() => {});
          }
          setNowPlaying((p) => ({ ...p, is_playing: false, volume_percent: preSleepVolumeRef.current }));
          setLocalVolume(preSleepVolumeRef.current);
          setSleepTimerMode("off");
          showToast("Temporizador de apagado finalizado");
          return 0;
        }
        const next = prev - 1;
        if (next <= 3) {
          const faded = Math.max(0, Math.round(preSleepVolumeRef.current * (next / 4)));
          audioEngine.setVolume(faded);
          setNowPlaying((p) => ({ ...p, volume_percent: faded }));
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimerMode, showToast]);

  const handleToggleShuffle = async () => {
    const next = !nowPlaying.shuffle;
    localShuffleRef.current = next;
    setNowPlaying((p) => ({ ...p, shuffle: next }));
    if (nowPlaying.source === "local" || nowPlaying.source === "youtube") {
      showToast(next ? "Modo aleatorio activado" : "Modo aleatorio desactivado");
      return;
    }
    try {
      await api.mediaControl("shuffle", { valueBool: next });
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleCycleRepeat = async () => {
    const next: "off" | "context" | "track" =
      nowPlaying.repeat_mode === "off"
        ? "context"
        : nowPlaying.repeat_mode === "context"
          ? "track"
          : "off";
    localRepeatRef.current = next;
    setNowPlaying((p) => ({ ...p, repeat_mode: next }));
    if (nowPlaying.source === "local" || nowPlaying.source === "youtube") {
      showToast(
        next === "track"
          ? "Repetir canción actual"
          : next === "context"
            ? "Repetir cola/playlist"
            : "Repetición desactivada"
      );
      return;
    }
    try {
      await api.mediaControl("repeat", { valueStr: next });
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleToggleLike = async () => {
    const tr = nowPlaying.track;
    if (!tr || !spotifyConnected || tr.source !== "spotify_api") return;
    const next = !nowPlaying.is_liked;
    setNowPlaying((p) => ({ ...p, is_liked: next }));
    try {
      await api.spotifySetLiked(tr.id, next);
      showToast(next ? "Guardada en Favoritos" : "Quitada de Favoritos");
    } catch (e) {
      showToast(String(e));
    }
  };

  const refreshQueue = useCallback(async () => {
    if (!spotifyConnected && !soloistStatus?.paired && !builtinReady) return;
    setQueueLoading(true);
    try {
      setQueue(await api.spotifyGetQueue());
    } catch {
      // ignore
    } finally {
      setQueueLoading(false);
    }
  }, [spotifyConnected, soloistStatus?.paired, builtinReady]);

  const handlePlayTrack = async (
    track: TrackInfo,
    contextUri?: string,
    upcoming?: TrackInfo[]
  ) => {
    // Record recent Spotify playlist immediately when playing from playlist context
    if (contextUri && contextUri.startsWith("spotify:playlist:")) {
      const plId = contextUri.replace("spotify:playlist:", "");
      const matched = playlists.find((p) => p.id === plId || p.uri === contextUri);
      if (matched) {
        recordRecentPlaylistActivity({
          id: matched.id,
          uri: matched.uri,
          name: matched.name,
          subtitle: matched.owner || "Spotify",
          cover_url: matched.cover_url,
          track_count: matched.track_count,
          source: "spotify_api",
        });
      } else if (track.uri === contextUri) {
        recordRecentPlaylistActivity({
          id: plId,
          uri: contextUri,
          name: track.title,
          subtitle: track.artist || "Spotify",
          cover_url: track.cover_url,
          track_count: 0,
          source: "spotify_api",
        });
      }
    }

    if (track.source === "youtube") {
      const port = await resolveMediaPort();
      if (port <= 0) {
        showToast("El servidor de audio local aún se está iniciando. Intenta de nuevo en un segundo.");
        return;
      }
      // Pause Spotify asynchronously ONLY if Spotify is actually playing (zero blocking latency!)
      if (nowPlayingRef.current.source === "spotify_api" && nowPlayingRef.current.is_playing) {
        void api.mediaControl("pause").catch(() => {});
      }
      const isRadioMode =
        contextUri === "ytm:radio" || !upcoming || upcoming.length === 0;
      const nextQueue = upcoming && upcoming.length > 0 ? [track, ...upcoming] : [track];
      localActiveTrackRef.current = track;
      ytmQueueRef.current = nextQueue;
      setYtmQueueMode(isRadioMode ? "radio" : "playlist");
      if (isRadioMode) {
        setYtmRadioSeed(track);
      } else if (contextUri?.startsWith("ytm:playlist:")) {
        setYtmRadioSeed(null);
      }
      setLocalActiveTrack(track);
      setYtmQueue(nextQueue);
      setYtmCodecLabel(null);
      audioEngine.setVolume(localVolume);
      audioEngine.setEq(settings.eq_enabled, settings.eq_bands);
      setNowPlaying((prev) => ({
        ...prev,
        is_playing: true,
        source: "youtube",
        track,
        progress_ms: 0,
        duration_ms: track.duration_ms || prev.duration_ms,
        volume_percent: localVolume,
        shuffle: localShuffleRef.current,
        repeat_mode: localRepeatRef.current,
        device_name: isRadioMode
          ? "Rustify · YouTube Music Radio"
          : "Rustify · YouTube Music",
        accent_color: { r: 255, g: 78, b: 69 },
      }));
      setPlaybackProgressMs(0);
      pushRecentTrackOptimistic(track);
      prefetchUpcomingYtm(nextQueue, 0, port);
      void api.reportPlaybackActivity(track, true, 0, track.duration_ms).catch(() => {});
      try {
        await audioEngine.playUrl(ytmStreamUrl(port, track.id));
        void api
          .ytmGetStreamCodec(track.id)
          .then((codec) => {
            if (localActiveTrackRef.current?.id === track.id) setYtmCodecLabel(codec);
          })
          .catch(() => {});
        // Populate personalized Auto-Radio recommendations & prefetch next 2 tracks in background
        if (isRadioMode && (!upcoming || upcoming.length === 0)) {
          void api
            .ytmGetRadio(track.id, track.artist, track.title)
            .then((radioTracks) => {
              if (
                localActiveTrackRef.current?.id === track.id &&
                radioTracks.length > 0
              ) {
                const autoQueue = [track, ...radioTracks];
                ytmQueueRef.current = autoQueue;
                setYtmQueue(autoQueue);
                prefetchUpcomingYtm(autoQueue, 0, port);
              }
            })
            .catch(() => {});
        }
      } catch (e) {
        showToast(`No se pudo reproducir YouTube Music: ${String(e)}`);
      }
      return;
    }

    if (track.source === "subsonic" || track.source === "jellyfin" || track.source === "deezer") {
      const port = await resolveMediaPort();
      if (port <= 0) {
        showToast("El servidor de audio local aún se está iniciando.");
        return;
      }
      if (nowPlayingRef.current.source === "spotify_api" && nowPlayingRef.current.is_playing) {
        void api.mediaControl("pause").catch(() => {});
      }
      localActiveTrackRef.current = track;
      setLocalActiveTrack(track);
      setYtmCodecLabel(null);
      audioEngine.setVolume(localVolume);
      audioEngine.setEq(settings.eq_enabled, settings.eq_bands);
      const nextQueue = upcoming && upcoming.length > 0 ? [track, ...upcoming] : [track];
      ytmQueueRef.current = nextQueue;
      setYtmQueue(nextQueue);
      setNowPlaying((prev) => ({
        ...prev,
        is_playing: true,
        source: track.source,
        track,
        progress_ms: 0,
        duration_ms: track.duration_ms || prev.duration_ms,
        volume_percent: localVolume,
        shuffle: localShuffleRef.current,
        repeat_mode: localRepeatRef.current,
        device_name:
          track.source === "subsonic"
            ? "Rustify · Subsonic"
            : track.source === "jellyfin"
              ? "Rustify · Jellyfin"
              : "Rustify · Deezer",
      }));
      setPlaybackProgressMs(0);
      pushRecentTrackOptimistic(track);
      try {
        let streamUrl = "";
        if (track.source === "subsonic") {
          streamUrl = subsonicStreamUrl(port, track.id);
        } else if (track.source === "jellyfin") {
          streamUrl = jellyfinStreamUrl(port, track.id);
        } else {
          const vid = await api.deezerResolvePlay(track.artist, track.title);
          streamUrl = ytmStreamUrl(port, vid);
        }
        await audioEngine.playUrl(streamUrl);
        void api.reportPlaybackActivity(track, true, 0, track.duration_ms).catch(() => {});
      } catch (e) {
        showToast(`No se pudo reproducir desde ${track.source}: ${String(e)}`);
      }
      return;
    }

    if (track.source === "local" && track.local_path) {
      const port = await resolveMediaPort();
      if (port <= 0) return;
      if (nowPlayingRef.current.source === "spotify_api" && nowPlayingRef.current.is_playing) {
        void api.mediaControl("pause").catch(() => {});
      }
      localActiveTrackRef.current = track;
      setLocalActiveTrack(track);
      setYtmCodecLabel(null);
      audioEngine.setVolume(localVolume);
      audioEngine.setEq(settings.eq_enabled, settings.eq_bands);
      pushRecentTrackOptimistic(track);
      try {
        await audioEngine.playUrl(mediaFileUrl(port, track.local_path));
        void api
          .reportPlaybackActivity(track, true, 0, track.duration_ms)
          .catch(() => {});
      } catch (e) {
        showToast(`No se pudo reproducir el archivo: ${String(e)}`);
      }
      return;
    }

    localActiveTrackRef.current = null;
    audioEngine.pause();
    setLocalActiveTrack(null);
    setYtmRadioSeed(null);
    setYtmCodecLabel(null);
    // Instant optimistic UI feedback when clicking a Spotify track
    if (track.uri.startsWith("spotify:track:")) {
      pushRecentTrackOptimistic(track);
      setNowPlaying((prev) => ({
        ...prev,
        is_playing: true,
        source: "spotify_api",
        track,
        progress_ms: 0,
        duration_ms: track.duration_ms || prev.duration_ms,
      }));
      setPlaybackProgressMs(0);
    }
    try {
      const mode = await api.spotifyPlayTrack(track, upcoming ?? null, contextUri ?? null);
      // Sonora-style Smart Bridge: Spotify track seamlessly played via fast YTM RAM spooler!
      if (mode.startsWith("ytm_bridge:")) {
        const videoId = mode.slice("ytm_bridge:".length).trim();
        const port = await resolveMediaPort();
        if (videoId && port > 0) {
          const bridgedTrack: TrackInfo = {
            ...track,
            id: videoId,
            source: "youtube",
          };
          localActiveTrackRef.current = bridgedTrack;
          setLocalActiveTrack(bridgedTrack);
          setYtmQueue([bridgedTrack]);
          ytmQueueRef.current = [bridgedTrack];
          audioEngine.setVolume(localVolume);
          audioEngine.setEq(settings.eq_enabled, settings.eq_bands);
          setNowPlaying((prev) => ({
            ...prev,
            is_playing: true,
            source: "youtube",
            track: bridgedTrack,
            progress_ms: 0,
            duration_ms: track.duration_ms || prev.duration_ms,
            volume_percent: localVolume,
            device_name: "Smart Bridge · YT Music",
          }));
          await audioEngine.playUrl(ytmStreamUrl(port, videoId));
          void api
            .ytmGetStreamCodec(videoId)
            .then((codec) => {
              if (localActiveTrackRef.current?.id === videoId) setYtmCodecLabel(codec);
            })
            .catch(() => {});
          showToast(`Smart Bridge · ${track.title}`);
          return;
        }
      }
      if (spotifyConnected) {
        window.setTimeout(() => {
          void api
            .spotifyGetRecentlyPlayed()
            .then((rec) => {
              if (rec.length > 0) setRecentTracks(rec);
            })
            .catch(() => {});
        }, 2000);
      }
      window.setTimeout(() => void refreshQueue(), 500);
      showToast(
        mode === "soloist"
          ? `Reproduciendo en Soloist: ${track.title}`
          : mode === "native"
            ? `Reproduciendo en Rustify (320k): ${track.title}`
            : `Reproduciendo: ${track.title}`
      );
    } catch (e) {
      setNowPlaying((prev) => ({ ...prev, is_playing: false }));
      showToast(String(e));
    }
  };

  const handleStartRadio = useCallback(
    async (track: TrackInfo) => {
      try {
        showToast(`Generando radio recomendada para ${track.title}…`);
        if (track.source === "youtube") {
          const radioTracks = await api.ytmGetRadio(track.id, track.artist, track.title);
          if (radioTracks.length === 0) {
            showToast("No se encontraron pistas similares en YouTube Music.");
            return;
          }
          setYtmQueueMode("radio");
          setYtmRadioSeed(track);
          showToast(`Radio iniciada · ${radioTracks.length} pistas recomendadas`);
          await handlePlayTrackRef.current(track, "ytm:radio", radioTracks);
          return;
        }
        const radioTracks = await api.spotifyGetRadio(
          track.id,
          track.artist_id,
          track.artist
        );
        if (radioTracks.length === 0) {
          showToast("No se encontraron pistas similares para la radio.");
          return;
        }
        await handlePlayTrackRef.current(radioTracks[0], undefined, radioTracks.slice(1));
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast]
  );

  const handlePlaySpotifyPlaylist = useCallback(
    (pl: PlaylistSummary) => {
      recordRecentPlaylistActivity({
        id: pl.id,
        uri: pl.uri,
        name: pl.name,
        subtitle: pl.owner || "Spotify",
        cover_url: pl.cover_url,
        track_count: pl.track_count,
        source: "spotify_api",
      });
      void handlePlayTrackRef.current(
        {
          id: pl.id,
          uri: pl.uri,
          title: pl.name,
          artist: pl.owner,
          album: "",
          duration_ms: 0,
          cover_url: pl.cover_url,
          source: "spotify_api",
          local_path: null,
          explicit: false,
        },
        pl.uri
      );
    },
    [recordRecentPlaylistActivity]
  );

  const handlePlayYtmPlaylist = useCallback(
    (pl: YtmPlaylist, startIndex = 0, shuffle = false) => {
      if (pl.tracks.length === 0) {
        showToast("Esta playlist está vacía.");
        return;
      }
      const list = shuffle
        ? [...pl.tracks].sort(() => Math.random() - 0.5)
        : pl.tracks;
      const idx = Math.max(0, Math.min(startIndex, list.length - 1));
      const first = list[idx];
      const upcoming = shuffle ? list.slice(1) : list.slice(idx + 1);

      recordRecentPlaylistActivity({
        id: pl.id,
        uri: `ytm:playlist:${pl.id}`,
        name: pl.name,
        subtitle: `${pl.tracks.length} canciones · YouTube Music`,
        cover_url: pl.cover_url || pl.tracks.find((t) => t.cover_url)?.cover_url || null,
        track_count: pl.tracks.length,
        source: "youtube",
      });
      void api.ytmMarkPlaylistPlayed(pl.id).catch(() => {});
      void handlePlayTrackRef.current(first, `ytm:playlist:${pl.id}`, upcoming);
    },
    [recordRecentPlaylistActivity, showToast]
  );

  const handleCreateYtmPlaylist = useCallback(
    async (name: string, description: string, initialTracks: TrackInfo[] = []) => {
      try {
        const created = await api.ytmCreatePlaylist(name, description, initialTracks);
        setYtmPlaylists((prev) => [created, ...prev]);
        showToast(
          initialTracks.length > 0
            ? `Playlist "${created.name}" creada con ${created.tracks.length} canciones`
            : `Playlist "${created.name}" creada`
        );
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast]
  );

  const handleRenameYtmPlaylist = useCallback(
    async (playlistId: string, name: string, description: string) => {
      try {
        const updated = await api.ytmRenamePlaylist(playlistId, name, description);
        setYtmPlaylists((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        showToast(`Playlist actualizada: ${updated.name}`);
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast]
  );

  const handleDeleteYtmPlaylist = useCallback(
    async (playlistId: string) => {
      try {
        await api.ytmDeletePlaylist(playlistId);
        setYtmPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
        setSelectedYtmPlaylistId((cur) => (cur === playlistId ? null : cur));
        setRecentPlaylists((prev) =>
          prev.filter((r) => !(r.id === playlistId && r.source === "youtube"))
        );
        showToast("Playlist eliminada");
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast]
  );

  const handleAddTrackToYtmPlaylist = useCallback(
    async (playlistId: string, track: TrackInfo) => {
      try {
        const updated = await api.ytmAddTrackToPlaylist(playlistId, track);
        setYtmPlaylists((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        showToast(`Añadida a "${updated.name}"`);
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast]
  );

  const handleRemoveTrackFromYtmPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      try {
        const updated = await api.ytmRemoveTrackFromPlaylist(playlistId, trackId);
        setYtmPlaylists((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast]
  );

  const handleReorderYtmPlaylistTrack = useCallback(
    async (playlistId: string, fromIndex: number, toIndex: number) => {
      try {
        const updated = await api.ytmReorderPlaylistTrack(playlistId, fromIndex, toIndex);
        setYtmPlaylists((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast]
  );

  const handleAddToQueue = async (track: TrackInfo) => {
    if (track.source === "youtube") {
      setYtmQueue((prev) => [...prev, track]);
      showToast(`Añadida a la cola de YouTube Music: ${track.title}`);
      return;
    }
    try {
      await api.spotifyAddToQueue(track);
      void refreshQueue();
      showToast(`Añadida a la cola: ${track.title}`);
    } catch (e) {
      showToast(String(e));
    }
  };

  const refreshDevices = useCallback(async () => {
    if (!spotifyConnected) return;
    setDevicesLoading(true);
    try {
      setDevices(await api.spotifyGetDevices());
    } catch (e) {
      showToast(String(e));
    } finally {
      setDevicesLoading(false);
    }
  }, [spotifyConnected, showToast]);

  const handleApplyToDesktop = async (item: WallpaperItem) => {
    try {
      await api.applyWallpaperToDesktop(item.folder_path, settings.wallpaper.monitor_index);
      showToast(`Aplicado en Wallpaper Engine: ${item.title}`);
      window.setTimeout(() => void rescanWallpapers(), 1400);
    } catch (e) {
      showToast(String(e));
    }
  };

  // Global keyboard shortcuts (Sonora navigation + media controls)
  const mutePrevVolRef = useRef(80);
  useEffect(() => {
    if (!hasSpotifySession(soloistStatus) && !localActiveTrack && !guestMode) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT");

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteOpen((p) => !p);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setZenMode(false);
        setActiveTab("search");
        return;
      }

      if (e.key === "Escape") {
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
          return;
        }
        if (addToPlaylistTracks.length > 0) {
          e.preventDefault();
          setAddToPlaylistTracks([]);
          return;
        }
        if (coverLightbox) {
          e.preventDefault();
          setCoverLightbox(null);
          return;
        }
        if (paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
          return;
        }
        if (appleFullscreenRef.current) {
          e.preventDefault();
          void toggleAppleFullscreen(false);
          return;
        }
      }

      if (typing) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void api.mystifyUndoQueue().then((undone) => {
          if (undone) {
            showToast("Cambio en cola deshecho (Ctrl+Z)");
            void refreshQueue();
          }
        }).catch(() => {});
        return;
      }

      if (e.key === "F11") {
        e.preventDefault();
        void toggleAppleFullscreen();
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((s) => !s);
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        setZenMode(false);
        setActiveTab("search");
      } else if (e.altKey && e.key >= "1" && e.key <= "6") {
        e.preventDefault();
        setZenMode(false);
        const tabs: NavTab[] = ["home", "now", "search", "youtube", "library", "history"];
        setActiveTab(tabs[Number(e.key) - 1] ?? "home");
      } else if ((e.ctrlKey || e.metaKey) && e.key === "ArrowRight") {
        e.preventDefault();
        void handleNext();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "ArrowLeft") {
        e.preventDefault();
        void handlePrev();
      } else if (e.shiftKey && e.key === "ArrowRight") {
        e.preventDefault();
        void handleSeek(Math.min(nowPlayingRef.current.duration_ms || 9999999, getPlaybackProgressMs() + 10000));
      } else if (e.shiftKey && e.key === "ArrowLeft") {
        e.preventDefault();
        void handleSeek(Math.max(0, getPlaybackProgressMs() - 10000));
      } else if (e.code === "Space") {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key.toLowerCase() === "m" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const curVol = nowPlayingRef.current.volume_percent;
        if (curVol > 0) {
          mutePrevVolRef.current = curVol;
          void handleVolume(0);
        } else {
          void handleVolume(mutePrevVolRef.current || 80);
        }
      } else if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        void toggleAppleFullscreen();
      } else if (e.key.toLowerCase() === "w") {
        setZenMode(false);
        setActiveTab("wallpaper");
      } else if (e.key.toLowerCase() === "l") {
        setZenMode(false);
        setActiveTab((t) => (t === "lyrics" ? "now" : "lyrics"));
      } else if (e.key.toLowerCase() === "q") {
        setQueueOpen((prev) => {
          const next = !prev;
          if (next) void refreshQueue();
          return next;
        });
      } else if (e.key.toLowerCase() === "z") {
        setZenMode((z) => !z);
        setActiveTab("now");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    handleTogglePlay,
    handleNext,
    handlePrev,
    handleSeek,
    handleVolume,
    refreshQueue,
    toggleAppleFullscreen,
    soloistStatus,
    localActiveTrack,
    guestMode,
    shortcutsOpen,
    addToPlaylistTracks.length,
    coverLightbox,
    paletteOpen,
  ]);

  // Debounced refresh of recent tracks & playlists when visiting Home or Library
  useEffect(() => {
    if (activeTab !== "home" && activeTab !== "library") return;
    const now = Date.now();
    if (now - lastHomeRefreshRef.current < 25000) return;
    lastHomeRefreshRef.current = now;
    void api.getRecentPlaylists().then(setRecentPlaylists).catch(() => {});
    if (spotifyConnected) {
      void Promise.all([
        api.spotifyGetPlaylists().catch(() => null),
        api.spotifyGetRecentlyPlayed().catch(() => null),
      ]).then(([pls, rec]) => {
        if (pls) setPlaylists(pls);
        if (rec && rec.length > 0) setRecentTracks(rec);
      });
    }
  }, [activeTab, spotifyConnected]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const nowPlayingRef = useRef(nowPlaying);
  nowPlayingRef.current = nowPlaying;

  const onTitleToggleZen = useCallback(() => {
    setZenMode((z) => !z);
    setActiveTab("now");
  }, []);

  const onOpenSearchTab = useCallback(() => {
    setZenMode(false);
    setActiveTab("search");
  }, []);

  const onOpenWallpaperTab = useCallback(() => {
    setZenMode(false);
    setActiveTab("wallpaper");
  }, []);

  const onOpenSettingsTab = useCallback(() => {
    setZenMode(false);
    setActiveTab("settings");
  }, []);

  const onOpenEqualizerTab = useCallback(() => {
    setZenMode(false);
    setActiveTab("equalizer");
  }, []);

  const onOpenLibraryRoot = useCallback(() => {
    setZenMode(false);
    setSelectedPlaylist(null);
    setActiveTab("library");
  }, []);

  const onSidebarSelectTab = useCallback((tab: NavTab) => {
    setZenMode(false);
    if (tab === "library") {
      setSelectedPlaylist(null);
      setLibrarySection(null);
    }
    setActiveTab(tab);
  }, []);

  const onSidebarSelectPlaylist = useCallback((pl: PlaylistSummary) => {
    setZenMode(false);
    setSelectedPlaylist(pl);
    setActiveTab("library");
  }, []);

  const onSidebarSelectYtmPlaylist = useCallback((playlistId: string | null) => {
    setZenMode(false);
    setSelectedYtmPlaylistId(playlistId);
    setActiveTab("youtube");
  }, []);

  const onRefreshRecentAll = useCallback(() => {
    lastHomeRefreshRef.current = Date.now();
    void api.getRecentPlaylists().then(setRecentPlaylists).catch(() => {});
    if (spotifyConnected) {
      void Promise.all([
        api.spotifyGetPlaylists().catch(() => null),
        api.spotifyGetRecentlyPlayed().catch(() => null),
      ]).then(([pls, rec]) => {
        if (pls) setPlaylists(pls);
        if (rec && rec.length > 0) setRecentTracks(rec);
        showToast("Recientes actualizados");
      });
    } else {
      showToast("Playlists recientes actualizadas");
    }
  }, [spotifyConnected, showToast]);

  const onSidebarToggleCollapse = useCallback(() => {
    const cur = settingsRef.current;
    persistSettings({
      ...cur,
      sidebar_collapsed: !cur.sidebar_collapsed,
    });
  }, [persistSettings]);

  const onOpenLikedShelf = useCallback(() => {
    setSelectedPlaylist(null);
    setLibrarySection("liked");
    setActiveTab("library");
  }, []);

  const handlePlayTrackRef = useRef(handlePlayTrack);
  handlePlayTrackRef.current = handlePlayTrack;
  const onPlayTrackStable = useCallback(
    (tr: TrackInfo, ctx?: string, up?: TrackInfo[]) => {
      void handlePlayTrackRef.current(tr, ctx, up);
    },
    []
  );

  const handleAddToQueueRef = useRef(handleAddToQueue);
  handleAddToQueueRef.current = handleAddToQueue;
  const onAddToQueueStable = useCallback((tr: TrackInfo) => {
    void handleAddToQueueRef.current(tr);
  }, []);

  const handleApplyToDesktopRef = useRef(handleApplyToDesktop);
  handleApplyToDesktopRef.current = handleApplyToDesktop;
  const onApplyToDesktopStable = useCallback((item: WallpaperItem) => {
    void handleApplyToDesktopRef.current(item);
  }, []);

  const onClearExternalPlaylist = useCallback(() => setSelectedPlaylist(null), []);

  const onAddLocalFolderStable = useCallback(
    (folder: string) => {
      const cur = settingsRef.current;
      const dirs = cur.local_music_dirs.includes(folder)
        ? cur.local_music_dirs
        : [...cur.local_music_dirs, folder];
      persistSettings({ ...cur, local_music_dirs: dirs });
      window.setTimeout(() => void rescanLocalMusic(), 200);
      showToast("Carpeta añadida y escaneada");
    },
    [persistSettings, rescanLocalMusic, showToast]
  );

  const onRescanLocalStable = useCallback(() => {
    void rescanLocalMusic();
  }, [rescanLocalMusic]);

  const onRescanWallpapersStable = useCallback(() => {
    void rescanWallpapers();
  }, [rescanWallpapers]);

  const onChangeEqStable = useCallback(
    (enabled: boolean, preset: string, bands: number[]) => {
      audioEngine.setEq(enabled, bands);
      const cur = settingsRef.current;
      persistSettings({
        ...cur,
        eq_enabled: enabled,
        eq_preset: preset,
        eq_bands: bands,
      });
    },
    [persistSettings]
  );

  const onChangeVisualizerStable = useCallback(
    (style: AppSettings["visualizer_style"]) => {
      const cur = settingsRef.current;
      persistSettings({ ...cur, visualizer_style: style });
    },
    [persistSettings]
  );

  const onOpenChangelogTab = useCallback(() => {
    setZenMode(false);
    setActiveTab("changelog");
  }, []);

  const onCheckUpdatesManual = useCallback(() => {
    void checkUpdatesOnline(true);
  }, [checkUpdatesOnline]);

  const onInstallUpdateStable = useCallback(() => {
    void handleInstallUpdate();
  }, [handleInstallUpdate]);

  const enableGuestMode = useCallback(() => {
    try {
      localStorage.setItem("rustify_guest_mode_v2", "1");
    } catch {
      // ignore
    }
    setGuestMode(true);
    setActiveTab("youtube");
    showToast("Entraste en modo libre (YouTube Music, Local y Fondos)");
  }, [showToast]);

  const disableGuestModeForWizard = useCallback(() => {
    try {
      localStorage.removeItem("rustify_guest_mode_v2");
    } catch {
      // ignore
    }
    setGuestMode(false);
  }, []);

  const openTrackContextMenu = useCallback((track: TrackInfo, e: React.MouseEvent) => {
    setContextMenu({ track, x: e.clientX, y: e.clientY });
  }, []);

  const handlePlayNextTrack = useCallback(
    (track: TrackInfo) => {
      if (track.source === "youtube") {
        setYtmQueue((prev) => {
          const filtered = prev.filter((t) => t.id !== track.id);
          const curIdx = localActiveTrackRef.current
            ? filtered.findIndex((t) => t.id === localActiveTrackRef.current!.id)
            : -1;
          const next = [...filtered];
          next.splice(curIdx >= 0 ? curIdx + 1 : 0, 0, track);
          ytmQueueRef.current = next;
          return next;
        });
        showToast(`Se reproducirá siguiente: ${track.title}`);
        return;
      }
      void handleAddToQueueRef.current(track);
    },
    [showToast]
  );

  const handleCopyTrackInfo = useCallback(
    (track: TrackInfo) => {
      const text = track.artist ? `${track.title} — ${track.artist}` : track.title;
      void navigator.clipboard.writeText(text).then(() => {
        showToast(`Copiado: ${text}`);
      });
    },
    [showToast]
  );

  const showOnboarding = !spotifyConnected && !builtinReady && !hasSpotifySession(soloistStatus) && !guestMode;

  const navigateTabWithHistory = useCallback(
    (tab: NavTab) => {
      onSidebarSelectTab(tab);
      setNavHistory((prev) => {
        const sliced = prev.slice(0, navIndex + 1);
        if (sliced[sliced.length - 1] === tab) return sliced;
        const next = [...sliced, tab].slice(-30);
        setNavIndex(next.length - 1);
        return next;
      });
    },
    [onSidebarSelectTab, navIndex]
  );

  const navigateBack = useCallback(() => {
    if (navIndex <= 0) return;
    const target = navHistory[navIndex - 1];
    if (target) {
      setNavIndex(navIndex - 1);
      onSidebarSelectTab(target);
    }
  }, [navHistory, navIndex, onSidebarSelectTab]);

  const navigateForward = useCallback(() => {
    if (navIndex >= navHistory.length - 1) return;
    const target = navHistory[navIndex + 1];
    if (target) {
      setNavIndex(navIndex + 1);
      onSidebarSelectTab(target);
    }
  }, [navHistory, navIndex, onSidebarSelectTab]);

  const handleMystifyDeviceConnected = useCallback(
    async (userName: string | null, product: string | null) => {
      setSpotifyConnected(true);
      setBuiltinReady(true);
      setSpotifyUser(userName);
      setSpotifyProduct(product);
      setGuestMode(false);
      const [st, legacy] = await Promise.all([
        api.mystifyStatus().catch(() => null),
        api.soloistStatus().catch(() => null),
      ]);
      if (st) setMystifyStatus(st);
      if (legacy) setSoloistStatus(legacy);
      showToast(`Conectado a Spotify como ${userName || "Listener"} (Motor Nativo Mystify)`);
    },
    [showToast]
  );

  return (
    <div
      className={`app-root ${zenMode ? "zen-mode" : ""} ${
        appleFullscreen ? "apple-fullscreen" : ""
      } layout-${settings.layout_mode || "liquid_glass"}`}
    >
      <BackgroundLayer
        mediaPort={mediaPort}
        settings={settings.wallpaper}
        weStatus={weStatus}
        wallpapers={wallpapers}
        paused={!isForeground}
      />

      {!bootstrapped ? (
        <div className="splash-screen">
          <img src={rustifyLogo} alt="Rustify" className="login-logo" />
        </div>
      ) : showOnboarding ? (
        <LoginView
          spotifyConnected={spotifyConnected}
          spotifyUser={spotifyUser}
          engineStatus={mystifyStatus}
          onConnected={handleMystifyDeviceConnected}
          onContinueWithoutSpotify={enableGuestMode}
        />
      ) : windowMode === "island" ? (
        <IslandWidgetView
          nowPlaying={nowPlaying}
          lyrics={lyrics}
          lyricsOffsetMs={settings.lyrics_offset_ms ?? 0}
          onTogglePlay={() => void handleTogglePlay()}
          onPrev={() => void handlePrev()}
          onNext={() => void handleNext()}
          onSwitchToMini={() => void switchWindowMode("mini")}
          onExitIsland={() => void switchWindowMode("full")}
        />
      ) : windowMode === "mini" ? (
        <MiniPlayerView
          nowPlaying={nowPlaying}
          onTogglePlay={() => void handleTogglePlay()}
          onPrev={() => void handlePrev()}
          onNext={() => void handleNext()}
          onSeek={(ms) => void handleSeek(ms)}
          onVolume={(v) => void handleVolume(v)}
          onSwitchToIsland={() => void switchWindowMode("island")}
          onExitMini={() => void toggleMiniPlayer(false)}
        />
      ) : (
        <>
          <TitleBar
            weStatus={weStatus}
            wallpapers={wallpapers}
            wallpaperSettings={settings.wallpaper}
            zenMode={zenMode}
            latestUpdateVersion={
              updateInfo.update_available ? updateInfo.latest_version : null
            }
            jamActive={jamStatus.active}
            jamParticipantCount={jamStatus.participants.length}
            onToggleZen={onTitleToggleZen}
            onToggleMiniPlayer={() => void toggleMiniPlayer(true)}
            onToggleIsland={() => void toggleIslandWidget(true)}
            onOpenSearch={onOpenSearchTab}
            onOpenCommandPalette={() => setPaletteOpen(true)}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onOpenWallpaper={onOpenWallpaperTab}
            onOpenChangelog={onOpenChangelogTab}
            onOpenJam={() => {
              setZenMode(false);
              setActiveTab("jam");
            }}
          />

          <div className="app-body">
            <Sidebar
              activeTab={activeTab}
              collapsed={settings.sidebar_collapsed}
              libraryViewMode={settings.library_view_mode || "list"}
              wallpaperCount={wallpapers.length}
              currentVersion={currentVersion}
              updateAvailable={updateInfo.update_available}
              spotifyConnected={spotifyConnected}
              spotifyUser={spotifyUser}
              spotifyAvatar={mystifyStatus?.avatar_url ?? null}
              playlists={playlists}
              libraryItems={libraryItems}
              ytmPlaylists={ytmPlaylists}
              selectedPlaylistId={selectedPlaylist?.id ?? null}
              selectedYtmPlaylistId={selectedYtmPlaylistId}
              isPlaying={nowPlaying.is_playing}
              soloistStatus={soloistStatus}
              builtinReady={builtinReady}
              jamActive={jamStatus.active}
              onSelectTab={navigateTabWithHistory}
              onSelectPlaylist={onSidebarSelectPlaylist}
              onOpenLiked={onOpenLikedShelf}
              onOpenAlbum={openAlbumPage}
              onOpenArtist={openArtistPage}
              onSelectYtmPlaylist={onSidebarSelectYtmPlaylist}
              onOpenImportModal={() => setImportModalOpen(true)}
              onToggleCollapse={onSidebarToggleCollapse}
              onToggleLibraryViewMode={() =>
                updateSettingsPatch({
                  library_view_mode:
                    (settings.library_view_mode || "list") === "grid" ? "list" : "grid",
                })
              }
              onNavigateBack={navigateBack}
              onNavigateForward={navigateForward}
              canGoBack={navIndex > 0}
              canGoForward={navIndex < navHistory.length - 1}
            />

            <main
              className={`main-stage ${
                activeTab === "now" || zenMode ? "transparent-stage" : ""
              }`}
            >
              {/* Mystify floating top pill search bar */}
              {!zenMode && activeTab !== "search" && activeTab !== "now" && (
                <div className="mystify-floating-search-wrap">
                  <button
                    type="button"
                    className="mystify-floating-search-pill"
                    onClick={() => navigateTabWithHistory("search")}
                    title="Buscar en Spotify, YouTube Music o Local (Ctrl+K)"
                  >
                    <SearchIcon size={15} />
                    <span>Buscar en Spotify, álbumes, artistas…</span>
                    <kbd>Ctrl+K</kbd>
                  </button>
                </div>
              )}

              <ErrorBoundary scope={activeTab} onReset={() => setActiveTab("home")}>
              {activeTab === "home" && (
                <HomeView
                  spotifyConnected={spotifyConnected}
                  spotifyUser={spotifyUser}
                  mystifyHome={mystifyHome}
                  activeHomeFacet={homeFacet}
                  onChangeHomeFacet={(f) => setHomeFacet(f)}
                  playlists={playlists}
                  ytmPlaylists={ytmPlaylists}
                  recentPlaylists={recentPlaylists}
                  recentTracks={recentTracks}
                  topTracks={topTracks}
                  likedTracks={likedTracks}
                  localTracks={localTracks}
                  soloistStatus={soloistStatus}
                  builtinReady={builtinReady}
                  activeTrackId={nowPlaying.track?.id ?? null}
                  isPlaying={nowPlaying.is_playing}
                  formatLabel={nowPlaying.format_label}
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onOpenPlaylist={onSidebarSelectPlaylist}
                  onPlayPlaylist={handlePlaySpotifyPlaylist}
                  onOpenYtmPlaylist={(id) => onSidebarSelectYtmPlaylist(id)}
                  onPlayYtmPlaylist={(pl) => handlePlayYtmPlaylist(pl)}
                  onRefreshRecent={onRefreshRecentAll}
                  onOpenLiked={onOpenLikedShelf}
                  onOpenSearch={onOpenSearchTab}
                  onOpenSettings={onOpenSettingsTab}
                  onOpenWhatsNew={() => navigateTabWithHistory("whatsnew")}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
                  onTrackContextMenu={openTrackContextMenu}
                />
              )}

              {activeTab === "whatsnew" && (
                <WhatsNewView
                  releases={newReleases}
                  loading={newReleasesLoading}
                  onRefresh={() => void loadNewReleases()}
                  onOpenAlbum={(id) => openAlbumPage(id, "spotify_api")}
                  onPlayAlbum={(al) => {
                    void api.spotifyPlayUri(al.uri, null).catch((e) => showToast(String(e)));
                  }}
                />
              )}

              {activeTab === "now" && (
                <NowPlayingView
                  nowPlaying={nowPlaying}
                  lyrics={lyrics}
                  lyricsLoading={lyricsLoading}
                  romanizationEnabled={settings.lyrics_romanization}
                  queue={
                    nowPlaying.source === "youtube" && localActiveTrack
                      ? {
                          currently_playing: localActiveTrack,
                          queue: ytmQueue.filter((t) => t.id !== localActiveTrack.id),
                        }
                      : queue
                  }
                  visualizerStyle={settings.visualizer_style}
                  zenMode={zenMode}
                  themePreset={settings.theme_preset}
                  showYtmComments={settings.ytm_show_comments !== false}
                  spotifyConnected={spotifyConnected}
                  soloistPaired={soloistStatus?.paired ?? false}
                  builtinReady={builtinReady}
                  onToggleZen={() => setZenMode((z) => !z)}
                  onOpenFullscreen={() => void toggleAppleFullscreen(true)}
                  onSeek={(ms) => void handleSeek(ms)}
                  onToggleLike={() => void handleToggleLike()}
                  onPlayTrack={onPlayTrackStable}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
                  onStartRadio={(tr) => void handleStartRadio(tr)}
                  onAddToYtmPlaylist={(tr) => setAddToPlaylistTracks([tr])}
                  onOpenCoverLightbox={(url, title, subtitle) =>
                    setCoverLightbox({ url, title, subtitle })
                  }
                  onOpenSearch={onOpenSearchTab}
                  onOpenLibrary={onOpenLibraryRoot}
                  onOpenSettings={onOpenSettingsTab}
                  onOpenWallpaper={onOpenWallpaperTab}
                  onOpenEqualizer={onOpenEqualizerTab}
                />
              )}

              {activeTab === "search" && (
                <SearchView
                  spotifyConnected={spotifyConnected}
                  localTracks={localTracks}
                  externalQuery={extSearchQuery}
                  hideExplicit={Boolean(settings.hide_explicit)}
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onStartRadio={(tr) => void handleStartRadio(tr)}
                  onTrackContextMenu={openTrackContextMenu}
                  onOpenSettings={onOpenSettingsTab}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
                  onResolveLink={handleResolveMusicLink}
                />
              )}

              {activeTab === "youtube" && (
                <YouTubeMusicView
                  activeTrackId={nowPlaying.track?.id ?? null}
                  externalQuery={extSearchQuery}
                  favorites={ytmFavorites}
                  favoriteIds={ytmFavoriteIds}
                  playlists={ytmPlaylists}
                  selectedPlaylistId={selectedYtmPlaylistId}
                  autoRadioEnabled={settings.ytm_auto_radio}
                  hideExplicit={Boolean(settings.hide_explicit)}
                  spotifyConnected={spotifyConnected}
                  spotifyPlaylists={playlists}
                  onRefreshYtmPlaylists={async () => {
                    const updated = await api.ytmListPlaylists();
                    setYtmPlaylists(updated);
                  }}
                  onResolveLink={handleResolveMusicLink}
                  onSelectPlaylist={setSelectedYtmPlaylistId}
                  onToggleAutoRadio={() => {
                    const next = !settings.ytm_auto_radio;
                    updateSettingsPatch({ ytm_auto_radio: next });
                    showToast(
                      next
                        ? "Auto-Radio activada: cada canción generará recomendaciones"
                        : "Auto-Radio desactivada"
                    );
                  }}
                  onToggleFavorite={toggleYtmFavorite}
                  onAddToPlaylist={(tr) => setAddToPlaylistTracks([tr])}
                  onCreatePlaylist={(name, desc) => handleCreateYtmPlaylist(name, desc)}
                  onRenamePlaylist={handleRenameYtmPlaylist}
                  onDeletePlaylist={handleDeleteYtmPlaylist}
                  onRemoveTrackFromPlaylist={handleRemoveTrackFromYtmPlaylist}
                  onReorderPlaylistTrack={handleReorderYtmPlaylistTrack}
                  onPlayPlaylist={handlePlayYtmPlaylist}
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onStartRadio={(tr) => void handleStartRadio(tr)}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
                  onTrackContextMenu={openTrackContextMenu}
                  onOpenImportModal={() => setImportModalOpen(true)}
                  onShowToast={showToast}
                />
              )}

              {activeTab === "providers" && (
                <ProvidersView
                  settings={settings}
                  activeTrackId={nowPlaying.track?.id ?? null}
                  onPlayTrack={onPlayTrackStable}
                  onPlayRadioStation={async (st: RadioStation) => {
                    const port = await resolveMediaPort();
                    if (port <= 0) return;
                    if (nowPlayingRef.current.source === "spotify_api" && nowPlayingRef.current.is_playing) {
                      void api.mediaControl("pause").catch(() => {});
                    }
                    const radioTrack: TrackInfo = {
                      id: st.id,
                      uri: `radio:station:${st.id}`,
                      title: st.name,
                      artist: [st.country, st.tags.split(",")[0]].filter(Boolean).join(" · ") || "Radio en vivo",
                      album: `${st.codec} ${st.bitrate ? `${st.bitrate}k` : "LIVE"}`,
                      duration_ms: 0,
                      cover_url: st.favicon,
                      source: "radio",
                      local_path: null,
                      explicit: false,
                    };
                    localActiveTrackRef.current = radioTrack;
                    setLocalActiveTrack(radioTrack);
                    setYtmCodecLabel(`${st.codec} ${st.bitrate ? `${st.bitrate}k` : "LIVE"}`);
                    audioEngine.setVolume(localVolume);
                    audioEngine.setEq(settings.eq_enabled, settings.eq_bands);
                    setNowPlaying((prev) => ({
                      ...prev,
                      is_playing: true,
                      source: "radio",
                      track: radioTrack,
                      progress_ms: 0,
                      duration_ms: 0,
                      volume_percent: localVolume,
                      device_name: "Rustify · Radio en vivo",
                    }));
                    try {
                      await audioEngine.playUrl(radioStreamUrl(port, st.stream_url));
                      void api.reportPlaybackActivity(radioTrack, true, 0, 0).catch(() => {});
                      showToast(`Radio en vivo · ${st.name}`);
                    } catch (e) {
                      showToast(`No se pudo sintonizar ${st.name}: ${String(e)}`);
                    }
                  }}
                  onUpdateSettings={updateSettingsPatch}
                  onShowToast={showToast}
                />
              )}

              {activeTab === "plugins" && (
                <PluginsView
                  settings={settings}
                  soloistStatus={soloistStatus}
                  builtinReady={builtinReady}
                  onUpdateSettings={updateSettingsPatch}
                  onNavigateTab={(tab) => {
                    setZenMode(false);
                    setActiveTab(tab);
                  }}
                  onPluginsChanged={() => setPluginCssTick((v) => v + 1)}
                  onShowToast={showToast}
                />
              )}

              {activeTab === "library" && (
                <LibraryView
                  spotifyConnected={spotifyConnected}
                  playlists={playlists}
                  externalPlaylist={selectedPlaylist}
                  externalSection={librarySection}
                  localTracks={localTracks}
                  activeTrackId={nowPlaying.track?.id ?? null}
                  onClearExternalPlaylist={onClearExternalPlaylist}
                  onSelectPlaylist={setSelectedPlaylist}
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onAddLocalFolder={onAddLocalFolderStable}
                  onRescanLocal={onRescanLocalStable}
                  onRefreshPlaylists={setPlaylists}
                  onOpenSettings={onOpenSettingsTab}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
                  onTrackContextMenu={openTrackContextMenu}
                  onShowToast={showToast}
                />
              )}

              {activeTab === "jam" && (
                <JamView
                  hostDisplayName={spotifyUser || "Rustify Host"}
                  jamStatus={jamStatus}
                  onStatusChange={setJamStatus}
                  onShowToast={showToast}
                />
              )}

              {activeTab === "history" && (
                <HistoryView
                  spotifyConnected={spotifyConnected}
                  activeTrackId={nowPlaying.track?.id ?? null}
                  nowPlaying={nowPlaying}
                  onPlayTrack={onPlayTrackStable}
                  onTrackContextMenu={openTrackContextMenu}
                  onOpenAlbum={openAlbumPage}
                  onOpenArtist={openArtistPage}
                />
              )}

              {activeTab === "artist" && selectedArtist && (
                <ArtistView
                  artistId={selectedArtist.id}
                  source={selectedArtist.source}
                  activeTrackId={nowPlaying.track?.id ?? null}
                  onBack={() => setActiveTab(prevTab)}
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onAddToYtmPlaylist={(tr) => setAddToPlaylistTracks([tr])}
                  onOpenAlbum={openAlbumPage}
                  onStartRadio={(tr) => void handleStartRadio(tr)}
                  onTrackContextMenu={openTrackContextMenu}
                />
              )}

              {activeTab === "album" && selectedAlbum && (
                <AlbumView
                  albumId={selectedAlbum.id}
                  source={selectedAlbum.source}
                  activeTrackId={nowPlaying.track?.id ?? null}
                  onBack={() => setActiveTab(prevTab)}
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onAddToYtmPlaylist={(tr) => setAddToPlaylistTracks([tr])}
                  onOpenArtist={openArtistPage}
                  onOpenCoverLightbox={(url, title, subtitle) =>
                    setCoverLightbox({ url, title, subtitle })
                  }
                  onTrackContextMenu={openTrackContextMenu}
                />
              )}

              {activeTab === "lyrics" && (
                <LyricsView
                  track={nowPlaying.track}
                  lyrics={lyrics}
                  loading={lyricsLoading}
                  romanizationEnabled={settings.lyrics_romanization}
                  translateLang={settings.lyrics_translate_lang || ""}
                  offsetMs={settings.lyrics_offset_ms ?? 0}
                  fontScale={settings.lyrics_font_scale ?? 1}
                  onChangeOffset={(ms) => updateSettingsPatch({ lyrics_offset_ms: ms })}
                  onChangeFontScale={(scale) => updateSettingsPatch({ lyrics_font_scale: scale })}
                  onToggleRomanization={() =>
                    updateSettingsPatch({
                      lyrics_romanization: !settings.lyrics_romanization,
                    })
                  }
                  onChangeTranslateLang={(lang) =>
                    updateSettingsPatch({ lyrics_translate_lang: lang })
                  }
                  onSeek={(ms) => void handleSeek(ms)}
                />
              )}

              {activeTab === "wallpaper" && (
                <WallpaperView
                  mediaPort={mediaPort}
                  weStatus={weStatus}
                  wallpapers={wallpapers}
                  settings={settings.wallpaper}
                  loading={weLoading}
                  onUpdateSettings={updateWallpaperSettings}
                  onRescan={onRescanWallpapersStable}
                  onApplyToDesktop={onApplyToDesktopStable}
                />
              )}

              {activeTab === "equalizer" && (
                <EqualizerView
                  eqEnabled={settings.eq_enabled}
                  eqPreset={settings.eq_preset}
                  eqBands={settings.eq_bands}
                  eqProMode={Boolean(settings.eq_pro_mode)}
                  eqBands12={settings.eq_bands_12 ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]}
                  eqAutoPreamp={settings.eq_auto_preamp !== false}
                  eqPreampDb={settings.eq_preamp_db ?? 0}
                  eqEffect={settings.eq_effect || "none"}
                  pitchSemitones={settings.pitch_semitones ?? 0}
                  pitchCurrentOnly={Boolean(settings.pitch_current_only)}
                  audioQuality={settings.audio_quality || "auto"}
                  normalizationMode={settings.normalization_mode || "normal"}
                  smartCrossfade={settings.smart_crossfade !== false}
                  audioOutputDevice={settings.audio_output_device ?? null}
                  parametricEqEnabled={Boolean(settings.parametric_eq_enabled)}
                  parametricBands={settings.parametric_bands ?? []}
                  visualizerStyle={settings.visualizer_style}
                  activeSource={nowPlaying.source}
                  crossfadeSecs={settings.crossfade_secs ?? 0}
                  normalizeVolume={Boolean(settings.normalize_volume)}
                  bassBoostDb={settings.bass_boost_db ?? 0}
                  stereoPan={settings.stereo_pan ?? 0}
                  onChangeEq={onChangeEqStable}
                  onChangeMystifyEq={(patch) => updateSettingsPatch(patch)}
                  onChangeParametricEq={(enabled, bands) =>
                    updateSettingsPatch({
                      parametric_eq_enabled: enabled,
                      parametric_bands: bands,
                    })
                  }
                  onChangeVisualizer={onChangeVisualizerStable}
                  onUpdateAudioOptions={(patch) => updateSettingsPatch(patch)}
                />
              )}

              {activeTab === "changelog" && (
                <ChangelogView
                  updateInfo={updateInfo}
                  checking={updateChecking}
                  installing={updateInstalling}
                  progress={updateProgress}
                  onCheckUpdates={onCheckUpdatesManual}
                  onInstallUpdate={onInstallUpdateStable}
                />
              )}

              {activeTab === "settings" && (
                <SettingsView
                  settings={settings}
                  clientId={settings.spotify_client_id}
                  clientSecret={settings.spotify_client_secret}
                  redirectUri={settings.spotify_redirect_uri || redirectUri}
                  spotifyConnected={spotifyConnected}
                  spotifyUser={spotifyUser}
                  spotifyProduct={spotifyProduct}
                  soloistApiKey={settings.soloist_api_key}
                  soloistExePath={settings.soloist_exe_path}
                  soloistStatus={soloistStatus}
                  builtinReady={builtinReady}
                  weStatus={weStatus}
                  jamActive={jamStatus.active}
                  guestMode={guestMode}
                  onConnectBuiltin={async () => {
                    try {
                      await api.spotifyConnectBuiltin();
                      setBuiltinReady(true);
                      showToast("Reproductor Integrado Rust (320k) activado y listo");
                    } catch (e) {
                      showToast(String(e));
                    }
                  }}
                  onDisconnectBuiltin={async () => {
                    try {
                      await api.spotifyDisconnectBuiltin();
                      setBuiltinReady(false);
                      showToast("Reproductor Integrado Rust desconectado");
                    } catch (e) {
                      showToast(String(e));
                    }
                  }}
                  onUpdateSettings={updateSettingsPatch}
                  onShowToast={showToast}
                  onLogin={async (cid, csec, redir) => {
                    try {
                      await handleSpotifyLogin(cid, csec, redir);
                    } catch (e) {
                      showToast(String(e));
                    }
                  }}
                  onRefreshSession={async () => {
                    try {
                      await handleRefreshSession();
                    } catch (e) {
                      showToast(String(e));
                    }
                  }}
                  onLoginWithRefreshToken={async (cid, rtok) => {
                    try {
                      await handleLoginWithRefreshToken("", "", cid, rtok);
                    } catch (e) {
                      showToast(String(e));
                    }
                  }}
                  onLogout={async () => {
                    await handleStopSoloist();
                    setSpotifyConnected(false);
                    setBuiltinReady(false);
                    setSpotifyUser(null);
                    setSpotifyProduct(null);
                    showToast("Sesión de Spotify cerrada");
                  }}
                  onStartSoloist={handleStartSoloistFromSettings}
                  onStopSoloist={handleStopSoloist}
                  onActivateSoloist={handleActivateSoloist}
                  onOpenSpotifyDesktop={() => void api.openSpotifyDesktop()}
                  onOpenLoginWizard={disableGuestModeForWizard}
                  onOpenJam={() => {
                    setZenMode(false);
                    setActiveTab("jam");
                  }}
                  onAddLocalFolder={onAddLocalFolderStable}
                  onRescanLocal={onRescanLocalStable}
                />
              )}
              </ErrorBoundary>
            </main>
          </div>

          <PlayerDock
            nowPlaying={nowPlaying}
            isBuffering={audioBuffering}
            ytmCodecLabel={ytmCodecLabel}
            lyricsActive={activeTab === "lyrics"}
            queueOpen={queueOpen}
            spotifyConnected={spotifyConnected}
            soloistStatus={soloistStatus}
            builtinReady={builtinReady}
            ytmFavoriteIds={ytmFavoriteIds}
            ytmRadioActive={ytmQueueMode === "radio" && Boolean(ytmRadioSeed)}
            jamActive={jamStatus.active}
            jamParticipantCount={jamStatus.participants.length}
            sleepTimerMode={sleepTimerMode}
            sleepTimerRemainingSec={sleepTimerRemainingSec}
            onSetSleepTimer={handleSetSleepTimer}
            onToggleYtmFavorite={toggleYtmFavorite}
            onAddToYtmPlaylist={(tr) => setAddToPlaylistTracks([tr])}
            onTogglePlay={() => void handleTogglePlay()}
            onPrev={() => void handlePrev()}
            onNext={() => void handleNext()}
            onSeek={(ms) => void handleSeek(ms)}
            onVolume={(v) => void handleVolume(v)}
            onToggleShuffle={() => void handleToggleShuffle()}
            onCycleRepeat={() => void handleCycleRepeat()}
            onToggleLike={() => void handleToggleLike()}
            onToggleLyrics={() => {
              setZenMode(false);
              setActiveTab((t) => (t === "lyrics" ? "now" : "lyrics"));
            }}
            onToggleQueue={() => {
              setQueueOpen((prev) => {
                const next = !prev;
                if (next) void refreshQueue();
                return next;
              });
            }}
            onOpenDevices={() => {
              setDevicesOpen(true);
              void refreshDevices();
            }}
            onOpenWallpaper={() => {
              setZenMode(false);
              setActiveTab("wallpaper");
            }}
            onOpenJam={() => {
              setZenMode(false);
              setActiveTab("jam");
            }}
            onOpenNowPlaying={() => setActiveTab("now")}
            onOpenFullscreen={() => void toggleAppleFullscreen(true)}
            onShowToast={showToast}
            shuffleMode={settings.shuffle_mode || "random"}
            onChangeShuffleMode={(mode) => {
              updateSettingsPatch({ shuffle_mode: mode });
              void api.mystifySetShuffleMode(mode).catch(() => {});
              showToast(`Modo aleatorio: ${mode}`);
            }}
            pitchSemitones={settings.pitch_semitones ?? 0}
            pitchCurrentOnly={Boolean(settings.pitch_current_only)}
            onChangePitch={(semi, only) => {
              updateSettingsPatch({ pitch_semitones: semi, pitch_current_only: only });
              void api.mystifySetPitch(semi, only).catch(() => {});
            }}
          />

          <AppleMusicFullscreen
            open={appleFullscreen}
            nowPlaying={nowPlaying}
            lyrics={lyrics}
            lyricsLoading={lyricsLoading}
            romanizationEnabled={settings.lyrics_romanization}
            lyricsOffsetMs={settings.lyrics_offset_ms ?? 0}
            spotifyConnected={spotifyConnected}
            onClose={() => void toggleAppleFullscreen(false)}
            onMinimizeWindow={() => void handleMinimizeFromFullscreen()}
            onSwitchToIsland={() => void switchWindowMode("island")}
            onChangeLyricsOffset={(ms) => updateSettingsPatch({ lyrics_offset_ms: ms })}
            onToggleRomanization={() =>
              updateSettingsPatch({
                lyrics_romanization: !settings.lyrics_romanization,
              })
            }
            onTogglePlay={() => void handleTogglePlay()}
            onPrev={() => void handlePrev()}
            onNext={() => void handleNext()}
            onSeek={(ms) => void handleSeek(ms)}
            onVolume={(v) => void handleVolume(v)}
            onToggleShuffle={() => void handleToggleShuffle()}
            onCycleRepeat={() => void handleCycleRepeat()}
            onToggleLike={() => void handleToggleLike()}
            onToggleQueue={() => {
              setQueueOpen((prev) => {
                const next = !prev;
                if (next) void refreshQueue();
                return next;
              });
            }}
          />

          <QueueDrawer
            open={queueOpen}
            queue={
              nowPlaying.source === "youtube" && localActiveTrack
                ? {
                    currently_playing: localActiveTrack,
                    queue: ytmQueue.filter((t) => t.id !== localActiveTrack.id),
                  }
                : nowPlaying.source === "local" && localActiveTrack
                  ? {
                      currently_playing: localActiveTrack,
                      queue: localTracks.filter((t) => t.id !== localActiveTrack.id),
                    }
                  : queue
            }
            loading={queueLoading}
            spotifyConnected={spotifyConnected}
            editableQueue={nowPlaying.source === "youtube" || (builtinReady && nowPlaying.source === "spotify_api")}
            radioSeed={nowPlaying.source === "youtube" && ytmQueueMode === "radio" ? ytmRadioSeed : null}
            onClose={() => setQueueOpen(false)}
            onRefresh={() => void refreshQueue()}
            onPlayTrack={(tr, idx) => {
              if (builtinReady && nowPlaying.source === "spotify_api" && typeof idx === "number") {
                void api.mystifyPlayUpcoming(idx).then(() => void refreshQueue());
              } else {
                void handlePlayTrack(tr);
              }
            }}
            onRemoveQueueIndex={(idx) => {
              if (builtinReady && nowPlaying.source === "spotify_api") {
                void api.mystifyRemoveUpcoming(idx).then(() => {
                  void refreshQueue();
                  showToast("Pista quitada de la cola (Ctrl+Z para deshacer)");
                });
                return;
              }
              if (!localActiveTrack) return;
              const upcoming = ytmQueue.filter((t) => t.id !== localActiveTrack.id);
              const removed = upcoming[idx];
              if (!removed) return;
              const next = ytmQueue.filter((t) => t.id !== removed.id);
              ytmQueueRef.current = next;
              setYtmQueue(next);
            }}
            onReorderQueue={(fromIdx, toIdx) => {
              if (builtinReady && nowPlaying.source === "spotify_api") {
                void api.mystifyMoveUpcoming(fromIdx, toIdx).then(() => void refreshQueue());
                return;
              }
              if (!localActiveTrack) return;
              const upcoming = ytmQueue.filter((t) => t.id !== localActiveTrack.id);
              if (fromIdx < 0 || toIdx < 0 || fromIdx >= upcoming.length || toIdx >= upcoming.length) return;
              const moved = [...upcoming];
              const [item] = moved.splice(fromIdx, 1);
              moved.splice(toIdx, 0, item);
              const next = [localActiveTrack, ...moved];
              ytmQueueRef.current = next;
              setYtmQueue(next);
            }}
            onClearQueue={() => {
              if (builtinReady && nowPlaying.source === "spotify_api") {
                void api.mystifyClearQueue().then(() => {
                  void refreshQueue();
                  showToast("Cola limpiada (Ctrl+Z para deshacer)");
                });
                return;
              }
              if (!localActiveTrack) return;
              const next = [localActiveTrack];
              ytmQueueRef.current = next;
              setYtmQueue(next);
              showToast("Cola siguiente vaciada");
            }}
            onUndoQueue={() => {
              void api.mystifyUndoQueue().then((ok) => {
                if (ok) {
                  void refreshQueue();
                  showToast("Cola restaurada");
                }
              });
            }}
            keepQueueOnSwitch={Boolean(settings.keep_queue_on_switch)}
            onToggleKeepQueue={(keep) => {
              updateSettingsPatch({ keep_queue_on_switch: keep });
              void api.mystifySetKeepQueue(keep).catch(() => {});
            }}
            shuffleMode={settings.shuffle_mode || "random"}
            onChangeShuffleMode={(mode) => {
              updateSettingsPatch({ shuffle_mode: mode });
              void api.mystifySetShuffleMode(mode).catch(() => {});
            }}
            onSaveQueueAsPlaylist={(allTracks) => setAddToPlaylistTracks(allTracks)}
            onRefreshRadio={(seed) => void handleStartRadio(seed)}
            onTrackContextMenu={openTrackContextMenu}
          />

          <AddToYtmPlaylistModal
            open={addToPlaylistTracks.length > 0}
            tracks={addToPlaylistTracks}
            playlists={ytmPlaylists}
            onClose={() => setAddToPlaylistTracks([])}
            onAddTrackToPlaylist={handleAddTrackToYtmPlaylist}
            onCreatePlaylistWithTracks={handleCreateYtmPlaylist}
          />

          <PlaylistImportModal
            open={importModalOpen}
            spotifyConnected={spotifyConnected}
            spotifyPlaylists={playlists}
            localTracks={localTracks}
            onClose={() => setImportModalOpen(false)}
            onCreateYtmPlaylist={handleCreateYtmPlaylist}
            onShowToast={showToast}
          />

          <TrackContextMenu
            menu={contextMenu}
            spotifyConnected={spotifyConnected}
            ytmFavoriteIds={ytmFavoriteIds}
            onClose={() => setContextMenu(null)}
            onPlayNow={onPlayTrackStable}
            onPlayNext={handlePlayNextTrack}
            onAddToQueue={onAddToQueueStable}
            onStartRadio={(tr) => void handleStartRadio(tr)}
            onToggleYtmFavorite={toggleYtmFavorite}
            onAddToYtmPlaylist={(tr) => setAddToPlaylistTracks([tr])}
            onOpenArtist={openArtistPage}
            onOpenAlbum={openAlbumPage}
            onCopyInfo={handleCopyTrackInfo}
          />

          <ShortcutsModal
            open={shortcutsOpen}
            onClose={() => setShortcutsOpen(false)}
          />

          <CommandPalette
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            onSelectTab={(tab) => {
              setZenMode(false);
              setActiveTab(tab);
            }}
            onSearchQuery={(q, target) => {
              setZenMode(false);
              setExtSearchQuery(q);
              setActiveTab(target);
            }}
            onTogglePlay={() => void handleTogglePlay()}
            onNext={() => void handleNext()}
            onPrev={() => void handlePrev()}
            onToggleFullscreen={() => void toggleAppleFullscreen()}
            onToggleZen={() => {
              setZenMode((z) => !z);
              setActiveTab("now");
            }}
            onToggleMiniPlayer={() => void toggleMiniPlayer()}
            onToggleIsland={() => void toggleIslandWidget()}
            onSetSleepTimer={handleSetSleepTimer}
            onToggleRomanization={() =>
              updateSettingsPatch({ lyrics_romanization: !settings.lyrics_romanization })
            }
            onToggleDiscordRpc={() =>
              updateSettingsPatch({ discord_rpc_enabled: !settings.discord_rpc_enabled })
            }
            onSelectTheme={(preset) => {
              updateSettingsPatch({ theme_preset: preset });
              showToast(`Tema cambiado a: ${preset}`);
            }}
          />

          <CoverLightbox
            open={Boolean(coverLightbox)}
            imageUrl={coverLightbox?.url ?? null}
            title={coverLightbox?.title ?? ""}
            subtitle={coverLightbox?.subtitle ?? ""}
            onClose={() => setCoverLightbox(null)}
          />

          <DevicesModal
            open={devicesOpen}
            devices={devices}
            loading={devicesLoading}
            spotifyConnected={spotifyConnected}
            onClose={() => setDevicesOpen(false)}
            onRefresh={() => void refreshDevices()}
            onTransfer={async (deviceId) => {
              try {
                await api.spotifyTransferPlayback(deviceId, true);
                setDevicesOpen(false);
                showToast("Reproducción transferida");
              } catch (e) {
                showToast(String(e));
              }
            }}
          />
        </>
      )}

      {floatingReactions.length > 0 && (
        <div className="jam-reaction-stage" aria-hidden="true">
          {floatingReactions.map((r) => (
            <div key={r.id} className="jam-reaction-bubble">
              <span style={{ fontSize: 18 }}>{r.emoji}</span>
              <span style={{ color: "var(--ink-secondary)", fontSize: 11.5 }}>{r.sender}</span>
            </div>
          ))}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
