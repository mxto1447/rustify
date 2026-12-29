import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowRightLeft,
  Check,
  Compass,
  Disc3,
  Download,
  Edit3,
  FolderInput,
  FolderPlus,
  HardDriveDownload,
  Heart,
  Link2,
  ListMusic,
  ListPlus,
  Loader2,
  Music2,
  Play,
  Plus,
  Radio,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  TrendingUp,
  User,
  Youtube,
} from "lucide-react";
import { api, formatMs, isTauriRuntime } from "../api";
import type {
  AlbumSummary,
  ArtistSummary,
  PlaylistSummary,
  TrackInfo,
  YtmDownloadEntry,
  YtmHomeSection,
  YtmMoodGroup,
  YtmMoodItem,
  YtmPlaylist,
} from "../types";

interface Props {
  activeTrackId: string | null;
  externalQuery?: string;
  favorites: TrackInfo[];
  favoriteIds: Set<string>;
  playlists: YtmPlaylist[];
  selectedPlaylistId: string | null;
  autoRadioEnabled: boolean;
  hideExplicit?: boolean;
  spotifyConnected?: boolean;
  spotifyPlaylists?: PlaylistSummary[];
  onRefreshYtmPlaylists?: () => Promise<void>;
  onResolveLink?: (raw: string) => Promise<boolean>;
  onSelectPlaylist: (id: string | null) => void;
  onToggleAutoRadio: () => void;
  onToggleFavorite: (track: TrackInfo) => void;
  onAddToPlaylist: (track: TrackInfo) => void;
  onCreatePlaylist: (name: string, description: string) => Promise<void>;
  onRenamePlaylist: (playlistId: string, name: string, description: string) => Promise<void>;
  onDeletePlaylist: (playlistId: string) => Promise<void>;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  onReorderPlaylistTrack: (
    playlistId: string,
    fromIndex: number,
    toIndex: number
  ) => Promise<void>;
  onPlayPlaylist: (playlist: YtmPlaylist, startIndex?: number, shuffle?: boolean) => void;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onStartRadio: (track: TrackInfo) => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
  onOpenImportModal?: () => void;
  onShowToast?: (msg: string) => void;
}

const EqBarsMini = () => (
  <span className="eq-bars-mini" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);

const PlaylistMosaicCover: React.FC<{ playlist: YtmPlaylist; size?: "card" | "hero" }> = ({
  playlist,
  size = "card",
}) => {
  const uniqueCovers = Array.from(
    new Set(
      playlist.tracks
        .map((t) => t.cover_url)
        .filter((u): u is string => Boolean(u))
    )
  ).slice(0, 4);

  if (uniqueCovers.length >= 4) {
    return (
      <div className={`playlist-mosaic ${size}`}>
        {uniqueCovers.map((url, idx) => (
          <img key={`${url}-${idx}`} src={url} loading="lazy" alt="" />
        ))}
      </div>
    );
  }
  const cover = playlist.cover_url || uniqueCovers[0];
  if (cover) {
    return <img src={cover} loading="lazy" alt={playlist.name} />;
  }
  return <ListMusic size={size === "hero" ? 42 : 28} color="var(--ink-muted)" />;
};

const YouTubeMusicViewInner: React.FC<Props> = ({
  activeTrackId,
  externalQuery,
  favorites,
  favoriteIds,
  playlists,
  selectedPlaylistId,
  autoRadioEnabled,
  hideExplicit = false,
  spotifyConnected = false,
  spotifyPlaylists = [],
  onRefreshYtmPlaylists,
  onResolveLink,
  onSelectPlaylist,
  onToggleAutoRadio,
  onToggleFavorite,
  onAddToPlaylist,
  onCreatePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onRemoveTrackFromPlaylist,
  onReorderPlaylistTrack,
  onPlayPlaylist,
  onPlayTrack,
  onAddToQueue,
  onStartRadio,
  onOpenArtist,
  onOpenAlbum,
  onTrackContextMenu,
  onOpenImportModal,
  onShowToast,
}) => {
  const [query, setQuery] = useState(externalQuery || "");
  const [ytmTab, setYtmTab] = useState<
    "explore" | "charts" | "moods" | "playlists" | "favorites" | "downloads"
  >(selectedPlaylistId ? "playlists" : "explore");
  const [searchFilter, setSearchFilter] = useState<"all" | "tracks" | "artists" | "albums">("all");
  const [searching, setSearching] = useState(false);
  const [loadingHome, setLoadingHome] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sections, setSections] = useState<YtmHomeSection[]>([]);
  const [tracks, setTracks] = useState<TrackInfo[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [albums, setAlbums] = useState<AlbumSummary[]>([]);

  // Aeri Search Suggestions & Universal Link
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [resolvingLink, setResolvingLink] = useState(false);

  // Aeri Charts & Moods
  const [chartsCountry, setChartsCountry] = useState<string>("ZZ");
  const [chartsSections, setChartsSections] = useState<YtmHomeSection[]>([]);
  const [loadingCharts, setLoadingCharts] = useState(false);
  const [moodGroups, setMoodGroups] = useState<YtmMoodGroup[]>([]);
  const [loadingMoods, setLoadingMoods] = useState(false);
  const [selectedMood, setSelectedMood] = useState<YtmMoodItem | null>(null);
  const [moodSections, setMoodSections] = useState<YtmHomeSection[]>([]);
  const [loadingMoodDetail, setLoadingMoodDetail] = useState(false);

  // Aeri Offline Downloads
  const [downloads, setDownloads] = useState<YtmDownloadEntry[]>([]);
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(() => new Set());

  // Aeri Spotify -> YTM Playlist Transfer
  const [transferSourceId, setTransferSourceId] = useState<string>("liked");
  const [transferring, setTransferring] = useState(false);

  const [creatingPl, setCreatingPl] = useState(false);
  const [newPlName, setNewPlName] = useState("");
  const [newPlDesc, setNewPlDesc] = useState("");

  const [editingPl, setEditingPl] = useState(false);
  const [editPlName, setEditPlName] = useState("");
  const [editPlDesc, setEditPlDesc] = useState("");

  const searchSeqRef = useRef(0);

  const selectedPlaylist = playlists.find((p) => p.id === selectedPlaylistId) ?? null;

  const downloadedIds = useMemo(
    () => new Set(downloads.map((d) => d.video_id)),
    [downloads]
  );

  const looksLikeUrl = useMemo(
    () =>
      /https?:\/\/|youtu\.be\/|youtube\.com\/|open\.spotify\.com\/|music\.apple\.com\/|tiktok\.com\/music\//i.test(
        query.trim()
      ),
    [query]
  );

  const refreshDownloads = useCallback(() => {
    void api
      .ytmListDownloads()
      .then(setDownloads)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshDownloads();
  }, [refreshDownloads]);

  const handleDownloadTrack = useCallback(
    async (tr: TrackInfo) => {
      if (downloadedIds.has(tr.id) || downloadingIds.has(tr.id)) return;
      setDownloadingIds((prev) => new Set(prev).add(tr.id));
      onShowToast?.(`Descargando "${tr.title}" para modo offline…`);
      try {
        await api.ytmDownloadTrack(tr);
        refreshDownloads();
        onShowToast?.(`Guardada offline: ${tr.title}`);
      } catch (e) {
        onShowToast?.(`Error al descargar: ${String(e)}`);
      } finally {
        setDownloadingIds((prev) => {
          const next = new Set(prev);
          next.delete(tr.id);
          return next;
        });
      }
    },
    [downloadedIds, downloadingIds, onShowToast, refreshDownloads]
  );

  const handleDeleteDownload = useCallback(
    async (videoId: string, title: string) => {
      try {
        await api.ytmDeleteDownload(videoId);
        refreshDownloads();
        onShowToast?.(`Descarga eliminada: ${title}`);
      } catch (e) {
        onShowToast?.(String(e));
      }
    },
    [onShowToast, refreshDownloads]
  );

  const handleTransferSpotify = useCallback(async () => {
    if (transferring) return;
    const chosen =
      transferSourceId === "liked"
        ? "Canciones que me gustan (Spotify)"
        : spotifyPlaylists.find((p) => p.id === transferSourceId)?.name || "Importada de Spotify";
    setTransferring(true);
    onShowToast?.(`Transfiriendo "${chosen}" a YouTube Music…`);
    try {
      const [created, matched, total] = await api.aeriTransferSpotifyPlaylistToYtm(
        transferSourceId,
        chosen
      );
      if (onRefreshYtmPlaylists) await onRefreshYtmPlaylists();
      onSelectPlaylist(created.id);
      onShowToast?.(`Playlist "${created.name}" creada (${matched}/${total} pistas encontradas)`);
    } catch (e) {
      onShowToast?.(`Error al transferir: ${String(e)}`);
    } finally {
      setTransferring(false);
    }
  }, [transferring, transferSourceId, spotifyPlaylists, onRefreshYtmPlaylists, onSelectPlaylist, onShowToast]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || looksLikeUrl) {
      setSuggestions([]);
      return;
    }
    const t = window.setTimeout(() => {
      void api
        .ytmSearchSuggestions(q)
        .then(setSuggestions)
        .catch(() => setSuggestions([]));
    }, 180);
    return () => window.clearTimeout(t);
  }, [query, looksLikeUrl]);

  useEffect(() => {
    if (ytmTab !== "charts") return;
    let cancelled = false;
    setLoadingCharts(true);
    api
      .ytmGetCharts(chartsCountry)
      .then((res) => {
        if (!cancelled) setChartsSections(res);
      })
      .catch(() => {
        if (!cancelled) setChartsSections([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingCharts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ytmTab, chartsCountry]);

  useEffect(() => {
    if (ytmTab !== "moods" || moodGroups.length > 0) return;
    let cancelled = false;
    setLoadingMoods(true);
    api
      .ytmGetMoods()
      .then((res) => {
        if (!cancelled) setMoodGroups(res);
      })
      .catch(() => {
        if (!cancelled) setMoodGroups([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMoods(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ytmTab, moodGroups.length]);

  const handleOpenMood = useCallback(async (mood: YtmMoodItem) => {
    setSelectedMood(mood);
    setLoadingMoodDetail(true);
    try {
      const secs = await api.ytmGetMoodSections(mood.params);
      setMoodSections(secs);
    } catch {
      setMoodSections([]);
    } finally {
      setLoadingMoodDetail(false);
    }
  }, []);

  useEffect(() => {
    if (selectedPlaylistId) {
      setYtmTab("playlists");
      setQuery("");
    }
  }, [selectedPlaylistId]);

  // Sonora-style proactive prefetch: warm the first 2 tracks when opening a playlist or receiving search results
  useEffect(() => {
    if (selectedPlaylist && selectedPlaylist.tracks.length > 0) {
      const ids = selectedPlaylist.tracks.slice(0, 2).map((t) => t.id).filter(Boolean);
      if (ids.length > 0) void api.ytmPrefetch(ids).catch(() => {});
    }
  }, [selectedPlaylist?.id]);

  useEffect(() => {
    if (tracks.length > 0) {
      const ids = tracks.slice(0, 2).map((t) => t.id).filter(Boolean);
      if (ids.length > 0) void api.ytmPrefetch(ids).catch(() => {});
    }
  }, [tracks]);

  useEffect(() => {
    if (externalQuery) setQuery(externalQuery);
  }, [externalQuery]);

  useEffect(() => {
    let cancelled = false;
    setLoadingHome(true);
    api
      .ytmGetHome()
      .then((res) => {
        if (!cancelled) setSections(res);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingHome(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const seq = ++searchSeqRef.current;
    const q = query.trim();
    if (!q) {
      setTracks([]);
      setArtists([]);
      setAlbums([]);
      setError(null);
      setSearching(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      if (seq !== searchSeqRef.current) return;
      setSearching(true);
      setError(null);
      try {
        const res = await api.ytmSearch(q);
        if (seq !== searchSeqRef.current) return;
        setTracks(res.tracks);
        setArtists(res.artists);
        setAlbums(res.albums);
      } catch (e) {
        if (seq !== searchSeqRef.current) return;
        setError(String(e));
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    }, 340);

    return () => window.clearTimeout(timer);
  }, [query]);

  const showingSearch = query.trim().length > 0;

  // Play track from Search/Explore: use Auto-Radio when enabled instead of linearly playing search results
  const playDiscoveryTrack = (tr: TrackInfo, list: TrackInfo[], idx: number) => {
    if (autoRadioEnabled) {
      onPlayTrack(tr);
    } else {
      onPlayTrack(tr, undefined, list.slice(idx + 1));
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPlName.trim();
    if (!clean) return;
    await onCreatePlaylist(clean, newPlDesc.trim());
    setNewPlName("");
    setNewPlDesc("");
    setCreatingPl(false);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlaylist || !editPlName.trim()) return;
    await onRenamePlaylist(selectedPlaylist.id, editPlName.trim(), editPlDesc.trim());
    setEditingPl(false);
  };

  const visibleTracks = useMemo(
    () => (hideExplicit ? tracks.filter((t) => !t.explicit) : tracks),
    [tracks, hideExplicit]
  );

  const renderTrackActions = (
    tr: TrackInfo,
    onPlayClick: () => void
  ) => {
    const isDownloaded = downloadedIds.has(tr.id);
    const isDownloading = downloadingIds.has(tr.id);
    return (
      <div className="track-actions">
        <button
          type="button"
          className={`icon-btn ${isDownloaded ? "active" : ""}`}
          title={
            isDownloaded
              ? "Guardada offline en Rustify Downloads"
              : isDownloading
                ? "Descargando…"
                : "Descargar para reproducción offline"
          }
          disabled={isDownloading}
          onClick={() => void handleDownloadTrack(tr)}
        >
          {isDownloading ? (
            <Loader2 size={14} className="spin" />
          ) : isDownloaded ? (
            <Check size={14} />
          ) : (
            <Download size={14} />
          )}
        </button>
        <button
          type="button"
          className={`icon-btn ${favoriteIds.has(tr.id) ? "active" : ""}`}
          title={
            favoriteIds.has(tr.id)
              ? "Quitar de Favoritos"
              : "Guardar en Favoritos de YouTube Music"
          }
          onClick={() => onToggleFavorite(tr)}
        >
          <Heart size={14} fill={favoriteIds.has(tr.id) ? "currentColor" : "none"} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Añadir a una playlist de YouTube Music"
          onClick={() => onAddToPlaylist(tr)}
        >
          <FolderPlus size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Iniciar Radio (recomendaciones similares)"
          onClick={() => onStartRadio(tr)}
        >
          <Radio size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Añadir a la cola"
          onClick={() => onAddToQueue(tr)}
        >
          <ListPlus size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Reproducir"
          onClick={onPlayClick}
        >
          <Play size={14} fill="currentColor" />
        </button>
      </div>
    );
  };

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow" style={{ color: "#ff4e45" }}>
            <Youtube size={12} style={{ marginRight: 5, verticalAlign: -2 }} />
            Aeri visionOS / HLS Engine · Sin cuenta
          </div>
          <h2 className="view-title">YouTube Music</h2>
          <p className="view-subtitle">
            Motor de audio visionOS + fallback HLS anti-cortes, descargas offline, Charts, Moods, SponsorBlock y transferencia desde Spotify.
          </p>
        </div>

        <button
          type="button"
          className={`glass-btn ${autoRadioEnabled ? "primary" : ""}`}
          onClick={onToggleAutoRadio}
          title="Cuando está activa, al reproducir una canción en Explorar o Buscar se genera una radio automática por recomendación en lugar de saltar a los demás resultados de búsqueda."
        >
          <Radio size={14} />
          Auto-Radio: {autoRadioEnabled ? "Activa" : "Lista"}
        </button>
      </div>

      <div style={{ position: "relative" }}>
        <div className="search-bar">
          <Search size={18} color="var(--ink-secondary)" />
          <input
            type="text"
            value={query}
            onFocus={() => setShowSuggestions(true)}
            onBlur={() => window.setTimeout(() => setShowSuggestions(false), 160)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && looksLikeUrl && onResolveLink) {
                e.preventDefault();
                setResolvingLink(true);
                void onResolveLink(query.trim()).finally(() => setResolvingLink(false));
              }
            }}
            placeholder="Buscar en YouTube Music o pegar enlace de YouTube / Spotify / Apple Music..."
          />
          {looksLikeUrl && onResolveLink && (
            <button
              type="button"
              className="glass-btn primary"
              style={{ padding: "5px 12px", fontSize: 12 }}
              disabled={resolvingLink}
              onClick={() => {
                setResolvingLink(true);
                void onResolveLink(query.trim()).finally(() => setResolvingLink(false));
              }}
            >
              <Link2 size={13} />
              {resolvingLink ? "Abriendo…" : "Abrir enlace"}
            </button>
          )}
        </div>
        {showSuggestions && suggestions.length > 0 && !looksLikeUrl && (
          <div className="aeri-suggestions-dropdown">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="aeri-suggestion-item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setQuery(s);
                  setShowSuggestions(false);
                }}
              >
                <Search size={13} color="var(--ink-muted)" />
                <span>{s}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {showingSearch && (
        <div className="pill-tabs" style={{ marginBottom: 16 }}>
          {(
            [
              ["all", "Todo"],
              ["tracks", `Canciones (${tracks.length})`],
              ["artists", `Artistas (${artists.length})`],
              ["albums", `Álbumes (${albums.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`pill-tab ${searchFilter === id ? "active" : ""}`}
              onClick={() => setSearchFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {!showingSearch && (
        <div className="pill-tabs" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className={`pill-tab ${ytmTab === "explore" ? "active" : ""}`}
            onClick={() => {
              onSelectPlaylist(null);
              setYtmTab("explore");
            }}
          >
            <Compass size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
            Explorar
          </button>
          <button
            type="button"
            className={`pill-tab ${ytmTab === "charts" ? "active" : ""}`}
            onClick={() => {
              onSelectPlaylist(null);
              setYtmTab("charts");
            }}
          >
            <TrendingUp size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
            Charts
          </button>
          <button
            type="button"
            className={`pill-tab ${ytmTab === "moods" ? "active" : ""}`}
            onClick={() => {
              onSelectPlaylist(null);
              setSelectedMood(null);
              setYtmTab("moods");
            }}
          >
            <Sparkles size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
            Estados de ánimo
          </button>
          <button
            type="button"
            className={`pill-tab ${ytmTab === "playlists" ? "active" : ""}`}
            onClick={() => setYtmTab("playlists")}
          >
            <ListMusic size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
            Playlists ({playlists.length})
          </button>
          <button
            type="button"
            className={`pill-tab ${ytmTab === "favorites" ? "active" : ""}`}
            onClick={() => {
              onSelectPlaylist(null);
              setYtmTab("favorites");
            }}
          >
            <Heart size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
            Favoritos ({favorites.length})
          </button>
          <button
            type="button"
            className={`pill-tab ${ytmTab === "downloads" ? "active" : ""}`}
            onClick={() => {
              onSelectPlaylist(null);
              setYtmTab("downloads");
              refreshDownloads();
            }}
          >
            <HardDriveDownload size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
            Offline ({downloads.length})
          </button>
          {onOpenImportModal && (
            <button
              type="button"
              className="pill-tab"
              onClick={onOpenImportModal}
              title="Importar .M3U o convertir playlist de Spotify a YouTube Music"
            >
              <FolderInput size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
              Importar / M3U
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="glass-panel" style={{ color: "#fca5a5", marginBottom: 16 }}>
          {error}
        </div>
      )}

      {searching && (
        <div style={{ color: "var(--ink-secondary)", fontSize: 13.5, padding: "8px 4px" }}>
          Buscando en YouTube Music...
        </div>
      )}

      {showingSearch ? (
        <>
          {(searchFilter === "all" || searchFilter === "artists") && artists.length > 0 && (
            <section className="home-section" style={{ marginBottom: 24 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Artistas</h3>
              <div className="playlist-grid">
                {artists.map((ar) => (
                  <button
                    key={ar.id}
                    type="button"
                    className="playlist-card"
                    onClick={() => onOpenArtist(ar.id, "youtube")}
                  >
                    <div className="playlist-cover" style={{ borderRadius: "50%" }}>
                      {ar.image_url ? (
                        <img src={ar.image_url} loading="lazy" alt={ar.name} />
                      ) : (
                        <User size={28} color="var(--ink-muted)" />
                      )}
                    </div>
                    <div className="track-name">{ar.name}</div>
                    <div className="track-sub">Artista · YouTube Music</div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {(searchFilter === "all" || searchFilter === "tracks") && visibleTracks.length > 0 && (
            <section className="home-section" style={{ marginBottom: 24 }}>
              <div className="section-head" style={{ marginBottom: 10 }}>
                <h3 style={{ fontSize: 15, fontWeight: 600 }}>Canciones</h3>
                {autoRadioEnabled && (
                  <span className="radio-hint-pill">
                    <Radio size={11} />
                    Al reproducir inicia Radio por recomendación
                  </span>
                )}
              </div>
              <div className="track-list">
                {visibleTracks.map((tr, idx) => (
                  <div
                    key={tr.id}
                    className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                    onDoubleClick={() => playDiscoveryTrack(tr, visibleTracks, idx)}
                    onContextMenu={(e) => {
                      if (onTrackContextMenu) {
                        e.preventDefault();
                        onTrackContextMenu(tr, e);
                      }
                    }}
                  >
                    <div className="track-idx">
                      {activeTrackId === tr.id ? <EqBarsMini /> : idx + 1}
                    </div>
                    <div className="track-art">
                      {tr.cover_url ? (
                        <img src={tr.cover_url} loading="lazy" alt={tr.title} />
                      ) : (
                        <Music2 size={16} color="var(--ink-muted)" />
                      )}
                    </div>
                    <div className="track-main">
                      <div className="track-name">{tr.title}</div>
                      <div className="track-sub">
                        {tr.artist_id ? (
                          <button
                            type="button"
                            className="inline-entity-link"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenArtist(tr.artist_id!, "youtube");
                            }}
                          >
                            {tr.artist}
                          </button>
                        ) : (
                          tr.artist
                        )}
                        {tr.album && tr.album !== "YouTube Music" && (
                          <>
                            {" · "}
                            {tr.album_id ? (
                              <button
                                type="button"
                                className="inline-entity-link"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenAlbum(tr.album_id!, "youtube");
                                }}
                              >
                                {tr.album}
                              </button>
                            ) : (
                              tr.album
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    <div className="track-dur">
                      {tr.duration_ms > 0 ? formatMs(tr.duration_ms) : "YTM"}
                    </div>
                    {renderTrackActions(tr, () => playDiscoveryTrack(tr, tracks, idx))}
                  </div>
                ))}
              </div>
            </section>
          )}

          {(searchFilter === "all" || searchFilter === "albums") && albums.length > 0 && (
            <section className="home-section">
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Álbumes</h3>
              <div className="playlist-grid">
                {albums.map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    className="playlist-card"
                    onClick={() => onOpenAlbum(al.id, "youtube")}
                  >
                    <div className="playlist-cover">
                      {al.cover_url ? (
                        <img src={al.cover_url} loading="lazy" alt={al.name} />
                      ) : (
                        <Disc3 size={28} color="var(--ink-muted)" />
                      )}
                    </div>
                    <div className="track-name">{al.name}</div>
                    <div className="track-sub">
                      {al.artist}
                      {al.release_date ? ` · ${al.release_date}` : ""}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      ) : ytmTab === "playlists" ? (
        selectedPlaylist ? (
          <div>
            <button
              type="button"
              className="glass-btn"
              onClick={() => {
                setEditingPl(false);
                onSelectPlaylist(null);
              }}
              style={{ marginBottom: 14 }}
            >
              <ArrowLeft size={14} />
              Todas las playlists de YouTube Music
            </button>

            <div className="playlist-hero">
              <div className="playlist-hero-art">
                <PlaylistMosaicCover playlist={selectedPlaylist} size="hero" />
              </div>
              <div className="playlist-hero-meta" style={{ flex: 1 }}>
                <div className="view-eyebrow" style={{ color: "#ff4e45" }}>
                  Playlist de YouTube Music
                </div>
                {editingPl ? (
                  <form
                    onSubmit={(e) => void handleRenameSubmit(e)}
                    style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 420, marginTop: 6 }}
                  >
                    <input
                      type="text"
                      className="text-input"
                      value={editPlName}
                      onChange={(e) => setEditPlName(e.target.value)}
                      placeholder="Nombre de la playlist"
                      autoFocus
                    />
                    <input
                      type="text"
                      className="text-input"
                      value={editPlDesc}
                      onChange={(e) => setEditPlDesc(e.target.value)}
                      placeholder="Descripción opcional"
                    />
                    <div style={{ display: "flex", gap: 8 }}>
                      <button type="submit" className="glass-btn primary">
                        Guardar cambios
                      </button>
                      <button
                        type="button"
                        className="glass-btn"
                        onClick={() => setEditingPl(false)}
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <h2 className="view-title">{selectedPlaylist.name}</h2>
                    <p className="view-subtitle">
                      {selectedPlaylist.description
                        ? `${selectedPlaylist.description} · `
                        : ""}
                      {selectedPlaylist.tracks.length} canciones
                    </p>
                  </>
                )}

                <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
                  {selectedPlaylist.tracks.length > 0 && (
                    <>
                      <button
                        type="button"
                        className="glass-btn primary"
                        onClick={() => onPlayPlaylist(selectedPlaylist, 0, false)}
                      >
                        <Play size={14} fill="currentColor" />
                        Reproducir todo
                      </button>
                      <button
                        type="button"
                        className="glass-btn"
                        onClick={() => onPlayPlaylist(selectedPlaylist, 0, true)}
                      >
                        <Shuffle size={14} />
                        Aleatorio
                      </button>
                      <button
                        type="button"
                        className="glass-btn"
                        onClick={() => onStartRadio(selectedPlaylist.tracks[0])}
                      >
                        <Radio size={14} />
                        Radio desde esta playlist
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="glass-btn"
                    onClick={() => {
                      setEditPlName(selectedPlaylist.name);
                      setEditPlDesc(selectedPlaylist.description);
                      setEditingPl(true);
                    }}
                  >
                    <Edit3 size={14} />
                    Editar
                  </button>
                  {selectedPlaylist.tracks.length > 0 && (
                    <button
                      type="button"
                      className="glass-btn"
                      onClick={async () => {
                        if (!isTauriRuntime()) return;
                        const out = await save({
                          defaultPath: `${selectedPlaylist.name}.m3u8`,
                          filters: [{ name: "Playlist M3U", extensions: ["m3u8", "m3u"] }],
                        });
                        if (typeof out === "string" && out) {
                          try {
                            const n = await api.exportPlaylistM3u(
                              out,
                              selectedPlaylist.name,
                              selectedPlaylist.tracks
                            );
                            onShowToast?.(`Exportadas ${n} pistas a .M3U`);
                          } catch (e) {
                            onShowToast?.(String(e));
                          }
                        }
                      }}
                    >
                      <Download size={14} />
                      Exportar .M3U
                    </button>
                  )}
                  <button
                    type="button"
                    className="glass-btn"
                    style={{ color: "#fca5a5" }}
                    onClick={() => void onDeletePlaylist(selectedPlaylist.id)}
                  >
                    <Trash2 size={14} />
                    Eliminar
                  </button>
                </div>
              </div>
            </div>

            {selectedPlaylist.tracks.length === 0 ? (
              <div className="glass-panel" style={{ padding: 32, textAlign: "center" }}>
                <Music2 size={28} color="var(--ink-muted)" style={{ marginBottom: 8 }} />
                <div style={{ color: "var(--ink-secondary)", fontSize: 13.5 }}>
                  Esta playlist está vacía. Usa el botón <FolderPlus size={13} style={{ verticalAlign: -2 }} /> en cualquier canción de YouTube Music para añadir pistas.
                </div>
              </div>
            ) : (
              <div className="track-list">
                {selectedPlaylist.tracks.map((tr, pIdx) => (
                  <div
                    key={tr.id}
                    className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                    onDoubleClick={() => onPlayPlaylist(selectedPlaylist, pIdx, false)}
                    onContextMenu={(e) => {
                      if (onTrackContextMenu) {
                        e.preventDefault();
                        onTrackContextMenu(tr, e);
                      }
                    }}
                  >
                    <div className="track-idx">
                      {activeTrackId === tr.id ? <EqBarsMini /> : pIdx + 1}
                    </div>
                    <div className="track-art">
                      {tr.cover_url ? (
                        <img src={tr.cover_url} loading="lazy" alt={tr.title} />
                      ) : (
                        <Music2 size={16} color="var(--ink-muted)" />
                      )}
                    </div>
                    <div className="track-main">
                      <div className="track-name">{tr.title}</div>
                      <div className="track-sub">{tr.artist}</div>
                    </div>
                    <div className="track-dur">
                      {tr.duration_ms > 0 ? formatMs(tr.duration_ms) : "YTM"}
                    </div>
                    <div className="track-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title="Reproducir"
                        onClick={() => onPlayPlaylist(selectedPlaylist, pIdx, false)}
                      >
                        <Play size={14} fill="currentColor" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Iniciar Radio"
                        onClick={() => onStartRadio(tr)}
                      >
                        <Radio size={14} />
                      </button>
                      {pIdx > 0 && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Subir"
                          onClick={() =>
                            void onReorderPlaylistTrack(selectedPlaylist.id, pIdx, pIdx - 1)
                          }
                        >
                          <ArrowUp size={14} />
                        </button>
                      )}
                      {pIdx < selectedPlaylist.tracks.length - 1 && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Bajar"
                          onClick={() =>
                            void onReorderPlaylistTrack(selectedPlaylist.id, pIdx, pIdx + 1)
                          }
                        >
                          <ArrowDown size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        title="Quitar de la playlist"
                        onClick={() =>
                          void onRemoveTrackFromPlaylist(selectedPlaylist.id, tr.id)
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="section-head" style={{ marginBottom: 16 }}>
              <div className="section-title-wrap">
                <ListMusic size={17} color="var(--accent)" />
                <h3 style={{ fontSize: 16, fontWeight: 700 }}>
                  Tus playlists de YouTube Music
                </h3>
              </div>
              <button
                type="button"
                className="glass-btn primary"
                onClick={() => setCreatingPl((v) => !v)}
              >
                <Plus size={14} />
                Nueva playlist
              </button>
            </div>

            {creatingPl && (
              <form
                onSubmit={(e) => void handleCreateSubmit(e)}
                className="glass-panel ytm-create-inline"
              >
                <input
                  type="text"
                  className="text-input"
                  value={newPlName}
                  onChange={(e) => setNewPlName(e.target.value)}
                  placeholder="Nombre de la playlist (ej. Synthwave Mix)..."
                  autoFocus
                />
                <input
                  type="text"
                  className="text-input"
                  value={newPlDesc}
                  onChange={(e) => setNewPlDesc(e.target.value)}
                  placeholder="Descripción opcional..."
                />
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="submit"
                    className="glass-btn primary"
                    disabled={!newPlName.trim()}
                  >
                    Crear
                  </button>
                  <button
                    type="button"
                    className="glass-btn"
                    onClick={() => setCreatingPl(false)}
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            {spotifyConnected && (
              <div className="aeri-transfer-box">
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13.5, display: "flex", alignItems: "center", gap: 6 }}>
                    <ArrowRightLeft size={14} color="var(--accent)" />
                    Transferir playlist desde Spotify → YouTube Music (Aeri Transfer)
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginTop: 2 }}>
                    Empareja automáticamente tus canciones de Spotify con el catálogo de YouTube Music.
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <select
                    className="text-input"
                    style={{ width: "auto", minWidth: 210 }}
                    value={transferSourceId}
                    onChange={(e) => setTransferSourceId(e.target.value)}
                  >
                    <option value="liked">Canciones que me gustan (Spotify)</option>
                    {spotifyPlaylists.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name} ({sp.track_count})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="glass-btn primary"
                    disabled={transferring}
                    onClick={() => void handleTransferSpotify()}
                  >
                    {transferring ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <ArrowRightLeft size={14} />
                    )}
                    {transferring ? "Transfiriendo…" : "Transferir"}
                  </button>
                </div>
              </div>
            )}

            {playlists.length === 0 ? (
              <div className="glass-panel" style={{ padding: 36, textAlign: "center" }}>
                <ListMusic size={30} color="var(--ink-muted)" style={{ marginBottom: 10 }} />
                <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>
                  Crea tu primera playlist en YouTube Music
                </div>
                <div style={{ color: "var(--ink-secondary)", fontSize: 13.5, marginBottom: 16 }}>
                  Guarda tus canciones favoritas, arma mixes propios o guarda una cola entera de Radio en 1 clic.
                </div>
                <button
                  type="button"
                  className="glass-btn primary"
                  onClick={() => setCreatingPl(true)}
                >
                  <Plus size={14} />
                  Crear playlist
                </button>
              </div>
            ) : (
              <div className="playlist-grid">
                {playlists.map((pl) => (
                  <div
                    key={pl.id}
                    className="playlist-card ytm-pl-card"
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectPlaylist(pl.id)}
                  >
                    <div className="playlist-cover">
                      <PlaylistMosaicCover playlist={pl} />
                      {pl.tracks.length > 0 && (
                        <button
                          type="button"
                          className="ytm-pl-play"
                          title={`Reproducir ${pl.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onPlayPlaylist(pl, 0, false);
                          }}
                        >
                          <Play size={16} fill="currentColor" style={{ marginLeft: 1 }} />
                        </button>
                      )}
                    </div>
                    <div className="track-name">{pl.name}</div>
                    <div className="track-sub">
                      {pl.tracks.length} {pl.tracks.length === 1 ? "canción" : "canciones"} · YTM
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      ) : ytmTab === "charts" ? (
        <div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 16 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Top Charts de YouTube Music</h3>
            <div className="pill-tabs">
              {(
                [
                  ["ZZ", "Global"],
                  ["ES", "España"],
                  ["MX", "México"],
                  ["AR", "Argentina"],
                  ["CO", "Colombia"],
                  ["US", "EE. UU."],
                  ["JP", "Japón"],
                ] as const
              ).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  className={`pill-tab ${chartsCountry === code ? "active" : ""}`}
                  onClick={() => setChartsCountry(code)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {loadingCharts ? (
            <div style={{ color: "var(--ink-secondary)", fontSize: 13.5, padding: 12 }}>
              Cargando Charts…
            </div>
          ) : chartsSections.length === 0 ? (
            <div className="glass-panel" style={{ padding: 24, textAlign: "center", color: "var(--ink-secondary)" }}>
              No se encontraron listas de éxitos para esta región.
            </div>
          ) : (
            chartsSections.map((sec, idx) => (
              <section key={`chart-${sec.title}-${idx}`} className="home-section" style={{ marginBottom: 26 }}>
                <h3 style={{ fontSize: 15.5, fontWeight: 700, marginBottom: 12 }}>{sec.title}</h3>
                {sec.tracks.length > 0 && (
                  <div className="track-list" style={{ marginBottom: 14 }}>
                    {(hideExplicit ? sec.tracks.filter((t) => !t.explicit) : sec.tracks)
                      .slice(0, 15)
                      .map((tr, tIdx) => (
                        <div
                          key={tr.id}
                          className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                          onDoubleClick={() => playDiscoveryTrack(tr, sec.tracks, tIdx)}
                        >
                          <div className="track-idx">{activeTrackId === tr.id ? <EqBarsMini /> : tIdx + 1}</div>
                          <div className="track-art">
                            {tr.cover_url ? (
                              <img src={tr.cover_url} loading="lazy" alt={tr.title} />
                            ) : (
                              <Music2 size={16} color="var(--ink-muted)" />
                            )}
                          </div>
                          <div className="track-main">
                            <div className="track-name">{tr.title}</div>
                            <div className="track-sub">{tr.artist}</div>
                          </div>
                          <div className="track-dur">{tr.duration_ms > 0 ? formatMs(tr.duration_ms) : "YTM"}</div>
                          {renderTrackActions(tr, () => playDiscoveryTrack(tr, sec.tracks, tIdx))}
                        </div>
                      ))}
                  </div>
                )}
                {sec.albums.length > 0 && (
                  <div className="playlist-grid">
                    {sec.albums.map((al) => (
                      <button
                        key={al.id}
                        type="button"
                        className="playlist-card"
                        onClick={() => onOpenAlbum(al.id, "youtube")}
                      >
                        <div className="playlist-cover">
                          {al.cover_url ? (
                            <img src={al.cover_url} loading="lazy" alt={al.name} />
                          ) : (
                            <Disc3 size={28} color="var(--ink-muted)" />
                          )}
                        </div>
                        <div className="track-name">{al.name}</div>
                        <div className="track-sub">{al.artist}</div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ))
          )}
        </div>
      ) : ytmTab === "moods" ? (
        selectedMood ? (
          <div>
            <button
              type="button"
              className="glass-btn"
              onClick={() => setSelectedMood(null)}
              style={{ marginBottom: 14 }}
            >
              <ArrowLeft size={14} />
              Todos los estados de ánimo y géneros
            </button>
            <h3 style={{ fontSize: 20, fontWeight: 800, marginBottom: 16 }}>{selectedMood.title}</h3>
            {loadingMoodDetail ? (
              <div style={{ color: "var(--ink-secondary)", fontSize: 13.5 }}>Cargando categoría…</div>
            ) : (
              moodSections.map((sec, idx) => (
                <section key={`mood-${sec.title}-${idx}`} className="home-section" style={{ marginBottom: 24 }}>
                  <h4 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>{sec.title}</h4>
                  {sec.tracks.length > 0 && (
                    <div className="track-list" style={{ marginBottom: 14 }}>
                      {sec.tracks.slice(0, 12).map((tr, tIdx) => (
                        <div
                          key={tr.id}
                          className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                          onDoubleClick={() => playDiscoveryTrack(tr, sec.tracks, tIdx)}
                        >
                          <div className="track-idx">{activeTrackId === tr.id ? <EqBarsMini /> : tIdx + 1}</div>
                          <div className="track-art">
                            {tr.cover_url ? <img src={tr.cover_url} loading="lazy" alt={tr.title} /> : <Music2 size={16} color="var(--ink-muted)" />}
                          </div>
                          <div className="track-main">
                            <div className="track-name">{tr.title}</div>
                            <div className="track-sub">{tr.artist}</div>
                          </div>
                          <div className="track-dur">{tr.duration_ms > 0 ? formatMs(tr.duration_ms) : "YTM"}</div>
                          {renderTrackActions(tr, () => playDiscoveryTrack(tr, sec.tracks, tIdx))}
                        </div>
                      ))}
                    </div>
                  )}
                  {sec.albums.length > 0 && (
                    <div className="playlist-grid">
                      {sec.albums.map((al) => (
                        <button key={al.id} type="button" className="playlist-card" onClick={() => onOpenAlbum(al.id, "youtube")}>
                          <div className="playlist-cover">
                            {al.cover_url ? <img src={al.cover_url} loading="lazy" alt={al.name} /> : <Disc3 size={28} color="var(--ink-muted)" />}
                          </div>
                          <div className="track-name">{al.name}</div>
                          <div className="track-sub">{al.artist}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              ))
            )}
          </div>
        ) : loadingMoods ? (
          <div style={{ color: "var(--ink-secondary)", fontSize: 13.5, padding: 12 }}>
            Cargando estados de ánimo y géneros…
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            {moodGroups.map((group) => (
              <section key={group.title}>
                <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>{group.title}</h3>
                <div className="aeri-moods-grid">
                  {group.moods.map((m) => (
                    <button
                      key={`${group.title}-${m.params}`}
                      type="button"
                      className="aeri-mood-pill"
                      style={{ ["--mood-stripe" as string]: m.color || "var(--accent)" }}
                      onClick={() => void handleOpenMood(m)}
                    >
                      <span>{m.title}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )
      ) : ytmTab === "downloads" ? (
        <div>
          <div className="section-head" style={{ marginBottom: 14 }}>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Descargas Offline (Aeri Offline Cache)</h3>
              <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginTop: 2 }}>
                Guardadas en <code>Música/Rustify Downloads</code> — se reproducen en 0 ms incluso sin Internet.
              </div>
            </div>
            {downloads.length > 0 && (
              <button
                type="button"
                className="glass-btn primary"
                onClick={() =>
                  onPlayTrack(
                    downloads[0].track,
                    undefined,
                    downloads.slice(1).map((d) => d.track)
                  )
                }
              >
                <Play size={14} fill="currentColor" />
                Reproducir todo ({downloads.length})
              </button>
            )}
          </div>
          {downloads.length === 0 ? (
            <div className="glass-panel" style={{ padding: 32, textAlign: "center" }}>
              <HardDriveDownload size={28} color="var(--ink-muted)" style={{ marginBottom: 8 }} />
              <div style={{ color: "var(--ink-secondary)", fontSize: 13.5 }}>
                Aún no tienes canciones descargadas. Pulsa el icono de descarga en cualquier pista de YouTube Music para guardarla offline.
              </div>
            </div>
          ) : (
            <div className="track-list">
              {downloads.map((d, dIdx) => (
                <div
                  key={d.video_id}
                  className={`track-row ${activeTrackId === d.video_id ? "playing" : ""}`}
                  onDoubleClick={() =>
                    onPlayTrack(
                      d.track,
                      undefined,
                      downloads.slice(dIdx + 1).map((x) => x.track)
                    )
                  }
                >
                  <div className="track-idx">{activeTrackId === d.video_id ? <EqBarsMini /> : dIdx + 1}</div>
                  <div className="track-art">
                    {d.track.cover_url ? (
                      <img src={d.track.cover_url} loading="lazy" alt={d.track.title} />
                    ) : (
                      <Music2 size={16} color="var(--ink-muted)" />
                    )}
                  </div>
                  <div className="track-main">
                    <div className="track-name" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span>{d.track.title}</span>
                      <span className="aeri-badge-offline">
                        {d.codec_label} · {(d.size_bytes / (1024 * 1024)).toFixed(1)} MB
                      </span>
                    </div>
                    <div className="track-sub">{d.track.artist}</div>
                  </div>
                  <div className="track-dur">
                    {d.track.duration_ms > 0 ? formatMs(d.track.duration_ms) : "Offline"}
                  </div>
                  <div className="track-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      title="Reproducir offline"
                      onClick={() =>
                        onPlayTrack(
                          d.track,
                          undefined,
                          downloads.slice(dIdx + 1).map((x) => x.track)
                        )
                      }
                    >
                      <Play size={14} fill="currentColor" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Eliminar descarga del disco"
                      onClick={() => void handleDeleteDownload(d.video_id, d.track.title)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : ytmTab === "favorites" ? (
        favorites.length === 0 ? (
          <div className="glass-panel" style={{ padding: 32, textAlign: "center" }}>
            <Heart size={28} color="var(--ink-muted)" style={{ marginBottom: 8 }} />
            <div style={{ color: "var(--ink-secondary)", fontSize: 13.5 }}>
              Aún no has guardado canciones favoritas de YouTube Music. Toca el corazón en cualquier pista para añadirla aquí.
            </div>
          </div>
        ) : (
          <div className="track-list">
            {favorites.map((tr, fIdx) => (
              <div
                key={tr.id}
                className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                onDoubleClick={() => onPlayTrack(tr, undefined, favorites.slice(fIdx + 1))}
                onContextMenu={(e) => {
                  if (onTrackContextMenu) {
                    e.preventDefault();
                    onTrackContextMenu(tr, e);
                  }
                }}
              >
                <div className="track-idx">
                  {activeTrackId === tr.id ? <EqBarsMini /> : fIdx + 1}
                </div>
                <div className="track-art">
                  {tr.cover_url ? (
                    <img src={tr.cover_url} loading="lazy" alt={tr.title} />
                  ) : (
                    <Music2 size={16} color="var(--ink-muted)" />
                  )}
                </div>
                <div className="track-main">
                  <div className="track-name">{tr.title}</div>
                  <div className="track-sub">{tr.artist}</div>
                </div>
                <div className="track-dur">
                  {tr.duration_ms > 0 ? formatMs(tr.duration_ms) : "YTM"}
                </div>
                {renderTrackActions(tr, () =>
                  onPlayTrack(tr, undefined, favorites.slice(fIdx + 1))
                )}
              </div>
            ))}
          </div>
        )
      ) : loadingHome ? (
        <div style={{ color: "var(--ink-secondary)", fontSize: 13.5, padding: 12 }}>
          Cargando explorar de YouTube Music...
        </div>
      ) : (
        sections.map((sec, idx) => (
          <section key={`${sec.title}-${idx}`} className="home-section" style={{ marginBottom: 28 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>{sec.title}</h3>

            {sec.tracks.length > 0 && (
              <div className="track-list" style={{ marginBottom: 16 }}>
                {sec.tracks.slice(0, 10).map((tr, tIdx) => (
                  <div
                    key={tr.id}
                    className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                    onDoubleClick={() => playDiscoveryTrack(tr, sec.tracks, tIdx)}
                    onContextMenu={(e) => {
                      if (onTrackContextMenu) {
                        e.preventDefault();
                        onTrackContextMenu(tr, e);
                      }
                    }}
                  >
                    <div className="track-idx">
                      {activeTrackId === tr.id ? <EqBarsMini /> : tIdx + 1}
                    </div>
                    <div className="track-art">
                      {tr.cover_url ? (
                        <img src={tr.cover_url} loading="lazy" alt={tr.title} />
                      ) : (
                        <Music2 size={16} color="var(--ink-muted)" />
                      )}
                    </div>
                    <div className="track-main">
                      <div className="track-name">{tr.title}</div>
                      <div className="track-sub">{tr.artist}</div>
                    </div>
                    <div className="track-dur">
                      {tr.duration_ms > 0 ? formatMs(tr.duration_ms) : "YTM"}
                    </div>
                    {renderTrackActions(tr, () => playDiscoveryTrack(tr, sec.tracks, tIdx))}
                  </div>
                ))}
              </div>
            )}

            {sec.albums.length > 0 && (
              <div className="playlist-grid">
                {sec.albums.map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    className="playlist-card"
                    onClick={() => onOpenAlbum(al.id, "youtube")}
                  >
                    <div className="playlist-cover">
                      {al.cover_url ? (
                        <img src={al.cover_url} loading="lazy" alt={al.name} />
                      ) : (
                        <Disc3 size={28} color="var(--ink-muted)" />
                      )}
                    </div>
                    <div className="track-name">{al.name}</div>
                    <div className="track-sub">{al.artist}</div>
                  </button>
                ))}
              </div>
            )}
          </section>
        ))
      )}
    </div>
  );
};

export const YouTubeMusicView = React.memo(YouTubeMusicViewInner);
