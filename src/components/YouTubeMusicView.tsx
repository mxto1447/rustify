import React, { useEffect, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Disc3,
  Download,
  Edit3,
  FolderInput,
  FolderPlus,
  Heart,
  ListMusic,
  ListPlus,
  Music2,
  Play,
  Plus,
  Radio,
  Search,
  Shuffle,
  Trash2,
  User,
  Youtube,
} from "lucide-react";
import { api, formatMs, isTauriRuntime } from "../api";
import type {
  AlbumSummary,
  ArtistSummary,
  TrackInfo,
  YtmHomeSection,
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
  const [ytmTab, setYtmTab] = useState<"explore" | "playlists" | "favorites">(
    selectedPlaylistId ? "playlists" : "explore"
  );
  const [searchFilter, setSearchFilter] = useState<"all" | "tracks" | "artists" | "albums">("all");
  const [searching, setSearching] = useState(false);
  const [loadingHome, setLoadingHome] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sections, setSections] = useState<YtmHomeSection[]>([]);
  const [tracks, setTracks] = useState<TrackInfo[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [albums, setAlbums] = useState<AlbumSummary[]>([]);

  const [creatingPl, setCreatingPl] = useState(false);
  const [newPlName, setNewPlName] = useState("");
  const [newPlDesc, setNewPlDesc] = useState("");

  const [editingPl, setEditingPl] = useState(false);
  const [editPlName, setEditPlName] = useState("");
  const [editPlDesc, setEditPlDesc] = useState("");

  const searchSeqRef = useRef(0);

  const selectedPlaylist = playlists.find((p) => p.id === selectedPlaylistId) ?? null;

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

  const renderTrackActions = (
    tr: TrackInfo,
    onPlayClick: () => void
  ) => (
    <div className="track-actions">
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

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow" style={{ color: "#ff4e45" }}>
            <Youtube size={12} style={{ marginRight: 5, verticalAlign: -2 }} />
            Sonora Multi-Provider
          </div>
          <h2 className="view-title">YouTube Music</h2>
          <p className="view-subtitle">
            Crea tus propias playlists, escucha radios automáticas basadas en lo que eliges y explora lanzamientos.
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

      <div className="search-bar">
        <Search size={18} color="var(--ink-secondary)" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar en YouTube Music (canciones, artistas, álbumes)..."
        />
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
            Explorar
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
          {onOpenImportModal && (
            <button
              type="button"
              className="pill-tab"
              onClick={onOpenImportModal}
              title="Importar .M3U o convertir playlist de Spotify a YouTube Music"
            >
              <FolderInput size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
              Importar / Convertir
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

          {(searchFilter === "all" || searchFilter === "tracks") && tracks.length > 0 && (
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
                {tracks.map((tr, idx) => (
                  <div
                    key={tr.id}
                    className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                    onDoubleClick={() => playDiscoveryTrack(tr, tracks, idx)}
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
