import React, { useEffect, useState } from "react";
import { Clock, Disc3, Music2, Play, Sparkles, Trash2 } from "lucide-react";
import { api, formatMs } from "../api";
import type { AlbumSummary, HistoryEntry, TrackInfo } from "../types";

interface Props {
  spotifyConnected: boolean;
  activeTrackId: string | null;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
}

function formatAgo(epochSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - epochSec);
  if (diff < 60) return "Hace un momento";
  if (diff < 3600) return `Hace ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `Hace ${Math.floor(diff / 3600)} h`;
  return new Date(epochSec * 1000).toLocaleDateString();
}

export const HistoryView: React.FC<Props> = ({
  spotifyConnected,
  activeTrackId,
  onPlayTrack,
  onOpenAlbum,
  onOpenArtist,
}) => {
  const [tab, setTab] = useState<"history" | "releases">("history");
  const [sourceFilter, setSourceFilter] = useState<"all" | "spotify_api" | "youtube" | "local">(
    "all"
  );
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [releases, setReleases] = useState<AlbumSummary[]>([]);
  const [loading, setLoading] = useState(false);

  const loadHistory = () => {
    setLoading(true);
    api
      .getListeningHistory()
      .then(setHistory)
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (tab === "history") {
      loadHistory();
    } else if (spotifyConnected) {
      setLoading(true);
      api
        .spotifyGetNewReleases()
        .then(setReleases)
        .catch(() => {})
        .finally(() => setLoading(false));
    }
  }, [tab, spotifyConnected]);

  const filtered =
    sourceFilter === "all"
      ? history
      : history.filter((h) => h.track.source === sourceFilter);

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Actividad y Descubrimiento</div>
          <h2 className="view-title">
            {tab === "history" ? "Historial de escucha" : "Nuevos lanzamientos"}
          </h2>
          <p className="view-subtitle">
            {tab === "history"
              ? "Registro unificado de Spotify, YouTube Music y archivos locales guardado en disco."
              : "Lanzamientos recientes en Spotify listos para reproducir."}
          </p>
        </div>
        {tab === "history" && history.length > 0 && (
          <button
            type="button"
            className="glass-btn"
            onClick={() => {
              void api.clearListeningHistory().then(() => setHistory([]));
            }}
          >
            <Trash2 size={14} />
            Limpiar historial
          </button>
        )}
      </div>

      <div className="pill-tabs">
        <button
          type="button"
          className={`pill-tab ${tab === "history" ? "active" : ""}`}
          onClick={() => setTab("history")}
        >
          <Clock size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Historial ({history.length})
        </button>
        {spotifyConnected && (
          <button
            type="button"
            className={`pill-tab ${tab === "releases" ? "active" : ""}`}
            onClick={() => setTab("releases")}
          >
            <Sparkles size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
            Nuevos Lanzamientos
          </button>
        )}
      </div>

      {tab === "history" && (
        <>
          <div className="pill-tabs" style={{ marginBottom: 14 }}>
            {(
              [
                ["all", "Todos"],
                ["spotify_api", "Spotify"],
                ["youtube", "YouTube Music"],
                ["local", "Local"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`pill-tab ${sourceFilter === id ? "active" : ""}`}
                onClick={() => setSourceFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {loading ? (
            <div style={{ color: "var(--ink-secondary)", padding: 12 }}>Cargando historial...</div>
          ) : filtered.length === 0 ? (
            <div className="glass-panel" style={{ padding: 32, textAlign: "center" }}>
              <Clock size={30} color="var(--ink-muted)" style={{ marginBottom: 8 }} />
              <div style={{ color: "var(--ink-secondary)", fontSize: 13.5 }}>
                Aún no hay pistas registradas en este filtro.
              </div>
            </div>
          ) : (
            <div className="track-list">
              {filtered.map((entry, idx) => {
                const tr = entry.track;
                const src = tr.source === "youtube" ? "youtube" : "spotify_api";
                return (
                  <div
                    key={`${tr.id}-${entry.played_at_epoch}-${idx}`}
                    className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                    onDoubleClick={() => onPlayTrack(tr)}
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
                      <div className="track-sub">
                        {tr.artist_id && (tr.source === "spotify_api" || tr.source === "youtube") ? (
                          <button
                            type="button"
                            className="inline-entity-link"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenArtist(tr.artist_id!, src);
                            }}
                          >
                            {tr.artist}
                          </button>
                        ) : (
                          tr.artist
                        )}
                        {" · "}
                        {formatAgo(entry.played_at_epoch)}
                      </div>
                    </div>
                    <div className="track-dur">
                      {tr.duration_ms > 0 ? formatMs(tr.duration_ms) : tr.source}
                    </div>
                    <div className="track-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title="Reproducir"
                        onClick={() => onPlayTrack(tr)}
                      >
                        <Play size={14} fill="currentColor" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === "releases" && (
        <div className="playlist-grid">
          {releases.map((al) => (
            <button
              key={al.id}
              type="button"
              className="playlist-card"
              onClick={() => onOpenAlbum(al.id, "spotify_api")}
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
      )}
    </div>
  );
};
