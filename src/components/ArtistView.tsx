import React, { useEffect, useState } from "react";
import { ArrowLeft, Disc3, FolderPlus, ListPlus, Music2, Play, Radio, Shuffle, User } from "lucide-react";
import { api, formatMs } from "../api";
import type { ArtistPage, TrackInfo } from "../types";

interface Props {
  artistId: string;
  source: "spotify_api" | "youtube";
  activeTrackId: string | null;
  onBack: () => void;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onAddToYtmPlaylist?: (track: TrackInfo) => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onStartRadio: (track: TrackInfo) => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
}

export const ArtistView: React.FC<Props> = ({
  artistId,
  source,
  activeTrackId,
  onBack,
  onPlayTrack,
  onAddToQueue,
  onAddToYtmPlaylist,
  onOpenAlbum,
  onStartRadio,
  onTrackContextMenu,
}) => {
  const [page, setPage] = useState<ArtistPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const req =
      source === "youtube"
        ? api.ytmGetArtistPage(artistId)
        : api.spotifyGetArtistPage(artistId);
    req
      .then((res) => {
        if (!cancelled) setPage(res);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artistId, source]);

  const shuffleTracks = () => {
    if (!page || page.top_tracks.length === 0) return;
    const shuffled = [...page.top_tracks].sort(() => Math.random() - 0.5);
    onPlayTrack(shuffled[0], undefined, shuffled.slice(1));
  };

  return (
    <div>
      <button type="button" className="glass-btn" onClick={onBack} style={{ marginBottom: 14 }}>
        <ArrowLeft size={14} />
        Volver
      </button>

      {loading && (
        <div style={{ color: "var(--ink-secondary)", padding: 24 }}>Cargando artista...</div>
      )}

      {error && (
        <div className="glass-panel" style={{ color: "#fca5a5" }}>
          {error}
        </div>
      )}

      {!loading && page && (
        <>
          <div className="entity-hero">
            {page.artist.image_url && (
              <div
                className="entity-hero-bg"
                style={{ backgroundImage: `url(${page.artist.image_url})` }}
              />
            )}
            <div className="entity-hero-inner">
              <div className="entity-hero-art round">
                {page.artist.image_url ? (
                  <img src={page.artist.image_url} alt={page.artist.name} />
                ) : (
                  <User size={46} color="var(--ink-muted)" />
                )}
              </div>
              <div className="entity-hero-meta">
                <div className="view-eyebrow">
                  Artista · {source === "youtube" ? "YouTube Music" : "Spotify"}
                </div>
                <h2 className="view-title">{page.artist.name}</h2>
                <p className="view-subtitle">
                  {page.artist.followers !== null
                    ? `${page.artist.followers.toLocaleString()} seguidores`
                    : "Perfil de artista"}
                  {page.artist.genres.length > 0
                    ? ` · ${page.artist.genres.slice(0, 3).join(", ")}`
                    : ""}
                </p>
                {page.top_tracks.length > 0 && (
                  <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="glass-btn primary"
                      onClick={() =>
                        onPlayTrack(
                          page.top_tracks[0],
                          page.artist.uri,
                          page.top_tracks.slice(1)
                        )
                      }
                    >
                      <Play size={14} fill="currentColor" />
                      Reproducir
                    </button>
                    <button type="button" className="glass-btn" onClick={shuffleTracks}>
                      <Shuffle size={14} />
                      Aleatorio
                    </button>
                    {source === "spotify_api" && (
                      <button
                        type="button"
                        className="glass-btn"
                        onClick={() => onStartRadio(page.top_tracks[0])}
                      >
                        <Radio size={14} />
                        Radio del artista
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {page.top_tracks.length > 0 && (
            <section className="home-section" style={{ marginBottom: 28 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>Populares</h3>
              <div className="track-list">
                {page.top_tracks.map((tr, idx) => (
                  <div
                    key={`${tr.id}-${idx}`}
                    className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                    onDoubleClick={() =>
                      onPlayTrack(tr, undefined, page.top_tracks.slice(idx + 1))
                    }
                    onContextMenu={(e) => {
                      if (onTrackContextMenu) {
                        e.preventDefault();
                        onTrackContextMenu(tr, e);
                      }
                    }}
                  >
                    <div className="track-idx">{idx + 1}</div>
                    <div className="track-art">
                      {tr.cover_url ? (
                        <img src={tr.cover_url} loading="lazy" alt={tr.title} />
                      ) : (
                        <Music2 size={16} color="var(--ink-muted)" />
                      )}
                    </div>
                    <div className="track-main">
                      <div className="track-name">{tr.title}</div>
                      <div className="track-sub">{tr.album || tr.artist}</div>
                    </div>
                    <div className="track-dur">
                      {tr.duration_ms > 0 ? formatMs(tr.duration_ms) : ""}
                    </div>
                    <div className="track-actions">
                      {source === "youtube" && onAddToYtmPlaylist && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Añadir a playlist de YouTube Music"
                          onClick={() => onAddToYtmPlaylist(tr)}
                        >
                          <FolderPlus size={14} />
                        </button>
                      )}
                      {source === "youtube" && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Iniciar Radio"
                          onClick={() => onStartRadio(tr)}
                        >
                          <Radio size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        title="Reproducir"
                        onClick={() =>
                          onPlayTrack(tr, undefined, page.top_tracks.slice(idx + 1))
                        }
                      >
                        <Play size={14} fill="currentColor" />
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

          {page.albums.length > 0 && (
            <section className="home-section" style={{ marginBottom: 28 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>Álbumes</h3>
              <div className="playlist-grid">
                {page.albums.map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    className="playlist-card"
                    onClick={() => onOpenAlbum(al.id, source)}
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
                      {al.release_date?.slice(0, 4) || "Álbum"}
                      {al.total_tracks > 0 ? ` · ${al.total_tracks} temas` : ""}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {page.singles.length > 0 && (
            <section className="home-section">
              <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>Sencillos y EPs</h3>
              <div className="playlist-grid">
                {page.singles.map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    className="playlist-card"
                    onClick={() => onOpenAlbum(al.id, source)}
                  >
                    <div className="playlist-cover">
                      {al.cover_url ? (
                        <img src={al.cover_url} loading="lazy" alt={al.name} />
                      ) : (
                        <Disc3 size={28} color="var(--ink-muted)" />
                      )}
                    </div>
                    <div className="track-name">{al.name}</div>
                    <div className="track-sub">{al.release_date?.slice(0, 4) || "Sencillo"}</div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
