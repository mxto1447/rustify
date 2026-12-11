import React, { useEffect, useRef, useState } from "react";
import { Disc3, Heart, ListPlus, Music2, Play, Radio, Search, User, Youtube } from "lucide-react";
import { api, formatMs } from "../api";
import type { AlbumSummary, ArtistSummary, TrackInfo, YtmHomeSection } from "../types";

interface Props {
  activeTrackId: string | null;
  externalQuery?: string;
  favorites: TrackInfo[];
  favoriteIds: Set<string>;
  onToggleFavorite: (track: TrackInfo) => void;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onStartRadio: (track: TrackInfo) => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
}

const EqBarsMini = () => (
  <span className="eq-bars-mini" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);

const YouTubeMusicViewInner: React.FC<Props> = ({
  activeTrackId,
  externalQuery,
  favorites,
  favoriteIds,
  onToggleFavorite,
  onPlayTrack,
  onAddToQueue,
  onStartRadio,
  onOpenArtist,
  onOpenAlbum,
}) => {
  const [query, setQuery] = useState(externalQuery || "");
  const [ytmTab, setYtmTab] = useState<"explore" | "favorites">("explore");
  const [searchFilter, setSearchFilter] = useState<"all" | "tracks" | "artists" | "albums">("all");
  const [searching, setSearching] = useState(false);
  const [loadingHome, setLoadingHome] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sections, setSections] = useState<YtmHomeSection[]>([]);
  const [tracks, setTracks] = useState<TrackInfo[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [albums, setAlbums] = useState<AlbumSummary[]>([]);
  const searchSeqRef = useRef(0);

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
            Reproduce canciones, explora lanzamientos y abre páginas de artistas o álbumes directo desde YouTube Music.
          </p>
        </div>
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
            onClick={() => setYtmTab("explore")}
          >
            Explorar
          </button>
          <button
            type="button"
            className={`pill-tab ${ytmTab === "favorites" ? "active" : ""}`}
            onClick={() => setYtmTab("favorites")}
          >
            <Heart size={12} style={{ marginRight: 6, verticalAlign: -1 }} />
            Favoritos ({favorites.length})
          </button>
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
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Canciones</h3>
              <div className="track-list">
                {tracks.map((tr, idx) => (
                  <div
                    key={tr.id}
                    className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                    onDoubleClick={() => onPlayTrack(tr, undefined, tracks.slice(idx + 1))}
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
                        title="Reproducir"
                        onClick={() => onPlayTrack(tr, undefined, tracks.slice(idx + 1))}
                      >
                        <Play size={14} fill="currentColor" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Iniciar Radio (Auto-Mix)"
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
                    </div>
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
                <div className="track-actions">
                  <button
                    type="button"
                    className="icon-btn active"
                    title="Quitar de Favoritos"
                    onClick={() => onToggleFavorite(tr)}
                  >
                    <Heart size={14} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Reproducir"
                    onClick={() => onPlayTrack(tr, undefined, favorites.slice(fIdx + 1))}
                  >
                    <Play size={14} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Iniciar Radio (Auto-Mix)"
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
                </div>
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
                    onDoubleClick={() => onPlayTrack(tr, undefined, sec.tracks.slice(tIdx + 1))}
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
                        title="Iniciar Radio (Auto-Mix)"
                        onClick={() => onStartRadio(tr)}
                      >
                        <Radio size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Reproducir"
                        onClick={() => onPlayTrack(tr, undefined, sec.tracks.slice(tIdx + 1))}
                      >
                        <Play size={14} fill="currentColor" />
                      </button>
                    </div>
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
