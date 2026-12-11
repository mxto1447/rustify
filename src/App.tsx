import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasSpotifySession } from "./session";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalSize, PhysicalSize } from "@tauri-apps/api/window";
import { api, isTauriRuntime, mediaFileUrl, ytmStreamUrl } from "./api";
import { audioEngine } from "./audioEngine";
import { ytmPlayer } from "./ytmPlayer";
import rustifyLogo from "./assets/rustify-logo.png";
import { AlbumView } from "./components/AlbumView";
import { AppleMusicFullscreen } from "./components/AppleMusicFullscreen";
import { ArtistView } from "./components/ArtistView";
import { BackgroundLayer } from "./components/BackgroundLayer";
import { ChangelogView } from "./components/ChangelogView";
import { CommandPalette } from "./components/CommandPalette";
import { CoverLightbox } from "./components/CoverLightbox";
import { DevicesModal } from "./components/DevicesModal";
import { EqualizerView } from "./components/EqualizerView";
import { HistoryView } from "./components/HistoryView";
import { HomeView } from "./components/HomeView";
import { LibrarySection, LibraryView } from "./components/LibraryView";
import { LoginView } from "./components/LoginView";
import { LyricsView } from "./components/LyricsView";
import { MiniPlayerView } from "./components/MiniPlayerView";
import { NowPlayingView } from "./components/NowPlayingView";
import { PlayerDock } from "./components/PlayerDock";
import { QueueDrawer } from "./components/QueueDrawer";
import { SearchView } from "./components/SearchView";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { WallpaperView } from "./components/WallpaperView";
import { YouTubeMusicView } from "./components/YouTubeMusicView";
import type {
  AppSettings,
  ConnectDevice,
  LyricsResponse,
  NavTab,
  NowPlayingState,
  PlaylistSummary,
  QueueState,
  SoloistStatus,
  TrackInfo,
  UpdateProgressEvent,
  UpdateStatusInfo,
  WallpaperEngineStatus,
  WallpaperItem,
  WallpaperSettings,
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
  const [displayProgressMs, setDisplayProgressMs] = useState(0);
  const [isVisible, setIsVisible] = useState(() =>
    typeof document !== "undefined" ? !document.hidden : true
  );
  const [isFocused, setIsFocused] = useState(() =>
    typeof document !== "undefined" ? document.hasFocus() : true
  );
  const isForeground = isVisible && isFocused;
  const lastSyncEpochRef = useRef<number>(Date.now());
  const lastBaseProgressRef = useRef<number>(0);

  const [currentVersion, setCurrentVersion] = useState("1.2.0");
  const [updateInfo, setUpdateInfo] = useState<UpdateStatusInfo>({
    current_version: "1.2.0",
    latest_version: "1.2.0",
    update_available: false,
    release_title: "Rustify v1.2.0",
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
  const [localVolume, setLocalVolume] = useState(80);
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
  const [miniPlayer, setMiniPlayer] = useState(false);
  const miniPlayerRef = useRef(miniPlayer);
  miniPlayerRef.current = miniPlayer;
  const savedWindowSizeRef = useRef<PhysicalSize | null>(null);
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
    setAppleFullscreen(target);
    if (isTauriRuntime()) {
      try {
        await getCurrentWindow().setFullscreen(target);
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

  const toggleMiniPlayer = useCallback(async (next?: boolean) => {
    const target = typeof next === "boolean" ? next : !miniPlayerRef.current;
    setMiniPlayer(target);
    if (target) {
      setZenMode(false);
      setPaletteOpen(false);
    }
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    try {
      if (target) {
        savedWindowSizeRef.current = await win.innerSize();
        await win.setMinSize(new LogicalSize(360, 140));
        await win.setSize(new LogicalSize(400, 156));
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
      const useYtmPlayer = isYtm && ytmPlayer.isActive();
      const prog = useYtmPlayer ? ytmPlayer.getProgressMs() : audioEngine.getProgressMs();
      const dur =
        (useYtmPlayer ? ytmPlayer.getDurationMs() : audioEngine.getDurationMs()) ||
        locTrack.duration_ms;
      const playing = useYtmPlayer ? ytmPlayer.isPlaying() : audioEngine.isPlaying();
      setNowPlaying({
        is_playing: playing,
        source: isYtm ? "youtube" : "local",
        track: { ...locTrack, duration_ms: dur },
        progress_ms: prog,
        duration_ms: dur,
        volume_percent: localVolumeRef.current,
        shuffle: false,
        repeat_mode: "off",
        is_liked: false,
        device_name: isYtm ? "Rustify · YouTube Music" : "Rustify Audio Local",
        accent_color: isYtm ? { r: 255, g: 78, b: 69 } : { r: 96, g: 165, b: 250 },
        smtc_app_name: null,
      });
      setDisplayProgressMs(prog);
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
        setDisplayProgressMs(st.progress_ms);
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
      if (vis && foc && soloistPairedRef.current) {
        if (nowPlayingRef.current.is_playing && nowPlayingRef.current.source !== "local") {
          const elapsed = Math.max(0, Date.now() - lastSyncEpochRef.current);
          const dur = nowPlayingRef.current.duration_ms;
          const est = lastBaseProgressRef.current + elapsed;
          setDisplayProgressMs(dur > 0 ? Math.min(dur, est) : est);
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
    let unlistenUpdate: (() => void) | null = null;
    let updateCheckTimer: number | null = null;

    const init = async () => {
      try {
        const [info, bundled] = await Promise.all([
          api.getBootstrapInfo(),
          api.getChangelogAndUpdates(false).catch(() => null),
        ]);
        if (info.current_version) setCurrentVersion(info.current_version);
        if (bundled) setUpdateInfo(bundled);
        if (info.media_server_port > 0) setMediaPort(info.media_server_port);
        setSettings(info.settings);
        setSpotifyConnected(info.spotify_connected);
        setSpotifyUser(info.spotify_user);
        setSpotifyProduct(info.spotify_product);
        setBuiltinReady(info.builtin_ready);
        setRedirectUri(info.oauth_redirect_uri);
        setSoloistStatus(info.soloist_status);
        audioEngine.setEq(info.settings.eq_enabled, info.settings.eq_bands);
      } catch {
        // ignore
      } finally {
        setBootstrapped(true);
      }

      if (isTauriRuntime()) {
        unlistenPort = await listen<number>("media-server-ready", (ev) => {
          if (ev.payload > 0) setMediaPort(ev.payload);
        });
        unlistenWe = await listen("wallpaper-engine-changed", () => {
          void rescanWallpapers();
        });
        unlistenSoloist = await listen("soloist-updated", () => {
          void syncSoloistStatus();
        });
        unlistenPlayback = await listen("playback-updated", () => {
          void syncNowPlaying();
        });
        unlistenUpdate = await listen<UpdateProgressEvent>("update-progress", (ev) => {
          setUpdateProgress(ev.payload);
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
      unlistenUpdate?.();
    };
  }, [rescanWallpapers, rescanLocalMusic, syncSoloistStatus, syncNowPlaying]);

  // Load playlists & home shelves whenever Spotify connects
  useEffect(() => {
    if (!spotifyConnected || !soloistStatus?.paired) {
      setSelectedPlaylist(null);
      setPlaylists([]);
      setRecentTracks([]);
      setTopTracks([]);
      setLikedTracks([]);
      return;
    }
    let active = true;
    void refreshLibraryData(() => active);
    return () => { active = false; };
  }, [spotifyConnected, soloistStatus?.paired, refreshLibraryData]);

  // Only poll Soloist status while actively waiting for initial Spotify Connect pairing
  useEffect(() => {
    if (!bootstrapped || !isVisible) return;
    if (!soloistStatus?.running || soloistStatus.paired) return;
    const id = window.setInterval(() => {
      void syncSoloistStatus();
    }, 3500);
    return () => window.clearInterval(id);
  }, [bootstrapped, isVisible, soloistStatus?.running, soloistStatus?.paired, syncSoloistStatus]);

  // Apply Sonora theme preset & adaptive artwork accent color
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", settings.theme_preset || "adaptive");
    if (settings.adaptive_theme) {
      const { r, g, b } = nowPlaying.accent_color;
      root.style.setProperty("--accent-r", String(r));
      root.style.setProperty("--accent-g", String(g));
      root.style.setProperty("--accent-b", String(b));
    } else {
      root.style.removeProperty("--accent-r");
      root.style.removeProperty("--accent-g");
      root.style.removeProperty("--accent-b");
    }
  }, [nowPlaying.accent_color, settings.theme_preset, settings.adaptive_theme]);

  // Sync local media server port into YouTube Music IFrame bridge
  useEffect(() => {
    if (mediaPort > 0) {
      ytmPlayer.setMediaPort(mediaPort);
    }
  }, [mediaPort]);

  // Always keep audioEngine and ytmPlayer state changes synchronized
  useEffect(() => {
    const onChange = () => {
      void syncNowPlaying();
    };
    audioEngine.onStateChange(onChange);
    ytmPlayer.onStateChange(onChange);
    ytmPlayer.onError((code) => {
      const active = localActiveTrackRef.current;
      const fallbackCodes = new Set([2, 5, 100, 101, 150, 153]);
      if (fallbackCodes.has(code) && active?.source === "youtube" && mediaPort > 0) {
        ytmPlayer.pause();
        audioEngine.setVolume(localVolumeRef.current);
        audioEngine.setEq(settingsRef.current.eq_enabled, settingsRef.current.eq_bands);
        void audioEngine.playUrl(ytmStreamUrl(mediaPort, active.id)).catch((err) => {
          if ((err as { name?: string })?.name === "AbortError") return;
          showToast(`No se pudo reproducir YouTube Music: ${String(err)}`);
        });
      } else {
        showToast(`YouTube Music devolvió error (${code}) al reproducir esta pista.`);
      }
    });
    return () => {
      audioEngine.onStateChange(null);
      ytmPlayer.onStateChange(null);
      ytmPlayer.onError(null);
    };
  }, [syncNowPlaying, mediaPort, showToast]);

  // Event-driven Now Playing sync (0 polling when unfocused/hidden, local, or Soloist paused)
  useEffect(() => {
    if (!soloistStatus?.running || !soloistStatus.paired) {
      if (!localActiveTrackRef.current) {
        audioEngine.pause();
        ytmPlayer.pause();
      }
      return;
    }

    if (!isForeground) {
      return;
    }

    void syncNowPlaying();

    // Local audio and Soloist rely on push events (0% background polling)
    if (localActiveTrack || soloistStatus.paired) {
      return;
    }

    const intervalMs = nowPlaying.is_playing ? 4000 : 10000;
    const id = window.setInterval(() => void syncNowPlaying(), intervalMs);
    return () => {
      window.clearInterval(id);
    };
  }, [
    isForeground,
    localActiveTrack,
    nowPlaying.is_playing,
    soloistStatus?.running,
    soloistStatus?.paired,
    syncNowPlaying,
  ]);

  // Adaptive progress interpolation: 0 Hz when paused or unfocused/hidden!
  const needsFineLyricsSync =
    appleFullscreen || activeTab === "lyrics" || (activeTab === "now" && !zenMode);

  useEffect(() => {
    if (!nowPlaying.is_playing || !isForeground) return;
    const stepMs = needsFineLyricsSync ? 300 : 1000;
    const id = window.setInterval(() => {
      if (nowPlaying.source === "youtube" && ytmPlayer.isActive()) {
        setDisplayProgressMs(ytmPlayer.getProgressMs());
      } else if (nowPlaying.source === "local" || nowPlaying.source === "youtube") {
        setDisplayProgressMs(audioEngine.getProgressMs());
      } else {
        const elapsed = Math.max(0, Date.now() - lastSyncEpochRef.current);
        const nextPos = lastBaseProgressRef.current + elapsed;
        setDisplayProgressMs(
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
      const useYtm = localActiveTrack.source === "youtube" && ytmPlayer.isActive();
      const playing = useYtm ? ytmPlayer.isPlaying() : audioEngine.isPlaying();
      if (playing) {
        const prog = useYtm ? ytmPlayer.getProgressMs() : audioEngine.getProgressMs();
        const dur =
          (useYtm ? ytmPlayer.getDurationMs() : audioEngine.getDurationMs()) ||
          localActiveTrack.duration_ms;
        void api.reportPlaybackActivity(localActiveTrack, true, prog, dur).catch(() => {});
      }
    }, 10000);
    return () => window.clearInterval(id);
  }, [localActiveTrack, nowPlaying.is_playing, nowPlaying.source]);

  // Auto-advance local and YouTube Music tracks on end (or stop on sleep timer)
  useEffect(() => {
    const handleEnded = () => {
      if (!localActiveTrack) return;
      if (sleepTimerModeRef.current === "end_of_track") {
        setSleepTimerMode("off");
        setSleepTimerRemainingSec(0);
        setNowPlaying((p) => ({ ...p, is_playing: false }));
        showToast("Temporizador de apagado finalizado");
        return;
      }
      if (localActiveTrack.source === "youtube") {
        const q = ytmQueueRef.current;
        if (q.length > 1) {
          const idx = q.findIndex((t) => t.id === localActiveTrack.id);
          if (idx >= 0 && idx + 1 < q.length) {
            const next = q[idx + 1];
            localActiveTrackRef.current = next;
            setLocalActiveTrack(next);
            ytmPlayer.setVolume(localVolumeRef.current);
            void ytmPlayer.playVideo(next.id).catch((e) => {
              showToast(`No se pudo reproducir YouTube Music: ${String(e)}`);
            });
          }
        }
        return;
      }
      if (localTracks.length === 0) return;
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const next = localTracks[(idx + 1) % localTracks.length];
      if (next && next.local_path && mediaPort > 0) {
        localActiveTrackRef.current = next;
        setLocalActiveTrack(next);
        void audioEngine.playUrl(mediaFileUrl(mediaPort, next.local_path));
      }
    };
    audioEngine.onEnded(handleEnded);
    ytmPlayer.onEnded(handleEnded);
  }, [localActiveTrack, localTracks, mediaPort, showToast]);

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
      .getLyrics(tr.artist, tr.title, tr.album, tr.duration_ms || nowPlaying.duration_ms)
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
    if ((nowPlaying.source === "local" || nowPlaying.source === "youtube") && localActiveTrack) {
      const useYtm = nowPlaying.source === "youtube" && ytmPlayer.isActive();
      if (useYtm) {
        ytmPlayer.togglePlay();
      } else {
        await audioEngine.togglePlay();
      }
      const playing = useYtm ? ytmPlayer.isPlaying() : audioEngine.isPlaying();
      setNowPlaying((p) => ({ ...p, is_playing: playing }));
      void api
        .reportPlaybackActivity(
          localActiveTrack,
          playing,
          useYtm ? ytmPlayer.getProgressMs() : audioEngine.getProgressMs(),
          (useYtm ? ytmPlayer.getDurationMs() : audioEngine.getDurationMs()) ||
            localActiveTrack.duration_ms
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
    if (nowPlaying.source === "youtube" && localActiveTrack) {
      const q = ytmQueueRef.current;
      if (q.length > 1) {
        const idx = q.findIndex((t) => t.id === localActiveTrack.id);
        const next = q[(idx + 1) % q.length];
        if (next) {
          localActiveTrackRef.current = next;
          setLocalActiveTrack(next);
          audioEngine.pause();
          ytmPlayer.setVolume(localVolumeRef.current);
          await ytmPlayer.playVideo(next.id);
        }
      }
      return;
    }
    if (nowPlaying.source === "local" && localActiveTrack && localTracks.length > 0) {
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const next = localTracks[(idx + 1) % localTracks.length];
      if (next?.local_path && mediaPort > 0) {
        ytmPlayer.pause();
        setLocalActiveTrack(next);
        await audioEngine.playUrl(mediaFileUrl(mediaPort, next.local_path));
      }
      return;
    }
    try {
      await api.mediaControl("next");
    } catch (e) {
      showToast(String(e));
    }
  }, [nowPlaying.source, localActiveTrack, localTracks, mediaPort, showToast]);

  const handlePrev = useCallback(async () => {
    if (nowPlaying.source === "youtube" && localActiveTrack) {
      const q = ytmQueueRef.current;
      if (q.length > 1) {
        const idx = q.findIndex((t) => t.id === localActiveTrack.id);
        const prev = q[(idx - 1 + q.length) % q.length];
        if (prev) {
          localActiveTrackRef.current = prev;
          setLocalActiveTrack(prev);
          audioEngine.pause();
          ytmPlayer.setVolume(localVolumeRef.current);
          await ytmPlayer.playVideo(prev.id);
        }
      }
      return;
    }
    if (nowPlaying.source === "local" && localActiveTrack && localTracks.length > 0) {
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const prev = localTracks[(idx - 1 + localTracks.length) % localTracks.length];
      if (prev?.local_path && mediaPort > 0) {
        ytmPlayer.pause();
        setLocalActiveTrack(prev);
        await audioEngine.playUrl(mediaFileUrl(mediaPort, prev.local_path));
      }
      return;
    }
    try {
      await api.mediaControl("previous");
    } catch (e) {
      showToast(String(e));
    }
  }, [nowPlaying.source, localActiveTrack, localTracks, mediaPort, showToast]);

  const handleSeek = useCallback(
    async (ms: number) => {
      const targetMs = Math.max(0, Math.floor(ms));
      setDisplayProgressMs(targetMs);
      lastBaseProgressRef.current = targetMs;
      lastSyncEpochRef.current = Date.now();
      if (nowPlaying.source === "youtube" && ytmPlayer.isActive()) {
        ytmPlayer.seek(targetMs);
        return;
      }
      if (nowPlaying.source === "local" || nowPlaying.source === "youtube") {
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
      if (nowPlaying.source === "local" || nowPlaying.source === "youtube") {
        setLocalVolume(percent);
        audioEngine.setVolume(percent);
        ytmPlayer.setVolume(percent);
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
            ytmPlayer.pause();
            audioEngine.pause();
            ytmPlayer.setVolume(preSleepVolumeRef.current);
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
          ytmPlayer.setVolume(faded);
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
    setNowPlaying((p) => ({ ...p, shuffle: next }));
    try {
      await api.mediaControl("shuffle", { valueBool: next });
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleCycleRepeat = async () => {
    const next =
      nowPlaying.repeat_mode === "off"
        ? "context"
        : nowPlaying.repeat_mode === "context"
          ? "track"
          : "off";
    setNowPlaying((p) => ({ ...p, repeat_mode: next }));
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
    if (track.source === "youtube") {
      try {
        await api.mediaControl("pause");
      } catch {
        // ignore if Spotify isn't playing
      }
      audioEngine.pause();
      const nextQueue = upcoming ? [track, ...upcoming] : [track];
      localActiveTrackRef.current = track;
      ytmQueueRef.current = nextQueue;
      setLocalActiveTrack(track);
      setYtmQueue(nextQueue);
      if (mediaPort > 0) ytmPlayer.setMediaPort(mediaPort);
      ytmPlayer.setVolume(localVolume);
      setNowPlaying((prev) => ({
        ...prev,
        is_playing: true,
        source: "youtube",
        track,
        progress_ms: 0,
        duration_ms: track.duration_ms || prev.duration_ms,
        volume_percent: localVolume,
        device_name: "Rustify · YouTube Music",
        accent_color: { r: 255, g: 78, b: 69 },
      }));
      setDisplayProgressMs(0);
      showToast(`Reproduciendo desde YouTube Music: ${track.title}`);
      try {
        await ytmPlayer.playVideo(track.id);
        void api
          .reportPlaybackActivity(track, true, 0, track.duration_ms)
          .catch(() => {});
      } catch (e) {
        if (mediaPort > 0) {
          try {
            await audioEngine.playUrl(ytmStreamUrl(mediaPort, track.id));
            return;
          } catch (err) {
            if ((err as { name?: string })?.name === "AbortError") return;
          }
        }
        showToast(`No se pudo reproducir YouTube Music: ${String(e)}`);
      }
      return;
    }

    if (track.source === "local" && track.local_path && mediaPort > 0) {
      ytmPlayer.pause();
      localActiveTrackRef.current = track;
      setLocalActiveTrack(track);
      audioEngine.setVolume(localVolume);
      audioEngine.setEq(settings.eq_enabled, settings.eq_bands);
      try {
        await audioEngine.playUrl(mediaFileUrl(mediaPort, track.local_path));
        void api
          .reportPlaybackActivity(track, true, 0, track.duration_ms)
          .catch(() => {});
      } catch (e) {
        showToast(`No se pudo reproducir el archivo: ${String(e)}`);
      }
      return;
    }

    localActiveTrackRef.current = null;
    ytmPlayer.pause();
    audioEngine.pause();
    setLocalActiveTrack(null);
    try {
      const mode = await api.spotifyPlayTrack(track, upcoming ?? null, contextUri ?? null);
      if (track.uri.startsWith("spotify:track:")) {
        setNowPlaying((prev) => ({
          ...prev,
          is_playing: true,
          source: "spotify_api",
          track,
          progress_ms: 0,
          duration_ms: track.duration_ms || prev.duration_ms,
        }));
        setDisplayProgressMs(0);
      }
      window.setTimeout(() => void refreshQueue(), 600);
      showToast(
        mode === "soloist"
          ? `Reproduciendo en Soloist: ${track.title}`
          : mode === "native"
            ? `Reproduciendo en Rustify: ${track.title}`
            : `Reproduciendo: ${track.title}`
      );
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleStartRadio = useCallback(
    async (track: TrackInfo) => {
      try {
        showToast(`Generando radio para ${track.title}…`);
        const radioTracks = await api.spotifyGetRadio(
          track.id,
          track.artist_id,
          track.artist
        );
        if (radioTracks.length === 0) {
          showToast("No se encontraron pistas similares para la radio.");
          return;
        }
        await handlePlayTrack(radioTracks[0], undefined, radioTracks.slice(1));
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
    if (!hasSpotifySession(soloistStatus) && !localActiveTrack) return;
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
        void handleSeek(Math.min(nowPlayingRef.current.duration_ms || 9999999, displayProgressMs + 10000));
      } else if (e.shiftKey && e.key === "ArrowLeft") {
        e.preventDefault();
        void handleSeek(Math.max(0, displayProgressMs - 10000));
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
    displayProgressMs,
    refreshQueue,
    toggleAppleFullscreen,
    soloistStatus,
    localActiveTrack,
  ]);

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

  const showOnboarding = !hasSpotifySession(soloistStatus);

  return (
    <div
      className={`app-root ${zenMode ? "zen-mode" : ""} ${
        appleFullscreen ? "apple-fullscreen" : ""
      }`}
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
          soloistApiKey={settings.soloist_api_key}
          soloistExePath={settings.soloist_exe_path}
          spotifyClientId={settings.spotify_client_id}
          spotifyRedirectUri={settings.spotify_redirect_uri || redirectUri}
          spotifyConnected={spotifyConnected}
          spotifyUser={spotifyUser}
          soloistStatus={soloistStatus}
          onUnifiedLogin={handleUnifiedLogin}
          onLoginWithRefreshToken={handleLoginWithRefreshToken}
          onActivateSoloist={handleActivateSoloist}
          onOpenSpotifyDesktop={api.openSpotifyDesktop}
        />
      ) : miniPlayer ? (
        <MiniPlayerView
          nowPlaying={nowPlaying}
          displayProgressMs={displayProgressMs}
          onTogglePlay={() => void handleTogglePlay()}
          onPrev={() => void handlePrev()}
          onNext={() => void handleNext()}
          onSeek={(ms) => void handleSeek(ms)}
          onVolume={(v) => void handleVolume(v)}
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
            onToggleZen={onTitleToggleZen}
            onToggleMiniPlayer={() => void toggleMiniPlayer(true)}
            onOpenSearch={onOpenSearchTab}
            onOpenCommandPalette={() => setPaletteOpen(true)}
            onOpenWallpaper={onOpenWallpaperTab}
            onOpenChangelog={onOpenChangelogTab}
          />

          <div className="app-body">
            <Sidebar
              activeTab={activeTab}
              collapsed={settings.sidebar_collapsed}
              wallpaperCount={wallpapers.length}
              currentVersion={currentVersion}
              updateAvailable={updateInfo.update_available}
              spotifyConnected={spotifyConnected}
              spotifyUser={spotifyUser}
              playlists={playlists}
              selectedPlaylistId={selectedPlaylist?.id ?? null}
              soloistStatus={soloistStatus}
              builtinReady={builtinReady}
              onSelectTab={onSidebarSelectTab}
              onSelectPlaylist={onSidebarSelectPlaylist}
              onToggleCollapse={onSidebarToggleCollapse}
            />

            <main
              className={`main-stage ${
                activeTab === "now" || zenMode ? "transparent-stage" : ""
              }`}
            >
              {activeTab === "home" && (
                <HomeView
                  spotifyConnected={spotifyConnected}
                  spotifyUser={spotifyUser}
                  playlists={playlists}
                  recentTracks={recentTracks}
                  topTracks={topTracks}
                  likedTracks={likedTracks}
                  localTracks={localTracks}
                  soloistStatus={soloistStatus}
                  builtinReady={builtinReady}
                  activeTrackId={nowPlaying.track?.id ?? null}
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onOpenPlaylist={onSidebarSelectPlaylist}
                  onOpenLiked={onOpenLikedShelf}
                  onOpenSearch={onOpenSearchTab}
                  onOpenSettings={onOpenSettingsTab}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
                />
              )}

              {activeTab === "now" && (
                <NowPlayingView
                  nowPlaying={nowPlaying}
                  displayProgressMs={displayProgressMs}
                  lyrics={lyrics}
                  lyricsLoading={lyricsLoading}
                  romanizationEnabled={settings.lyrics_romanization}
                  queue={queue}
                  visualizerStyle={settings.visualizer_style}
                  zenMode={zenMode}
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
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onOpenSettings={onOpenSettingsTab}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
                />
              )}

              {activeTab === "youtube" && (
                <YouTubeMusicView
                  activeTrackId={nowPlaying.track?.id ?? null}
                  externalQuery={extSearchQuery}
                  favorites={ytmFavorites}
                  favoriteIds={ytmFavoriteIds}
                  onToggleFavorite={toggleYtmFavorite}
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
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
                  onOpenSettings={onOpenSettingsTab}
                  onOpenArtist={openArtistPage}
                  onOpenAlbum={openAlbumPage}
                />
              )}

              {activeTab === "history" && (
                <HistoryView
                  spotifyConnected={spotifyConnected}
                  activeTrackId={nowPlaying.track?.id ?? null}
                  onPlayTrack={onPlayTrackStable}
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
                  onOpenAlbum={openAlbumPage}
                  onStartRadio={(tr) => void handleStartRadio(tr)}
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
                  onOpenArtist={openArtistPage}
                  onOpenCoverLightbox={(url, title, subtitle) =>
                    setCoverLightbox({ url, title, subtitle })
                  }
                />
              )}

              {activeTab === "lyrics" && (
                <LyricsView
                  track={nowPlaying.track}
                  lyrics={lyrics}
                  loading={lyricsLoading}
                  progressMs={displayProgressMs}
                  romanizationEnabled={settings.lyrics_romanization}
                  onToggleRomanization={() =>
                    updateSettingsPatch({
                      lyrics_romanization: !settings.lyrics_romanization,
                    })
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
                  visualizerStyle={settings.visualizer_style}
                  onChangeEq={onChangeEqStable}
                  onChangeVisualizer={onChangeVisualizerStable}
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
                />
              )}
            </main>
          </div>

          <PlayerDock
            nowPlaying={nowPlaying}
            displayProgressMs={displayProgressMs}
            lyricsActive={activeTab === "lyrics"}
            queueOpen={queueOpen}
            spotifyConnected={spotifyConnected}
            soloistStatus={soloistStatus}
            builtinReady={builtinReady}
            ytmFavoriteIds={ytmFavoriteIds}
            sleepTimerMode={sleepTimerMode}
            sleepTimerRemainingSec={sleepTimerRemainingSec}
            onSetSleepTimer={handleSetSleepTimer}
            onToggleYtmFavorite={toggleYtmFavorite}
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
            onOpenNowPlaying={() => setActiveTab("now")}
            onOpenFullscreen={() => void toggleAppleFullscreen(true)}
          />

          <AppleMusicFullscreen
            open={appleFullscreen}
            nowPlaying={nowPlaying}
            displayProgressMs={displayProgressMs}
            lyrics={lyrics}
            lyricsLoading={lyricsLoading}
            romanizationEnabled={settings.lyrics_romanization}
            spotifyConnected={spotifyConnected}
            onClose={() => void toggleAppleFullscreen(false)}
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
            editableQueue={nowPlaying.source === "youtube"}
            onClose={() => setQueueOpen(false)}
            onRefresh={() => void refreshQueue()}
            onPlayTrack={(tr) => void handlePlayTrack(tr)}
            onRemoveQueueIndex={(idx) => {
              if (!localActiveTrack) return;
              const upcoming = ytmQueue.filter((t) => t.id !== localActiveTrack.id);
              const removed = upcoming[idx];
              if (!removed) return;
              const next = ytmQueue.filter((t) => t.id !== removed.id);
              ytmQueueRef.current = next;
              setYtmQueue(next);
            }}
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

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
