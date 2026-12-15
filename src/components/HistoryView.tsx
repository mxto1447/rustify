import React, { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  BarChart3,
  Check,
  Clock,
  Copy,
  Disc3,
  Flame,
  Music2,
  Play,
  Radio,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api, formatMs, isTauriRuntime } from "../api";
import { usePlaybackProgress } from "../playbackProgressStore";
import type { AlbumSummary, HistoryEntry, NowPlayingState, TrackInfo } from "../types";

interface Props {
  spotifyConnected: boolean;
  activeTrackId: string | null;
  nowPlaying?: NowPlayingState;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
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

function dayKey(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const HistoryView: React.FC<Props> = ({
  spotifyConnected,
  activeTrackId,
  nowPlaying,
  onPlayTrack,
  onTrackContextMenu,
  onOpenAlbum,
}) => {
  const liveProgressMs = usePlaybackProgress();
  const [tab, setTab] = useState<"history" | "stats" | "releases">("stats");
  const [sourceFilter, setSourceFilter] = useState<"all" | "spotify_api" | "youtube" | "local">(
    "all"
  );
  const [rangeFilter, setRangeFilter] = useState<"today" | "7d" | "30d" | "all">("all");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [releases, setReleases] = useState<AlbumSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [copiedWrapped, setCopiedWrapped] = useState(false);

  const loadHistory = useCallback((silent = false) => {
    if (!silent) setLoading(true);
    api
      .getListeningHistory()
      .then(setHistory)
      .catch(() => {})
      .finally(() => {
        if (!silent) setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (tab === "history" || tab === "stats") {
      loadHistory(history.length > 0);
    } else if (spotifyConnected) {
      setLoading(true);
      api
        .spotifyGetNewReleases()
        .then(setReleases)
        .catch(() => {})
        .finally(() => setLoading(false));
    }
  }, [tab, spotifyConnected, loadHistory]);

  // Live real-time refresh whenever the active track changes or Rust logs a new play
  useEffect(() => {
    if (tab !== "history" && tab !== "stats") return;
    loadHistory(true);
    const t = window.setTimeout(() => loadHistory(true), 700);
    const interval = window.setInterval(() => loadHistory(true), 5000);
    let unlistenHist: (() => void) | null = null;
    let unlistenPlay: (() => void) | null = null;
    if (isTauriRuntime()) {
      void listen("history-updated", () => loadHistory(true)).then((fn) => {
        unlistenHist = fn;
      });
      void listen("playback-updated", () => loadHistory(true)).then((fn) => {
        unlistenPlay = fn;
      });
    }
    return () => {
      window.clearTimeout(t);
      window.clearInterval(interval);
      unlistenHist?.();
      unlistenPlay?.();
    };
  }, [tab, activeTrackId, nowPlaying?.track?.title, nowPlaying?.is_playing, loadHistory]);

  const rangedHistory = useMemo(() => {
    if (rangeFilter === "all") return history;
    const nowSec = Math.floor(Date.now() / 1000);
    const startOfToday = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
    const cutoff =
      rangeFilter === "today"
        ? startOfToday
        : rangeFilter === "7d"
          ? nowSec - 7 * 86400
          : nowSec - 30 * 86400;
    return history.filter((h) => h.played_at_epoch >= cutoff);
  }, [history, rangeFilter]);

  const stats = useMemo(() => {
    const liveTrack = nowPlaying?.track ?? null;
    const liveAlreadyLogged =
      liveTrack &&
      history[0] &&
      history[0].track.title.toLowerCase() === liveTrack.title.toLowerCase() &&
      history[0].track.artist.toLowerCase() === liveTrack.artist.toLowerCase();
    const effectiveList: HistoryEntry[] =
      liveTrack && nowPlaying?.is_playing && !liveAlreadyLogged
        ? [{ track: liveTrack, played_at_epoch: Math.floor(Date.now() / 1000) }, ...rangedHistory]
        : rangedHistory;

    const totalPlays = effectiveList.length;
    const baseMs = effectiveList.reduce((acc, h, idx) => {
      if (idx === 0 && liveTrack && h.track.title.toLowerCase() === liveTrack.title.toLowerCase() && nowPlaying?.is_playing) {
        return acc + Math.max(liveProgressMs, 1000);
      }
      return acc + (h.track.duration_ms || 180_000);
    }, 0);
    const totalSecs = Math.floor(baseMs / 1000);
    const totalMins = Math.floor(totalSecs / 60);
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    const secs = totalSecs % 60;
    const liveTimeLabel =
      hours > 0
        ? `${hours}h ${mins}m`
        : mins > 0
          ? `${mins}m ${String(secs).padStart(2, "0")}s`
          : `${secs}s`;

    const bySource = { spotify_api: 0, youtube: 0, local: 0 };
    const artistMap = new Map<string, number>();
    const trackMap = new Map<string, { track: TrackInfo; count: number }>();
    const albumMap = new Map<string, { name: string; artist: string; cover: string | null; count: number }>();
    const hourly = new Array<number>(24).fill(0);
    const activeDays = new Set<string>();

    for (const h of effectiveList) {
      if (h.track.source === "spotify_api") bySource.spotify_api += 1;
      else if (h.track.source === "youtube" || h.track.source === "deezer") bySource.youtube += 1;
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

      if (h.track.album) {
        const aKey = `${h.track.album}::${artist}`;
        const curAl = albumMap.get(aKey);
        if (curAl) curAl.count += 1;
        else albumMap.set(aKey, { name: h.track.album, artist, cover: h.track.cover_url, count: 1 });
      }

      const d = new Date(h.played_at_epoch * 1000);
      hourly[d.getHours()] += 1;
      activeDays.add(dayKey(h.played_at_epoch));
    }

    // Streak across full history
    const allDays = new Set(history.map((h) => dayKey(h.played_at_epoch)));
    if (liveTrack && nowPlaying?.is_playing) {
      allDays.add(dayKey(Math.floor(Date.now() / 1000)));
    }
    let streakDays = 0;
    const cursor = new Date();
    for (let i = 0; i < 365; i++) {
      const k = dayKey(Math.floor(cursor.getTime() / 1000));
      if (allDays.has(k)) {
        streakDays += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else if (i === 0) {
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }

    // Last 7 days counts
    const last7: { label: string; count: number }[] = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const label = d.toLocaleDateString("es", { weekday: "short" });
      let count = history.filter((h) => dayKey(h.played_at_epoch) === key).length;
      if (offset === 0 && liveTrack && nowPlaying?.is_playing && !liveAlreadyLogged) {
        count += 1;
      }
      last7.push({ label, count });
    }

    const topArtists = [...artistMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const topTracks = [...trackMap.values()].sort((a, b) => b.count - a.count).slice(0, 10);
    const topAlbums = [...albumMap.values()].sort((a, b) => b.count - a.count).slice(0, 5);
    const maxHour = Math.max(1, ...hourly);
    const maxWeek = Math.max(1, ...last7.map((d) => d.count));
    const peakHour = hourly.indexOf(Math.max(...hourly));
    const pct = (n: number) => (totalPlays > 0 ? Math.round((n / totalPlays) * 100) : 0);

    return {
      totalPlays,
      timeLabel: liveTimeLabel,
      streakDays,
      uniqueArtists: artistMap.size,
      uniqueTracks: trackMap.size,
      spotifyPct: pct(bySource.spotify_api),
      ytmPct: pct(bySource.youtube),
      localPct: pct(bySource.local),
      topArtists,
      topTracks,
      topAlbums,
      hourly,
      maxHour,
      peakHour,
      last7,
      maxWeek,
    };
  }, [rangedHistory, history, nowPlaying?.track, nowPlaying?.is_playing, liveProgressMs]);

  const handleCopyWrapped = async () => {
    const topArt = stats.topArtists[0]?.[0] ?? "—";
    const topSong = stats.topTracks[0] ? `${stats.topTracks[0].track.title} — ${stats.topTracks[0].track.artist}` : "—";
    const summary = [
      `🎧 Rustify Wrapped (${rangeFilter === "all" ? "Total" : rangeFilter})`,
      `• Reproducciones: ${stats.totalPlays} (${stats.timeLabel})`,
      `• Racha activa: ${stats.streakDays} día(s)`,
      `• Artista #1: ${topArt}`,
      `• Canción #1: ${topSong}`,
      `• Hora pico: ${String(stats.peakHour).padStart(2, "0")}:00`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedWrapped(true);
      window.setTimeout(() => setCopiedWrapped(false), 2000);
    } catch {
      // ignore
    }
  };

  const filtered =
    sourceFilter === "all"
      ? history
      : history.filter((h) => h.track.source === sourceFilter);

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Actividad & Analítica Sonora</div>
          <h2 className="view-title">
            {tab === "history"
              ? "Historial de escucha"
              : tab === "stats"
                ? "Estadísticas y Wrapped"
                : "Nuevos lanzamientos"}
          </h2>
          <p className="view-subtitle">
            {tab === "history"
              ? "Registro unificado de hasta 2,500 pistas entre Spotify, YouTube Music y biblioteca local."
              : tab === "stats"
                ? "Resumen detallado de tus hábitos musicales, horas pico, racha diaria y rankings."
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
        {tab === "stats" && history.length > 0 && (
          <button type="button" className="glass-btn primary" onClick={() => void handleCopyWrapped()}>
            {copiedWrapped ? <Check size={14} /> : <Copy size={14} />}
            {copiedWrapped ? "Resumen copiado" : "Copiar Wrapped"}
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
          Estadísticas Wrapped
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
                return (
                  <div
                    key={`${tr.id}-${entry.played_at_epoch}-${idx}`}
                    className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                    onDoubleClick={() => onPlayTrack(tr)}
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
                      <div className="track-sub">
                        {tr.artist} · {formatAgo(entry.played_at_epoch)}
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
          {nowPlaying?.track && (
            <div className="wrapped-live-card">
              <div className="track-art">
                {nowPlaying.track.cover_url ? (
                  <img src={nowPlaying.track.cover_url} alt={nowPlaying.track.title} />
                ) : (
                  <Radio size={18} color="var(--accent)" />
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--accent)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  <span className="wrapped-live-dot" />
                  {nowPlaying.is_playing ? "Escuchando en vivo · Actualización en tiempo real" : "En pausa"}
                </div>
                <div className="track-title">{nowPlaying.track.title}</div>
                <div className="track-sub">
                  {nowPlaying.track.artist} · {nowPlaying.device_name || nowPlaying.source}
                </div>
              </div>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--ink-primary)", flexShrink: 0 }}>
                {formatMs(liveProgressMs)}
                {nowPlaying.duration_ms > 0 ? ` / ${formatMs(nowPlaying.duration_ms)}` : " · LIVE"}
              </div>
            </div>
          )}

          <div className="pill-tabs" style={{ marginBottom: 0 }}>
            {(
              [
                ["today", "Hoy"],
                ["7d", "7 días"],
                ["30d", "30 días"],
                ["all", "Todo el historial"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`pill-tab ${rangeFilter === id ? "active" : ""}`}
                onClick={() => setRangeFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="stats-kpi-grid-4">
            <div className="glass-panel stats-kpi-card">
              <div className="stats-kpi-label">Reproducciones</div>
              <div className="stats-kpi-value">{stats.totalPlays}</div>
              <div className="stats-kpi-sub">{stats.uniqueTracks} temas únicos</div>
            </div>
            <div className="glass-panel stats-kpi-card">
              <div className="stats-kpi-label">Tiempo escuchado</div>
              <div className="stats-kpi-value">{stats.timeLabel}</div>
              <div className="stats-kpi-sub">{stats.uniqueArtists} artistas distintos</div>
            </div>
            <div className="glass-panel stats-kpi-card">
              <div className="stats-kpi-label">Racha activa</div>
              <div className="stats-kpi-value" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Flame size={22} color="var(--accent)" />
                {stats.streakDays}d
              </div>
              <div className="stats-kpi-sub">días escuchando música</div>
            </div>
            <div className="glass-panel stats-kpi-card">
              <div className="stats-kpi-label">Fuentes</div>
              <div className="stats-source-pills">
                <span>Spotify {stats.spotifyPct}%</span>
                <span>YTM {stats.ytmPct}%</span>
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
            <div className="glass-panel stats-chart-panel">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3 style={{ fontSize: 15, fontWeight: 700 }}>Actividad por hora (0–23h)</h3>
                <span style={{ fontSize: 11.5, color: "var(--accent)", fontFamily: "var(--font-mono)" }}>
                  Pico: {String(stats.peakHour).padStart(2, "0")}:00
                </span>
              </div>
              <div className="hourly-bars">
                {stats.hourly.map((count, hr) => (
                  <div key={hr} className="hourly-bar-col" title={`${hr}:00 — ${count} rep.`}>
                    <div
                      className="hourly-bar-fill"
                      style={{ height: `${Math.max(4, Math.round((count / stats.maxHour) * 100))}%` }}
                    />
                    <span className="hourly-bar-label">{hr % 4 === 0 ? hr : ""}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="glass-panel stats-chart-panel">
              <h3 style={{ fontSize: 15, fontWeight: 700 }}>Últimos 7 días</h3>
              <div className="weekly-bars">
                {stats.last7.map((d, idx) => (
                  <div key={`${d.label}-${idx}`} className="hourly-bar-col" title={`${d.label}: ${d.count} rep.`}>
                    <div
                      className="hourly-bar-fill"
                      style={{ height: `${Math.max(6, Math.round((d.count / stats.maxWeek) * 100))}%` }}
                    />
                    <span className="hourly-bar-label">{d.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="stats-columns">
            <div className="glass-panel">
              <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>Top 10 Artistas</h3>
              {stats.topArtists.length === 0 ? (
                <div style={{ color: "var(--ink-secondary)", fontSize: 13 }}>Sin datos todavía.</div>
              ) : (
                <div className="stats-rank-list">
                  {stats.topArtists.map(([name, count], idx) => {
                    const max = stats.topArtists[0]?.[1] || 1;
                    return (
                      <div key={name} className="stats-rank-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span className="stats-rank-num">{idx + 1}</span>
                          <span className="stats-rank-name">{name}</span>
                          <span className="stats-rank-count">{count} rep.</span>
                        </div>
                        <div className="rank-bar-track">
                          <div className="rank-bar-fill" style={{ width: `${Math.round((count / max) * 100)}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="glass-panel">
              <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>Top 10 Canciones</h3>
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
                      onContextMenu={(e) => {
                        if (onTrackContextMenu) {
                          e.preventDefault();
                          onTrackContextMenu(tr, e);
                        }
                      }}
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

          {stats.topAlbums.length > 0 && (
            <div className="glass-panel">
              <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>Top 5 Álbumes</h3>
              <div className="stats-rank-list">
                {stats.topAlbums.map((al, idx) => (
                  <div key={`${al.name}-${idx}`} className="stats-rank-row">
                    <span className="stats-rank-num">{idx + 1}</span>
                    <span className="stats-rank-name">
                      {al.name} <small style={{ color: "var(--ink-secondary)" }}>· {al.artist}</small>
                    </span>
                    <span className="stats-rank-count">{al.count} rep.</span>
                  </div>
                ))}
              </div>
            </div>
          )}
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
