import React, { useMemo, useState } from "react";
import { Disc3, Play, RefreshCw, Sparkles } from "lucide-react";
import type { AlbumSummary } from "../types";

interface Props {
  releases: AlbumSummary[];
  loading: boolean;
  onRefresh: () => void;
  onOpenAlbum: (albumId: string) => void;
  onPlayAlbum: (album: AlbumSummary) => void;
}

export const WhatsNewView: React.FC<Props> = ({
  releases,
  loading,
  onRefresh,
  onOpenAlbum,
  onPlayAlbum,
}) => {
  const [filter, setFilter] = useState<"all" | "albums" | "singles">("all");

  const filtered = useMemo(() => {
    if (filter === "albums") {
      return releases.filter((r) => r.album_type.toLowerCase() === "album");
    }
    if (filter === "singles") {
      return releases.filter((r) => {
        const t = r.album_type.toLowerCase();
        return t === "single" || t === "ep";
      });
    }
    return releases;
  }, [releases, filter]);

  return (
    <div className="whats-new-view">
      <div className="view-header">
        <div>
          <div className="view-eyebrow">
            <Sparkles size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
            Artistas que sigues
          </div>
          <h2 className="view-title">Novedades (What&apos;s New)</h2>
          <p className="view-subtitle">
            Últimos álbumes, sencillos y EPs de tus artistas seguidos en Spotify.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div className="mystify-filter-chips">
            <button
              type="button"
              className={`mystify-chip ${filter === "all" ? "active" : ""}`}
              onClick={() => setFilter("all")}
            >
              Todo ({releases.length})
            </button>
            <button
              type="button"
              className={`mystify-chip ${filter === "albums" ? "active" : ""}`}
              onClick={() => setFilter("albums")}
            >
              Álbumes
            </button>
            <button
              type="button"
              className={`mystify-chip ${filter === "singles" ? "active" : ""}`}
              onClick={() => setFilter("singles")}
            >
              Singles y EPs
            </button>
          </div>
          <button
            type="button"
            className="glass-btn"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? "spin" : ""} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {loading && releases.length === 0 ? (
        <div className="glass-panel" style={{ padding: 36, textAlign: "center", color: "var(--ink-secondary)" }}>
          Buscando nuevos lanzamientos de tus artistas…
        </div>
      ) : filtered.length === 0 ? (
        <div className="glass-panel" style={{ padding: 36, textAlign: "center", color: "var(--ink-secondary)" }}>
          No hay lanzamientos recientes en esta categoría.
        </div>
      ) : (
        <div className="mystify-shelf-grid">
          {filtered.map((item) => (
            <div
              key={item.uri || item.id}
              className="mystify-media-card"
              onClick={() => onOpenAlbum(item.id)}
            >
              <div className="mystify-media-art">
                {item.cover_url ? (
                  <img src={item.cover_url} alt={item.name} loading="lazy" />
                ) : (
                  <div className="mystify-media-art-fallback">
                    <Disc3 size={28} />
                  </div>
                )}
                <button
                  type="button"
                  className="mystify-card-play-fab"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayAlbum(item);
                  }}
                  title="Reproducir lanzamiento"
                >
                  <Play size={16} fill="currentColor" />
                </button>
              </div>
              <div className="mystify-media-title" title={item.name}>
                {item.name}
              </div>
              <div className="mystify-media-sub" title={item.artist}>
                {item.artist}
                {item.release_date ? ` · ${item.release_date}` : ""}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
