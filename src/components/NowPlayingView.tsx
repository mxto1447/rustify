import React, { useEffect, useRef, useState } from "react";
import {
  Disc3,
  FolderPlus,
  Heart,
  Image,
  Library,
  ListMusic,
  Maximize2,
  MessageSquare,
  Mic2,
  Music2,
  Radio,
  Search,
  Settings,
  Sliders,
  Sparkles,
  ThumbsUp,
  Wallpaper,
} from "lucide-react";
import { api, formatMs } from "../api";
import { audioEngine } from "../audioEngine";
import { usePlaybackProgress } from "../playbackProgressStore";
import { findMystifyTheme } from "../themes";
import type { LyricsResponse, NowPlayingState, QueueState, TrackInfo, YtmComment } from "../types";

interface Props {
  nowPlaying: NowPlayingState;
  lyrics: LyricsResponse | null;
  lyricsLoading: boolean;
  romanizationEnabled: boolean;
  queue: QueueState;
  visualizerStyle: "bars" | "wave" | "halo" | "off";
  zenMode: boolean;
  themePreset?: string;
  showYtmComments?: boolean;
  spotifyConnected: boolean;
  soloistPaired: boolean;
  builtinReady: boolean;
  onToggleZen: () => void;
  onOpenFullscreen: () => void;
  onSeek: (ms: number) => void;
  onToggleLike: () => void;
  onPlayTrack: (track: TrackInfo) => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onStartRadio: (track: TrackInfo) => void;
  onAddToYtmPlaylist?: (track: TrackInfo) => void;
  onOpenCoverLightbox: (url: string, title: string, subtitle: string) => void;
  onOpenSearch: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onOpenWallpaper: () => void;
  onOpenEqualizer: () => void;
}

const NowPlayingViewInner: React.FC<Props> = ({
  nowPlaying,
  lyrics,
  lyricsLoading,
  romanizationEnabled,
  queue,
  visualizerStyle,
  zenMode,
  themePreset,
  showYtmComments = true,
  spotifyConnected,
  soloistPaired,
  builtinReady,
  onToggleZen,
  onOpenFullscreen,
  onSeek,
  onToggleLike,
  onPlayTrack,
  onOpenArtist,
  onOpenAlbum,
  onStartRadio,
  onAddToYtmPlaylist,
  onOpenCoverLightbox,
  onOpenSearch,
  onOpenLibrary,
  onOpenSettings,
  onOpenWallpaper,
  onOpenEqualizer,
}) => {
  const displayProgressMs = usePlaybackProgress();
  const [rightTab, setRightTab] = useState<"lyrics" | "queue" | "comments">("lyrics");
  const [comments, setComments] = useState<YtmComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsTrackId, setCommentsTrackId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);

  const npStyle = findMystifyTheme(themePreset || "adaptive").nowPlayingStyle || "default";
  const isYtmTrack = nowPlaying.track?.source === "youtube";

  useEffect(() => {
    if (!isYtmTrack && rightTab === "comments") {
      setRightTab("lyrics");
    }
  }, [isYtmTrack, rightTab]);

  useEffect(() => {
    const vid = nowPlaying.track?.id;
    if (rightTab !== "comments" || !isYtmTrack || !vid) return;
    if (commentsTrackId === vid) return;
    let cancelled = false;
    setCommentsLoading(true);
    api
      .ytmGetComments(vid)
      .then((list) => {
        if (!cancelled) {
          setComments(list);
          setCommentsTrackId(vid);
        }
      })
      .catch(() => {
        if (!cancelled) setComments([]);
      })
      .finally(() => {
        if (!cancelled) setCommentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rightTab, isYtmTrack, nowPlaying.track?.id, commentsTrackId]);

  useEffect(() => {
    if (visualizerStyle === "off") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastDrawTs = 0;
    const barCount = 42;
    let cssW = canvas.clientWidth || 1;
    let cssH = canvas.clientHeight || 1;

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cssW = Math.max(1, canvas.clientWidth);
      cssH = Math.max(1, canvas.clientHeight);
      const targetW = Math.max(1, Math.floor(cssW * dpr));
      const targetH = Math.max(1, Math.floor(cssH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    };
    syncSize();

    const drawFrame = (ts: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const { r, g, b } = nowPlaying.accent_color;
      const samples = audioEngine.sampleSpectrumInto(
        barCount,
        nowPlaying.is_playing,
        ts / 1000
      );

      if (visualizerStyle === "wave") {
        ctx.beginPath();
        const midY = cssH / 2;
        for (let i = 0; i < barCount; i++) {
          const v = samples[i];
          const x = (i / (barCount - 1)) * cssW;
          const amp = v * (cssH * 0.4);
          const y = midY + Math.sin(i * 0.65 + ts / 340) * amp;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.85)`;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        const gap = 4;
        const barW = Math.max(2.5, (cssW - gap * (barCount - 1)) / barCount);
        const maxH = cssH - 4;
        for (let i = 0; i < barCount; i++) {
          const s = samples[i];
          const h = Math.max(3, s * maxH);
          const x = i * (barW + gap);
          const y = visualizerStyle === "halo" ? (cssH - h) / 2 : cssH - h;
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${0.38 + s * 0.55})`;
          ctx.fillRect(x, y, barW, h);
        }
      }
    };

    const ro = new ResizeObserver(() => {
      syncSize();
      if (!nowPlaying.is_playing || document.hidden) {
        drawFrame(performance.now());
      }
    });
    ro.observe(canvas);

    const loop = (ts: number) => {
      if (!nowPlaying.is_playing || document.hidden || !document.hasFocus()) {
        rafId = 0;
        return;
      }
      if (ts - lastDrawTs >= 45) {
        lastDrawTs = ts;
        drawFrame(ts);
      }
      rafId = requestAnimationFrame(loop);
    };

    const startOrStop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (document.hidden) return;
      drawFrame(performance.now());
      if (nowPlaying.is_playing && document.hasFocus()) {
        rafId = requestAnimationFrame(loop);
      }
    };

    startOrStop();
    document.addEventListener("visibilitychange", startOrStop);
    window.addEventListener("focus", startOrStop);
    window.addEventListener("blur", startOrStop);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      document.removeEventListener("visibilitychange", startOrStop);
      window.removeEventListener("focus", startOrStop);
      window.removeEventListener("blur", startOrStop);
    };
  }, [visualizerStyle, nowPlaying.is_playing, nowPlaying.accent_color]);

  const activeIdx = (() => {
    if (!lyrics || !lyrics.synced || lyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (lyrics.lines[i].time_ms <= displayProgressMs + 280) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  })();

  useEffect(() => {
    if (rightTab !== "lyrics" || zenMode) return;
    if (activeLineRef.current) {
      activeLineRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [activeIdx, rightTab, zenMode]);

  const track = nowPlaying.track;
  const sourceBadge =
    nowPlaying.device_name ||
    (nowPlaying.source === "youtube"
      ? "YouTube Music · Rustify"
      : soloistPaired
        ? "Rustify Soloist · Lossless"
        : builtinReady
          ? "Rust Integrado · 320 kbps"
          : nowPlaying.source === "local"
            ? "Audio Local · WebAudio"
            : "Rustify");

  return (
    <div
      className={`np-editorial ${zenMode ? "zen" : ""} np-theme-${npStyle} ${
        nowPlaying.is_playing ? "is-playing" : ""
      }`}
    >
      {(npStyle === "fullbleed" || npStyle === "kawarp") && track?.cover_url && (
        <div
          className="np-fullbleed-backdrop"
          style={{ backgroundImage: `url(${track.cover_url})` }}
          aria-hidden="true"
        />
      )}
      {/* Subtle Top Action Strip */}
      <div className="np-toolbar">
        <div className="np-source-tag">
          <Radio size={12} />
          <span>{sourceBadge}</span>
        </div>

        <div className="np-toolbar-actions">
          {!zenMode && track && (
            <div className="np-seg-switch">
              <button
                type="button"
                className={rightTab === "lyrics" ? "active" : ""}
                onClick={() => setRightTab("lyrics")}
              >
                <Mic2 size={13} />
                Letras
              </button>
              <button
                type="button"
                className={rightTab === "queue" ? "active" : ""}
                onClick={() => setRightTab("queue")}
              >
                <ListMusic size={13} />
                Cola ({queue.queue.length})
              </button>
              {isYtmTrack && showYtmComments && (
                <button
                  type="button"
                  className={rightTab === "comments" ? "active" : ""}
                  onClick={() => setRightTab("comments")}
                >
                  <MessageSquare size={13} />
                  Comentarios
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            className={`np-pill-btn ${zenMode ? "active" : ""}`}
            onClick={onToggleZen}
            title="Modo Zen (Z)"
          >
            <Sparkles size={13} />
            <span>{zenMode ? "Salir de Zen" : "Zen"}</span>
          </button>

          <button
            type="button"
            className="np-pill-btn"
            onClick={onOpenWallpaper}
            title="Fondos de Wallpaper Engine (W)"
          >
            <Wallpaper size={13} />
            <span>Fondo</span>
          </button>

          <button
            type="button"
            className="np-pill-btn"
            onClick={onOpenEqualizer}
            title="Ecualizador"
          >
            <Sliders size={13} />
            <span>EQ</span>
          </button>

          <button
            type="button"
            className="np-pill-btn"
            onClick={onOpenFullscreen}
            title="Pantalla completa estilo Apple Music (F)"
          >
            <Maximize2 size={13} />
            <span>Fullscreen</span>
          </button>
        </div>
      </div>

      {/* Main Editorial Split */}
      <div className={`np-split ${zenMode || !track ? "single" : ""}`}>
        {/* Left: Crisp High-Res Artwork + Typography + Clean Visualizer */}
        <div className="np-showcase">
          <div className="np-artwork-wrap">
            {track?.cover_url && <div className="np-artwork-glow" aria-hidden="true" />}
            <button
              type="button"
              className={`np-artwork now-art-frame ${nowPlaying.is_playing ? "playing" : ""}`}
              onClick={onOpenFullscreen}
              title="Ver en pantalla completa (F)"
            >
              {track?.cover_url ? (
                <img src={track.cover_url} alt={track.title} />
              ) : (
                <div className="np-artwork-empty">
                  <Disc3 size={68} strokeWidth={1.2} />
                </div>
              )}
              <span className="np-artwork-expand">
                <Maximize2 size={13} />
                Pantalla completa
              </span>
            </button>
          </div>

          <div className="np-info">
            <div className="np-title-row">
              <h1 className="np-title" title={track?.title || undefined}>
                {track ? track.title : "Selecciona una canción para empezar"}
              </h1>
              {track?.cover_url && (
                <button
                  type="button"
                  className="np-like"
                  onClick={() =>
                    onOpenCoverLightbox(
                      track.cover_url!,
                      track.title,
                      `${track.artist}${track.album ? ` · ${track.album}` : ""}`
                    )
                  }
                  title="Ver carátula en tamaño completo"
                >
                  <Image size={18} />
                </button>
              )}
              {track && ((spotifyConnected && track.source === "spotify_api") || track.source === "youtube") && (
                <>
                  <button
                    type="button"
                    className="np-like"
                    onClick={() => onStartRadio(track)}
                    title="Iniciar Radio de esta canción"
                  >
                    <Radio size={18} />
                  </button>
                  {track.source === "youtube" && onAddToYtmPlaylist && (
                    <button
                      type="button"
                      className="np-like"
                      onClick={() => onAddToYtmPlaylist(track)}
                      title="Guardar en una playlist de YouTube Music"
                    >
                      <FolderPlus size={18} />
                    </button>
                  )}
                  {track.source === "spotify_api" && (
                    <button
                      type="button"
                      className={`np-like ${nowPlaying.is_liked ? "liked" : ""}`}
                      onClick={onToggleLike}
                      title={nowPlaying.is_liked ? "Quitar de Favoritos" : "Guardar en Favoritos"}
                    >
                      <Heart size={19} fill={nowPlaying.is_liked ? "currentColor" : "none"} />
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="np-artist">
              {track ? (
                track.artist_id && (track.source === "spotify_api" || track.source === "youtube") ? (
                  <button
                    type="button"
                    className="inline-entity-link"
                    onClick={() =>
                      onOpenArtist(
                        track.artist_id!,
                        track.source === "youtube" ? "youtube" : "spotify_api"
                      )
                    }
                  >
                    {track.artist}
                  </button>
                ) : (
                  track.artist || "Artista desconocido"
                )
              ) : (
                "Busca en el catálogo, elige una playlist de la izquierda o reproduce archivos locales."
              )}
            </div>

            {track?.album && (
              <div className="np-album" title={track.album}>
                {track.album_id && (track.source === "spotify_api" || track.source === "youtube") ? (
                  <button
                    type="button"
                    className="inline-entity-link"
                    onClick={() =>
                      onOpenAlbum(
                        track.album_id!,
                        track.source === "youtube" ? "youtube" : "spotify_api"
                      )
                    }
                  >
                    {track.album}
                  </button>
                ) : (
                  track.album
                )}
              </div>
            )}

            {track && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                <span className="nav-badge">
                  {track.source === "youtube"
                    ? "YouTube Music"
                    : track.source === "local"
                      ? "Archivo local"
                      : "Spotify"}
                </span>
                {track.duration_ms > 0 && (
                  <span className="nav-badge">{formatMs(track.duration_ms)}</span>
                )}
                {track.explicit && <span className="nav-badge">Explicit</span>}
              </div>
            )}

            {!track && (
              <div className="np-empty-actions">
                <button type="button" className="glass-btn primary" onClick={onOpenSearch}>
                  <Search size={14} />
                  Buscar música
                </button>
                <button type="button" className="glass-btn" onClick={onOpenLibrary}>
                  <Library size={14} />
                  Biblioteca
                </button>
                {!soloistPaired && !builtinReady && (
                  <button type="button" className="glass-btn" onClick={onOpenSettings}>
                    <Settings size={14} />
                    Configurar audio
                  </button>
                )}
              </div>
            )}

            {visualizerStyle !== "off" && (
              <div className="np-spectrum">
                <canvas ref={canvasRef} className="visualizer-canvas" />
              </div>
            )}
          </div>
        </div>

        {/* Right: Borderless Synced Lyrics Stream or Up Next Queue */}
        {!zenMode && track && (
          <div className="np-stream">
            {rightTab === "lyrics" ? (
              lyricsLoading ? (
                <div className="np-stream-placeholder">Buscando letra sincronizada...</div>
              ) : lyrics?.instrumental ? (
                <div className="np-stream-placeholder">
                  <Music2 size={28} />
                  <span>Pista instrumental</span>
                </div>
              ) : lyrics?.synced && lyrics.lines.length > 0 ? (
                <div className="np-lyrics-scroll">
                  <div className="np-lyrics-pad" />
                  {lyrics.lines.map((line, i) => {
                    const isCurrent = i === activeIdx;
                    const isPast = activeIdx >= 0 && i < activeIdx;
                    return (
                      <div
                        key={`${line.time_ms}-${i}`}
                        ref={isCurrent ? activeLineRef : undefined}
                        className={`np-lyric-line ${isCurrent ? "current" : isPast ? "past" : ""}`}
                        onClick={() => onSeek(line.time_ms)}
                      >
                        <div>
                          {lyrics.word_synced && line.words && line.words.length > 0 ? (
                            line.words.map((w, wi) => (
                              <span
                                key={`${w.start_ms}-${wi}`}
                                className={`lyric-word ${
                                  isCurrent && displayProgressMs + 120 >= w.start_ms ? "sung" : ""
                                }`}
                              >
                                {w.text}
                              </span>
                            ))
                          ) : (
                            line.text || "♪"
                          )}
                        </div>
                        {romanizationEnabled && line.romanized && (
                          <div className="lyric-romanized">{line.romanized}</div>
                        )}
                      </div>
                    );
                  })}
                  <div className="np-lyrics-pad" />
                </div>
              ) : lyrics?.plain_lyrics ? (
                <div className="np-lyrics-scroll np-lyrics-plain">{lyrics.plain_lyrics}</div>
              ) : (
                <div className="np-stream-placeholder">
                  <Mic2 size={26} />
                  <span>Sin letra sincronizada para "{track.title}"</span>
                </div>
              )
            ) : rightTab === "comments" ? (
              <div className="np-queue-scroll">
                <div className="np-queue-heading">Comentarios de YouTube Music</div>
                {commentsLoading ? (
                  <div className="np-stream-placeholder">Cargando comentarios…</div>
                ) : comments.length === 0 ? (
                  <div className="np-stream-placeholder">
                    <MessageSquare size={24} />
                    <span>No hay comentarios disponibles para esta pista.</span>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {comments.map((c, idx) => (
                      <div key={`${c.author}-${idx}`} className="aeri-comment-card">
                        {c.avatar_url ? (
                          <img src={c.avatar_url} alt="" className="aeri-comment-avatar" loading="lazy" />
                        ) : (
                          <div className="aeri-comment-avatar" />
                        )}
                        <div className="aeri-comment-body">
                          <div className="aeri-comment-header">
                            <span className="aeri-comment-author">{c.author}</span>
                            {c.published && <span>· {c.published}</span>}
                            {c.likes && (
                              <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4 }}>
                                <ThumbsUp size={11} />
                                {c.likes}
                              </span>
                            )}
                          </div>
                          <div className="aeri-comment-text">{c.text}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="np-queue-scroll">
                <div className="np-queue-heading">A continuación</div>
                {queue.queue.length === 0 ? (
                  <div className="np-stream-placeholder">
                    <span>No hay más pistas en la cola actual.</span>
                  </div>
                ) : (
                  queue.queue.slice(0, 15).map((item, idx) => (
                    <button
                      key={`${item.id}-${idx}`}
                      type="button"
                      className="np-queue-row"
                      onClick={() => onPlayTrack(item)}
                    >
                      <span className="np-queue-num">{idx + 1}</span>
                      <div className="np-queue-thumb">
                        {item.cover_url ? (
                          <img src={item.cover_url} alt="" />
                        ) : (
                          <Music2 size={14} color="var(--ink-muted)" />
                        )}
                      </div>
                      <div className="np-queue-text">
                        <div className="np-queue-name">{item.title}</div>
                        <div className="np-queue-sub">{item.artist}</div>
                      </div>
                      <span className="np-queue-time">{formatMs(item.duration_ms)}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const NowPlayingView = React.memo(NowPlayingViewInner);
