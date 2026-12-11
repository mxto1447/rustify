import React, { useEffect, useMemo, useState } from "react";
import { BarChart3, Clock, Disc3, Music2, Play, Sparkles, Trash2 } from "lucide-react";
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
  const [tab, setTab] = useState<"history" | "stats" | "releases">("history");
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
    if (tab === "history" || tab === "stats") {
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

  const stats = useMemo(() => {
    const totalPlays = history.length;
    const totalMs = history.reduce((acc, h) => acc + (h.track.duration_ms || 180_000), 0);
    const totalMins = Math.round(totalMs / 60_000);
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;

    const bySource = { spotify_api: 0, youtube: 0, local: 0 };
    const artistMap = new Map<string, number>();
    const trackMap = new Map<string, { track: TrackInfo; count: number }>();

    for (const h of history) {
      if (h.track.source === "spotify_api") bySource.spotify_api += 1;
      else if (h.track.source === "youtube") bySource.youtube += 1;
      else bySource.local += 1;

      const artist = h.track.artist || "Desconocido";
      artistMap.set(artist, (artistMap.get(artist) ?? 0) + 1);

      const tKey = `${h.track.source}:${h.track.id}`;
      const existing = trackMap.get(tKey);
      if (existing) {
        existing.count += 1;
      } else {
        trackMap.set(tKey, { track: h.track, count: 1 });
      }
    }

    const topArtists = [...artistMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    const topTracks = [...trackMap.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const pct = (n: number) => (totalPlays > 0 ? Math.round((n / totalPlays) * 100) : 0);

    return {
      totalPlays,
      timeLabel: hours > 0 ? `${hours}h ${mins}m` : `${mins} min`,
      spotifyPct: pct(bySource.spotify_api),
      ytmPct: pct(bySource.youtube),
      localPct: pct(bySource.local),
      topArtists,
      topTracks,
    };
  }, [history]);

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
            {tab === "history"
              ? "Historial de escucha"
              : tab === "stats"
                ? "Estadísticas de escucha"
                : "Nuevos lanzamientos"}
          </h2>
          <p className="view-subtitle">
            {tab === "history"
              ? "Registro unificado de Spotify, YouTube Music y archivos locales guardado en disco."
              : tab === "stats"
                ? "Resumen Sonora de tu actividad, tiempo escuchado y favoritos entre todas las fuentes."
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
        <button
          type="button"
          className={`pill-tab ${tab === "stats" ? "active" : ""}`}
          onClick={() => setTab("stats")}
        >
          <BarChart3 size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Estadísticas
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

      {tab === "stats" && (
        <div className="stats-dashboard">
          <div className="stats-kpi-grid">
            <div className="glass-panel stats-kpi-card">
              <div className="stats-kpi-label">Reproducciones</div>
              <div className="stats-kpi-value">{stats.totalPlays}</div>
              <div className="stats-kpi-sub">últimas 500 pistas</div>
            </div>
            <div className="glass-panel stats-kpi-card">
              <div className="stats-kpi-label">Tiempo estimado</div>
              <div className="stats-kpi-value">{stats.timeLabel}</div>
              <div className="stats-kpi-sub">entre todas las fuentes</div>
            </div>
            <div className="glass-panel stats-kpi-card">
              <div className="stats-kpi-label">Distribución</div>
              <div className="stats-source-pills">
                <span>Spotify {stats.spotifyPct}%</span>
                <span>YT Music {stats.ytmPct}%</span>
                <span>Local {stats.localPct}%</span>
              </div>
              <div className="stats-source-bar">
                <div style={{ width: `${stats.spotifyPct}%`, background: "#1db954" }} />
                <div style={{ width: `${stats.ytmPct}%`, background: "#ff4e45" }} />
                <div style={{ width: `${stats.localPct}%`, background: "#60a5fa" }} />
              </div>
            </div>
          </div>

          <div className="stats-columns">
            <div className="glass-panel">
              <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>Top 5 Artistas</h3>
              {stats.topArtists.length === 0 ? (
                <div style={{ color: "var(--ink-secondary)", fontSize: 13 }}>Sin datos todavía.</div>
              ) : (
                <div className="stats-rank-list">
                  {stats.topArtists.map(([name, count], idx) => (
                    <div key={name} className="stats-rank-row">
                      <span className="stats-rank-num">{idx + 1}</span>
                      <span className="stats-rank-name">{name}</span>
                      <span className="stats-rank-count">{count} rep.</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="glass-panel">
              <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>Top 5 Canciones</h3>
              {stats.topTracks.length === 0 ? (
                <div style={{ color: "var(--ink-secondary)", fontSize: 13 }}>Sin datos todavía.</div>
              ) : (
                <div className="stats-rank-list">
                  {stats.topTracks.map(({ track: tr, count }, idx) => (
                    <button
                      key={`${tr.source}-${tr.id}`}
                      type="button"
                      className="stats-rank-row clickable"
                      onClick={() => onPlayTrack(tr)}
                    >
                      <span className="stats-rank-num">{idx + 1}</span>
                      <span className="stats-rank-name">
                        {tr.title} <small style={{ color: "var(--ink-secondary)" }}>· {tr.artist}</small>
                      </span>
                      <span className="stats-rank-count">{count}×</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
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
