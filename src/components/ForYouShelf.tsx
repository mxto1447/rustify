import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListPlus, Music2, Play, RefreshCw, Sparkles, Wand2 } from "lucide-react";
import { api, formatMs } from "../api";
import {
  buildTasteProfile,
  mergeRecommendations,
  profileSignature,
  readRecommendationCache,
  writeRecommendationCache,
  type TasteArtist,
  type TasteProfile,
} from "../recommendations";
import type { HistoryEntry, TrackInfo } from "../types";

interface Props {
  spotifyConnected: boolean;
  activeTrackId: string | null;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onStartRadio: (track: TrackInfo) => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
}

async function candidatesForSeed(seed: TrackInfo, spotifyConnected: boolean): Promise<TrackInfo[]> {
  const asList = (v: unknown): TrackInfo[] => (Array.isArray(v) ? (v as TrackInfo[]) : []);
  if (seed.source === "youtube") {
    return asList(await api.ytmGetRadio(seed.id, seed.artist, seed.title));
  }
  if (seed.source === "spotify_api" && spotifyConnected) {
    const sp = asList(await api.spotifyGetRadio(seed.id, seed.artist_id, seed.artist).catch(() => []));
    if (sp.length > 0) return sp;
  }
  const found = await api.ytmSearch(`${seed.artist} ${seed.title}`).catch(() => null);
  const first = found?.tracks?.[0];
  if (!first) return [];
  return asList(await api.ytmGetRadio(first.id, first.artist, first.title));
}

const ForYouShelfInner: React.FC<Props> = ({
  spotifyConnected,
  activeTrackId,
  onPlayTrack,
  onAddToQueue,
  onStartRadio,
  onTrackContextMenu,
}) => {
  const [profile, setProfile] = useState<TasteProfile | null>(null);
  const [tracks, setTracks] = useState<TrackInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const requestRef = useRef(0);

  const generate = useCallback(
    async (p: TasteProfile, force: boolean) => {
      if (p.seeds.length === 0) {
        setTracks([]);
        return;
      }
      const signature = profileSignature(p);
      if (!force) {
        const cached = readRecommendationCache(signature);
        if (cached && cached.length > 0) {
          setTracks(cached);
          return;
        }
      }
      const reqId = ++requestRef.current;
      setLoading(true);
      try {
        const results = await Promise.allSettled(
          p.seeds.slice(0, 4).map((s) => candidatesForSeed(s, spotifyConnected))
        );
        const lists = results.map((r) => (r.status === "fulfilled" ? r.value : []));
        const merged = mergeRecommendations(lists, p, 24, 3);
        if (reqId !== requestRef.current) return;
        setTracks(merged);
        if (merged.length > 0) writeRecommendationCache(signature, merged);
      } finally {
        if (reqId === requestRef.current) setLoading(false);
      }
    },
    [spotifyConnected]
  );

  const load = useCallback(
    async (force: boolean) => {
      const history = await api.getListeningHistory().catch(() => [] as HistoryEntry[]);
      const p = buildTasteProfile(Array.isArray(history) ? history : []);
      setProfile(p);
      await generate(p, force);
    },
    [generate]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const topArtists: TasteArtist[] = useMemo(() => (profile ? profile.artists.slice(0, 6) : []), [profile]);

  if (!profile || profile.totalPlays === 0) {
    return (
      <section className="home-section for-you-section">
        <div className="for-you-empty">
          <Sparkles size={18} />
          <div>
            <strong>Recomendaciones personalizadas</strong>
            <span>Escucha algunas canciones y Rustify creará tu mezcla “Para ti” y mixes de tus artistas favoritos.</span>
          </div>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="home-section for-you-section">
        <div className="section-head">
          <div className="section-title-wrap">
            <Sparkles size={16} color="var(--accent)" />
            <h2 className="section-heading">Para ti</h2>
            <span className="section-hint">Según lo que has escuchado</span>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {tracks.length > 0 && (
              <button
                type="button"
                className="section-link"
                onClick={() =>
                  onPlayTrack(
                    tracks[0],
                    undefined,
                    tracks.slice(1).filter((t) => t.source === tracks[0].source)
                  )
                }
              >
                <Play size={12} fill="currentColor" />
                Reproducir mezcla
              </button>
            )}
            <button
              type="button"
              className="section-link"
              onClick={() => void load(true)}
              disabled={loading}
              title="Generar nuevas recomendaciones"
            >
              <RefreshCw size={12} className={loading ? "spin" : ""} />
              {loading ? "Generando…" : "Renovar"}
            </button>
          </div>
        </div>

        {loading && tracks.length === 0 ? (
          <div className="album-shelf">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="album-card skeleton-card">
                <div className="album-card-art skeleton" />
                <div className="skeleton skeleton-line" />
                <div className="skeleton skeleton-line short" />
              </div>
            ))}
          </div>
        ) : tracks.length === 0 ? (
          <div className="for-you-empty compact">
            <Music2 size={16} />
            <span>No pudimos generar recomendaciones ahora. Pulsa “Renovar” para intentarlo de nuevo.</span>
          </div>
        ) : (
          <div className="album-shelf">
            {tracks.slice(0, 12).map((tr, idx) => (
              <div
                key={`fy-${tr.source}-${tr.id}`}
                className={`album-card for-you-card ${activeTrackId === tr.id ? "playing" : ""}`}
                role="button"
                tabIndex={0}
                onClick={() =>
                  onPlayTrack(
                    tr,
                    undefined,
                    tracks.slice(idx + 1).filter((t) => t.source === tr.source)
                  )
                }
                onContextMenu={(e) => {
                  if (onTrackContextMenu) {
                    e.preventDefault();
                    onTrackContextMenu(tr, e);
                  }
                }}
              >
                <div className="album-card-art">
                  {tr.cover_url ? (
                    <img src={tr.cover_url} loading="lazy" decoding="async" alt={tr.title} />
                  ) : (
                    <Music2 size={28} color="var(--ink-muted)" />
                  )}
                  <span className="album-card-play">
                    <Play size={16} fill="currentColor" style={{ marginLeft: 1 }} />
                  </span>
                  <button
                    type="button"
                    className="for-you-queue-btn"
                    title="Añadir a la cola"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddToQueue(tr);
                    }}
                  >
                    <ListPlus size={14} />
                  </button>
                </div>
                <div className="track-name" title={tr.title}>{tr.title}</div>
                <div className="track-sub" title={tr.artist}>
                  {tr.artist}
                  {tr.duration_ms > 0 ? ` · ${formatMs(tr.duration_ms)}` : ""}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {topArtists.length > 0 && (
        <section className="home-section">
          <div className="section-head">
            <div className="section-title-wrap">
              <Wand2 size={16} color="var(--accent)" />
              <h2 className="section-heading">Tus mixes</h2>
              <span className="section-hint">Radio infinita de tus artistas más escuchados</span>
            </div>
          </div>
          <div className="mix-grid">
            {topArtists.map((a) => (
              <button
                key={a.name}
                type="button"
                className="mix-card"
                onClick={() => onStartRadio(a.seed)}
                title={`Iniciar mix de ${a.name}`}
              >
                <div className="mix-card-art">
                  {a.cover_url ? (
                    <img src={a.cover_url} loading="lazy" decoding="async" alt={a.name} />
                  ) : (
                    <Music2 size={22} />
                  )}
                  <span className="mix-card-play">
                    <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                  </span>
                </div>
                <div className="mix-card-meta">
                  <span className="mix-card-title">Mix de {a.name}</span>
                  <span className="mix-card-sub">
                    {a.plays} {a.plays === 1 ? "reproducción" : "reproducciones"}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
};

export const ForYouShelf = React.memo(ForYouShelfInner);
