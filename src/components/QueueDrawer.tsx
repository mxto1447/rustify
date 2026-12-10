import React from "react";
import { Music2, Play, RefreshCw, X } from "lucide-react";
import { formatMs } from "../api";
import type { QueueState, TrackInfo } from "../types";

interface Props {
  open: boolean;
  queue: QueueState;
  loading: boolean;
  spotifyConnected: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onPlayTrack: (track: TrackInfo) => void;
}

export const QueueDrawer: React.FC<Props> = ({
  open,
  queue,
  loading,
  spotifyConnected,
  onClose,
  onRefresh,
  onPlayTrack,
}) => {
  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="queue-drawer" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <h3 style={{ fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 700 }}>
            Cola de reproducción
          </h3>
          <div style={{ display: "flex", gap: 4 }}>
            <button type="button" className="icon-btn" onClick={onRefresh} title="Actualizar cola">
              <RefreshCw size={15} />
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Cerrar">
              <X size={16} />
            </button>
          </div>
        </div>

        {!spotifyConnected && (
          <div className="glass-panel" style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
            Conecta Spotify API en Ajustes para ver y editar tu cola en tiempo real.
          </div>
        )}

        {queue.currently_playing && (
          <div>
            <div className="nav-section-label" style={{ paddingLeft: 0 }}>
              Sonando ahora
            </div>
            <div className="glass-panel" style={{ padding: 12, display: "flex", gap: 12, alignItems: "center" }}>
              <div className="track-art">
                {queue.currently_playing.cover_url ? (
                  <img src={queue.currently_playing.cover_url} alt="" />
                ) : (
                  <Music2 size={16} color="var(--ink-muted)" />
                )}
              </div>
              <div className="track-main">
                <div className="track-name" style={{ color: "var(--accent)" }}>
                  {queue.currently_playing.title}
                </div>
                <div className="track-sub">{queue.currently_playing.artist}</div>
              </div>
            </div>
          </div>
        )}

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            A continuación ({queue.queue.length})
          </div>
          {loading ? (
            <div style={{ fontSize: 13, color: "var(--ink-secondary)", padding: 10 }}>
              Cargando cola...
            </div>
          ) : queue.queue.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--ink-secondary)", padding: 10 }}>
              No hay pistas en cola.
            </div>
          ) : (
            <div className="track-list">
              {queue.queue.map((tr, idx) => (
                <div
                  key={`${tr.id}-${idx}`}
                  className="track-row"
                  style={{ gridTemplateColumns: "40px 1fr auto auto" }}
                >
                  <div className="track-art" style={{ width: 38, height: 38 }}>
                    {tr.cover_url ? (
                      <img src={tr.cover_url} alt="" />
                    ) : (
                      <Music2 size={15} color="var(--ink-muted)" />
                    )}
                  </div>
                  <div className="track-main">
                    <div className="track-name" style={{ fontSize: 13 }}>
                      {tr.title}
                    </div>
                    <div className="track-sub">{tr.artist}</div>
                  </div>
                  <div className="track-dur">{formatMs(tr.duration_ms)}</div>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onPlayTrack(tr)}
                    title="Reproducir ahora"
                  >
                    <Play size={13} fill="currentColor" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
