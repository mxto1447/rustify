import React, { useCallback, useEffect, useRef, useState } from "react";
import { hasSpotifySession } from "./session";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, isTauriRuntime, mediaFileUrl } from "./api";
import { audioEngine } from "./audioEngine";
import rustifyLogo from "./assets/rustify-logo.png";
import { AppleMusicFullscreen } from "./components/AppleMusicFullscreen";
import { BackgroundLayer } from "./components/BackgroundLayer";
import { ChangelogView } from "./components/ChangelogView";
import { DevicesModal } from "./components/DevicesModal";
import { EqualizerView } from "./components/EqualizerView";
import { HomeView } from "./components/HomeView";
import { LibrarySection, LibraryView } from "./components/LibraryView";
import { LoginView } from "./components/LoginView";
import { LyricsView } from "./components/LyricsView";
import { NowPlayingView } from "./components/NowPlayingView";
import { PlayerDock } from "./components/PlayerDock";
import { QueueDrawer } from "./components/QueueDrawer";
import { SearchView } from "./components/SearchView";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { WallpaperView } from "./components/WallpaperView";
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

  const [currentVersion, setCurrentVersion] = useState("1.1.0");
  const [updateInfo, setUpdateInfo] = useState<UpdateStatusInfo>({
    current_version: "1.1.0",
    latest_version: "1.1.0",
    update_available: false,
    release_title: "Rustify v1.1.0",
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
  const [localVolume, setLocalVolume] = useState(80);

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

  const persistSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    void api.saveSettings(next);
  }, []);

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
    if (locTrack && audioEngine.isPlaying()) {
      const prog = audioEngine.getProgressMs();
      const dur = audioEngine.getDurationMs();
      setNowPlaying({
        is_playing: true,
        source: "local",
        track: { ...locTrack, duration_ms: dur },
        progress_ms: prog,
        duration_ms: dur,
        volume_percent: localVolumeRef.current,
        shuffle: false,
        repeat_mode: "off",
        is_liked: false,
        device_name: "Rustify Audio Local",
        accent_color: { r: 96, g: 165, b: 250 },
        smtc_app_name: null,
      });
      setDisplayProgressMs(prog);
      lastBaseProgressRef.current = prog;
      lastSyncEpochRef.current = Date.now();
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

  // Update dynamic CSS accent color tokens from active track cover art
  useEffect(() => {
    const { r, g, b } = nowPlaying.accent_color;
    const root = document.documentElement;
    root.style.setProperty("--accent-r", String(r));
    root.style.setProperty("--accent-g", String(g));
    root.style.setProperty("--accent-b", String(b));
  }, [nowPlaying.accent_color]);

  // Event-driven Now Playing sync (0 polling when unfocused/hidden, local, or Soloist paused)
  useEffect(() => {
    if (!soloistStatus?.running || !soloistStatus.paired) {
      audioEngine.pause();
      return;
    }

    audioEngine.onStateChange(() => {
      void syncNowPlaying();
    });

    if (!isForeground) {
      return () => {
        audioEngine.onStateChange(null);
      };
    }

    void syncNowPlaying();

    // Local audio and Soloist rely on push events (0% background polling)
    if (localActiveTrack || soloistStatus.paired) {
      return () => {
        audioEngine.onStateChange(null);
      };
    }

    const intervalMs = nowPlaying.is_playing ? 4000 : 10000;
    const id = window.setInterval(() => void syncNowPlaying(), intervalMs);
    return () => {
      audioEngine.onStateChange(null);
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
      if (nowPlaying.source === "local") {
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

  // Auto-advance local tracks on end
  useEffect(() => {
    audioEngine.onEnded(() => {
      if (!localActiveTrack || localTracks.length === 0) return;
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const next = localTracks[(idx + 1) % localTracks.length];
      if (next && next.local_path && mediaPort > 0) {
        setLocalActiveTrack(next);
        void audioEngine.playUrl(mediaFileUrl(mediaPort, next.local_path));
      }
    });
  }, [localActiveTrack, localTracks, mediaPort]);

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

  // Playback handlers
  const handleTogglePlay = useCallback(async () => {
    if (nowPlaying.source === "local" && localActiveTrack) {
      await audioEngine.togglePlay();
      setNowPlaying((p) => ({ ...p, is_playing: audioEngine.isPlaying() }));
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
    if (nowPlaying.source === "local" && localActiveTrack && localTracks.length > 0) {
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const next = localTracks[(idx + 1) % localTracks.length];
      if (next?.local_path && mediaPort > 0) {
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
    if (nowPlaying.source === "local" && localActiveTrack && localTracks.length > 0) {
      const idx = localTracks.findIndex((t) => t.id === localActiveTrack.id);
      const prev = localTracks[(idx - 1 + localTracks.length) % localTracks.length];
      if (prev?.local_path && mediaPort > 0) {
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
      const targetMs = Math.floor(ms);
      setDisplayProgressMs(targetMs);
      lastBaseProgressRef.current = targetMs;
      lastSyncEpochRef.current = Date.now();
      if (nowPlaying.source === "local") {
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
      if (nowPlaying.source === "local") {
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
    if (track.source === "local" && track.local_path && mediaPort > 0) {
      setLocalActiveTrack(track);
      audioEngine.setVolume(localVolume);
      audioEngine.setEq(settings.eq_enabled, settings.eq_bands);
      try {
        await audioEngine.playUrl(mediaFileUrl(mediaPort, track.local_path));
      } catch (e) {
        showToast(`No se pudo reproducir el archivo: ${String(e)}`);
      }
      return;
    }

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

  const handleAddToQueue = async (track: TrackInfo) => {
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

  // Global keyboard shortcuts
  useEffect(() => {
    if (!soloistStatus?.running || !soloistStatus.paired) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setZenMode(false);
        setActiveTab("search");
        return;
      }

      if (e.key === "Escape" && appleFullscreenRef.current) {
        e.preventDefault();
        void toggleAppleFullscreen(false);
        return;
      }

      if (typing) return;

      if (e.code === "Space") {
        e.preventDefault();
        void handleTogglePlay();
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
  }, [handleTogglePlay, refreshQueue, toggleAppleFullscreen, soloistStatus?.running, soloistStatus?.paired]);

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
          onActivateSoloist={handleActivateSoloist}
          onOpenSpotifyDesktop={api.openSpotifyDesktop}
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
            onOpenSearch={onOpenSearchTab}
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
                />
              )}

              {activeTab === "now" && (
                <NowPlayingView
                  nowPlaying={nowPlaying}
                  displayProgressMs={displayProgressMs}
                  lyrics={lyrics}
                  lyricsLoading={lyricsLoading}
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
                  onPlayTrack={onPlayTrackStable}
                  onAddToQueue={onAddToQueueStable}
                  onOpenSettings={onOpenSettingsTab}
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
                />
              )}

              {activeTab === "lyrics" && (
                <LyricsView
                  track={nowPlaying.track}
                  lyrics={lyrics}
                  loading={lyricsLoading}
                  progressMs={displayProgressMs}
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
                  clientId={settings.spotify_client_id}
                  clientSecret={settings.spotify_client_secret}
                  redirectUri={settings.spotify_redirect_uri || redirectUri}
                  spotifyConnected={spotifyConnected}
                  spotifyUser={spotifyUser}
                  spotifyProduct={spotifyProduct}
                  soloistApiKey={settings.soloist_api_key}
                  soloistExePath={settings.soloist_exe_path}
                  soloistStatus={soloistStatus}
                  onLogin={async (cid, csec, redir) => {
                    try {
                      await handleSpotifyLogin(cid, csec, redir);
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
            spotifyConnected={spotifyConnected}
            onClose={() => void toggleAppleFullscreen(false)}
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
            queue={queue}
            loading={queueLoading}
            spotifyConnected={spotifyConnected}
            onClose={() => setQueueOpen(false)}
            onRefresh={() => void refreshQueue()}
            onPlayTrack={(tr) => void handlePlayTrack(tr)}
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
