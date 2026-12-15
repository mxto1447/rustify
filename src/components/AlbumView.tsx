import React, { useEffect, useState } from "react";
import { ArrowLeft, Disc3, FolderPlus, Image, ListPlus, Play, Shuffle } from "lucide-react";
import { api, formatMs } from "../api";
import type { AlbumPage, TrackInfo } from "../types";

interface Props {
  albumId: string;
  source: "spotify_api" | "youtube";
  activeTrackId: string | null;
  onBack: () => void;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onAddToYtmPlaylist?: (track: TrackInfo) => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenCoverLightbox: (url: string, title: string, subtitle: string) => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
}

export const AlbumView: React.FC<Props> = ({
  albumId,
  source,
  activeTrackId,
  onBack,
  onPlayTrack,
  onAddToQueue,
  onAddToYtmPlaylist,
  onOpenArtist,
  onOpenCoverLightbox,
  onTrackContextMenu,
}) => {
  const [page, setPage] = useState<AlbumPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const req =
      source === "youtube"
        ? api.ytmGetAlbumPage(albumId)
        : api.spotifyGetAlbumPage(albumId);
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
  }, [albumId, source]);

  const shuffleAlbum = () => {
    if (!page || page.tracks.length === 0) return;
    const shuffled = [...page.tracks].sort(() => Math.random() - 0.5);
    onPlayTrack(shuffled[0], undefined, shuffled.slice(1));
  };

  return (
    <div>
      <button type="button" className="glass-btn" onClick={onBack} style={{ marginBottom: 14 }}>
        <ArrowLeft size={14} />
        Volver
      </button>

      {loading && (
        <div style={{ color: "var(--ink-secondary)", padding: 24 }}>Cargando álbum...</div>
      )}

      {error && (
        <div className="glass-panel" style={{ color: "#fca5a5" }}>
          {error}
        </div>
      )}

      {!loading && page && (
        <>
          <div className="entity-hero">
            {page.album.cover_url && (
              <div
                className="entity-hero-bg"
                style={{ backgroundImage: `url(${page.album.cover_url})` }}
              />
            )}
            <div className="entity-hero-inner">
              <div className="entity-hero-art">
                {page.album.cover_url ? (
                  <img src={page.album.cover_url} alt={page.album.name} />
                ) : (
                  <Disc3 size={46} color="var(--ink-muted)" />
                )}
              </div>
              <div className="entity-hero-meta">
                <div className="view-eyebrow">
                  {page.album.album_type} · {source === "youtube" ? "YouTube Music" : "Spotify"}
                </div>
                <h2 className="view-title">{page.album.name}</h2>
                <p className="view-subtitle">
                  {page.album.artist_id ? (
                    <button
                      type="button"
                      className="inline-entity-link"
                      onClick={() => onOpenArtist(page.album.artist_id!, source)}
                    >
                      {page.album.artist}
                    </button>
                  ) : (
                    page.album.artist
                  )}
                  {page.album.release_date ? ` · ${page.album.release_date}` : ""}
                  {` · ${page.tracks.length} canciones`}
                </p>
                {page.tracks.length > 0 && (
                  <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                    <button
                      type="button"
                      className="glass-btn primary"
                      onClick={() =>
                        onPlayTrack(page.tracks[0], page.album.uri, page.tracks.slice(1))
                      }
                    >
                      <Play size={14} fill="currentColor" />
                      Reproducir álbum
                    </button>
                    <button type="button" className="glass-btn" onClick={shuffleAlbum}>
                      <Shuffle size={14} />
                      Aleatorio
                    </button>
                    {page.album.cover_url && (
                      <button
                        type="button"
                        className="glass-btn"
                        onClick={() =>
                          onOpenCoverLightbox(
                            page.album.cover_url!,
                            page.album.name,
                            page.album.artist
                          )
                        }
                      >
                        <Image size={14} />
                        Ver carátula
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="track-list" style={{ marginBottom: 24 }}>
            {page.tracks.map((tr, idx) => (
              <div
                key={`${tr.id}-${idx}`}
                className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                onDoubleClick={() => onPlayTrack(tr, page.album.uri, page.tracks.slice(idx + 1))}
                onContextMenu={(e) => {
                  if (onTrackContextMenu) {
                    e.preventDefault();
                    onTrackContextMenu(tr, e);
                  }
                }}
              >
                <div className="track-idx">{idx + 1}</div>
                <div className="track-main">
                  <div className="track-name">{tr.title}</div>
                  <div className="track-sub">{tr.artist}</div>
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
                  <button
                    type="button"
                    className="icon-btn"
                    title="Reproducir"
                    onClick={() => onPlayTrack(tr, page.album.uri, page.tracks.slice(idx + 1))}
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

          {(page.label || page.copyrights.length > 0) && (
            <div style={{ fontSize: 11.5, color: "var(--ink-muted)", lineHeight: 1.6 }}>
              {page.label && <div>Sello: {page.label}</div>}
              {page.copyrights.map((c, i) => (
                <div key={i}>{c}</div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
