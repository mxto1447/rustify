import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  FolderPlus,
  ListMusic,
  Music2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { api, formatMs } from "../api";
import type { HistoryEntry, QueueState, TrackInfo } from "../types";

interface Props {
  open: boolean;
  queue: QueueState;
  loading: boolean;
  spotifyConnected: boolean;
  editableQueue?: boolean;
  radioSeed?: TrackInfo | null;
  onClose: () => void;
  onRefresh: () => void;
  onPlayTrack: (track: TrackInfo, queueIndex?: number) => void;
  onRemoveQueueIndex?: (index: number) => void;
  onReorderQueue?: (fromIndex: number, toIndex: number) => void;
  onClearQueue?: () => void;
  onUndoQueue?: () => void;
  keepQueueOnSwitch?: boolean;
  onToggleKeepQueue?: (keep: boolean) => void;
  shuffleMode?: string;
  onChangeShuffleMode?: (mode: string) => void;
  onSaveQueueAsPlaylist?: (tracks: TrackInfo[]) => void;
  onRefreshRadio?: (seed: TrackInfo) => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
}

export const QueueDrawer: React.FC<Props> = ({
  open,
  queue,
  loading,
  spotifyConnected,
  editableQueue = false,
  radioSeed = null,
  onClose,
  onRefresh,
  onPlayTrack,
  onRemoveQueueIndex,
  onReorderQueue,
  onClearQueue,
  onUndoQueue,
  keepQueueOnSwitch = false,
  onToggleKeepQueue,
  shuffleMode = "random",
  onChangeShuffleMode,
  onSaveQueueAsPlaylist,
  onRefreshRadio,
  onTrackContextMenu,
}) => {
  const [tab, setTab] = useState<"queue" | "history">("queue");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    if (open && tab === "history") {
      void api.getListeningHistory().then(setHistory).catch(() => {});
    }
  }, [open, tab]);

  if (!open) return null;

  const allQueueTracks = [
    ...(queue.currently_playing ? [queue.currently_playing] : []),
    ...queue.queue,
  ];

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="queue-drawer" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <h3 style={{ fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 700 }}>
            {tab === "queue" ? "Cola de reproducción" : "Reproducidas recientemente"}
          </h3>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                if (tab === "queue") onRefresh();
                else void api.getListeningHistory().then(setHistory).catch(() => {});
              }}
              title="Actualizar"
            >
              <RefreshCw size={15} />
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Cerrar">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="pill-tabs" style={{ marginBottom: 4 }}>
          <button
            type="button"
            className={`pill-tab ${tab === "queue" ? "active" : ""}`}
            onClick={() => setTab("queue")}
          >
            <ListMusic size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
            Cola ({queue.queue.length})
          </button>
          <button
            type="button"
            className={`pill-tab ${tab === "history" ? "active" : ""}`}
            onClick={() => setTab("history")}
          >
            <Clock size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
            Recientes
          </button>
        </div>

        {tab === "queue" ? (
          <>
            {queue.can_undo && onUndoQueue && (
              <div className="mystify-undo-banner">
                <span>Cambio en cola disponible para deshacer</span>
                <button
                  type="button"
                  className="glass-btn primary"
                  style={{ padding: "4px 10px", fontSize: 12 }}
                  onClick={onUndoQueue}
                  title="Deshacer último cambio (Ctrl+Z)"
                >
                  <RotateCcw size={12} />
                  <span>Deshacer (Ctrl+Z)</span>
                </button>
              </div>
            )}

            {(onToggleKeepQueue || onChangeShuffleMode) && (
              <div className="mystify-queue-prefs">
                {onChangeShuffleMode && (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: "var(--ink-secondary)" }}>
                      <Shuffle size={12} />
                      Aleatorio
                    </span>
                    <div className="mystify-filter-chips">
                      {(
                        [
                          ["random", "Azar"],
                          ["balanced", "Equilibrado"],
                          ["fresh", "Fresco"],
                          ["smart", "Smart"],
                        ] as const
                      ).map(([m, lbl]) => (
                        <button
                          key={m}
                          type="button"
                          className={`mystify-chip ${shuffleMode === m ? "active" : ""}`}
                          onClick={() => onChangeShuffleMode(m)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {onToggleKeepQueue && (
                  <label className="pitch-toggle-row" style={{ marginTop: 6 }}>
                    <input
                      type="checkbox"
                      checked={keepQueueOnSwitch}
                      onChange={(e) => onToggleKeepQueue(e.target.checked)}
                    />
                    <span>Mantener cola manual al cambiar de canción o playlist</span>
                  </label>
                )}
              </div>
            )}

            {!spotifyConnected && !editableQueue && (
              <div className="glass-panel" style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                Conecta Spotify o reproduce YouTube Music para gestionar la cola.
              </div>
            )}

            {editableQueue && (radioSeed || allQueueTracks.length > 0) && (
              <div className="glass-panel ytm-queue-banner">
                {radioSeed && (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span className="radio-live-badge">
                        <Radio size={10} />
                        Radio activa
                      </span>
                      <span style={{ fontSize: 12, color: "var(--ink-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        Basada en {radioSeed.title}
                      </span>
                    </div>
                    {onRefreshRadio && (
                      <button
                        type="button"
                        className="glass-btn"
                        style={{ padding: "4px 9px", fontSize: 11.5 }}
                        onClick={() => onRefreshRadio(radioSeed)}
                        title="Generar nuevas recomendaciones"
                      >
                        <RefreshCw size={11} />
                        Renovar
                      </button>
                    )}
                  </div>
                )}
                <div style={{ display: "flex", gap: 6 }}>
                  {onSaveQueueAsPlaylist && allQueueTracks.length > 0 && (
                    <button
                      type="button"
                      className="glass-btn primary"
                      style={{ flex: 1, justifyContent: "center", fontSize: 12 }}
                      onClick={() => onSaveQueueAsPlaylist(allQueueTracks)}
                    >
                      <FolderPlus size={13} />
                      Guardar cola ({allQueueTracks.length})
                    </button>
                  )}
                  {onClearQueue && queue.queue.length > 0 && (
                    <button
                      type="button"
                      className="glass-btn"
                      style={{ fontSize: 12 }}
                      onClick={onClearQueue}
                      title="Vaciar cola siguiente"
                    >
                      <Trash2 size={13} />
                      Limpiar
                    </button>
                  )}
                </div>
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
                    <div className="track-name" style={{ color: "var(--accent)" }} title={queue.currently_playing.title}>
                      {queue.currently_playing.title}
                    </div>
                    <div className="track-sub" title={queue.currently_playing.artist}>
                      {queue.currently_playing.artist}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div>
              <div className="nav-section-label" style={{ paddingLeft: 0 }}>
                A continuación ({queue.queue.length}){editableQueue && queue.queue.length > 1 ? " · Arrastra para reordenar" : ""}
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
                      draggable={Boolean(editableQueue && onReorderQueue)}
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => {
                        if (editableQueue && onReorderQueue) e.preventDefault();
                      }}
                      onDrop={() => {
                        if (editableQueue && onReorderQueue && dragIndex !== null && dragIndex !== idx) {
                          onReorderQueue(dragIndex, idx);
                        }
                        setDragIndex(null);
                      }}
                      onDragEnd={() => setDragIndex(null)}
                      onContextMenu={(e) => {
                        if (onTrackContextMenu) {
                          e.preventDefault();
                          onTrackContextMenu(tr, e);
                        }
                      }}
                      className={`track-row ${dragIndex === idx ? "queue-row-dragging" : ""}`}
                      style={{
                        gridTemplateColumns: editableQueue ? "38px 1fr auto auto" : "38px 1fr auto auto",
                        cursor: editableQueue ? "grab" : "default",
                      }}
                    >
                      <div className="track-art" style={{ width: 38, height: 38 }}>
                        {tr.cover_url ? (
                          <img src={tr.cover_url} alt="" />
                        ) : (
                          <Music2 size={15} color="var(--ink-muted)" />
                        )}
                      </div>
                      <div className="track-main">
                        <div className="track-name" style={{ fontSize: 13 }} title={tr.title}>
                          {tr.title}
                        </div>
                        <div className="track-sub" title={tr.artist}>{tr.artist}</div>
                      </div>
                      <div className="track-dur">{formatMs(tr.duration_ms)}</div>
                      <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                        {editableQueue && onReorderQueue && idx > 0 && (
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            onClick={() => onReorderQueue(idx, idx - 1)}
                            title="Subir"
                          >
                            <ArrowUp size={12} />
                          </button>
                        )}
                        {editableQueue && onReorderQueue && idx < queue.queue.length - 1 && (
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            onClick={() => onReorderQueue(idx, idx + 1)}
                            title="Bajar"
                          >
                            <ArrowDown size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 28, height: 28 }}
                          onClick={() => onPlayTrack(tr, idx)}
                          title="Reproducir ahora"
                        >
                          <Play size={13} fill="currentColor" />
                        </button>
                        {editableQueue && onRemoveQueueIndex && (
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 28, height: 28 }}
                            onClick={() => onRemoveQueueIndex(idx)}
                            title="Quitar de la cola"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="track-list">
            {history.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--ink-secondary)", padding: 10 }}>
                Aún no hay pistas en el historial.
              </div>
            ) : (
              history.slice(0, 40).map((entry, idx) => (
                <div
                  key={`${entry.track.id}-${entry.played_at_epoch}-${idx}`}
                  className="track-row"
                  style={{ gridTemplateColumns: "38px 1fr auto auto" }}
                  onContextMenu={(e) => {
                    if (onTrackContextMenu) {
                      e.preventDefault();
                      onTrackContextMenu(entry.track, e);
                    }
                  }}
                >
                  <div className="track-art" style={{ width: 38, height: 38 }}>
                    {entry.track.cover_url ? (
                      <img src={entry.track.cover_url} alt="" />
                    ) : (
                      <Music2 size={15} color="var(--ink-muted)" />
                    )}
                  </div>
                  <div className="track-main">
                    <div className="track-name" style={{ fontSize: 13 }} title={entry.track.title}>
                      {entry.track.title}
                    </div>
                    <div className="track-sub" title={entry.track.artist}>{entry.track.artist}</div>
                  </div>
                  <div className="track-dur">{formatMs(entry.track.duration_ms)}</div>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onPlayTrack(entry.track)}
                    title="Volver a reproducir"
                  >
                    <Play size={13} fill="currentColor" />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
