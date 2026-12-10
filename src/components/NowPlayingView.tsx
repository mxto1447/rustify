import React, { useEffect, useRef, useState } from "react";
import {
  Disc3,
  Heart,
  Library,
  ListMusic,
  Maximize2,
  Mic2,
  Music2,
  Radio,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Wallpaper,
} from "lucide-react";
import { formatMs } from "../api";
import { audioEngine } from "../audioEngine";
import type { LyricsResponse, NowPlayingState, QueueState, TrackInfo } from "../types";

interface Props {
  nowPlaying: NowPlayingState;
  displayProgressMs: number;
  lyrics: LyricsResponse | null;
  lyricsLoading: boolean;
  queue: QueueState;
  visualizerStyle: "bars" | "wave" | "halo" | "off";
  zenMode: boolean;
  spotifyConnected: boolean;
  soloistPaired: boolean;
  builtinReady: boolean;
  onToggleZen: () => void;
  onOpenFullscreen: () => void;
  onSeek: (ms: number) => void;
  onToggleLike: () => void;
  onPlayTrack: (track: TrackInfo) => void;
  onOpenSearch: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onOpenWallpaper: () => void;
  onOpenEqualizer: () => void;
}

export const NowPlayingView: React.FC<Props> = ({
  nowPlaying,
  displayProgressMs,
  lyrics,
  lyricsLoading,
  queue,
  visualizerStyle,
  zenMode,
  spotifyConnected,
  soloistPaired,
  builtinReady,
  onToggleZen,
  onOpenFullscreen,
  onSeek,
  onToggleLike,
  onPlayTrack,
  onOpenSearch,
  onOpenLibrary,
  onOpenSettings,
  onOpenWallpaper,
  onOpenEqualizer,
}) => {
  const [rightTab, setRightTab] = useState<"lyrics" | "queue">("lyrics");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (visualizerStyle === "off") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const barCount = 42;

    const render = (ts: number) => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (
        canvas.width !== Math.floor(rect.width * dpr) ||
        canvas.height !== Math.floor(rect.height * dpr)
      ) {
        canvas.width = Math.max(1, Math.floor(rect.width * dpr));
        canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const { r, g, b } = nowPlaying.accent_color;
      const samples = audioEngine.sampleSpectrum(barCount, nowPlaying.is_playing, ts / 1000);

      if (visualizerStyle === "wave") {
        ctx.beginPath();
        const midY = rect.height / 2;
        samples.forEach((v, i) => {
          const x = (i / (barCount - 1)) * rect.width;
          const amp = v * (rect.height * 0.4);
          const y = midY + Math.sin(i * 0.65 + ts / 340) * amp;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.85)`;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        const gap = 4;
        const barW = Math.max(2.5, (rect.width - gap * (barCount - 1)) / barCount);
        const maxH = rect.height - 4;
        for (let i = 0; i < barCount; i++) {
          const h = Math.max(3, samples[i] * maxH);
          const x = i * (barW + gap);
          const y = visualizerStyle === "halo" ? (rect.height - h) / 2 : rect.height - h;
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${0.38 + samples[i] * 0.55})`;
          ctx.beginPath();
          ctx.roundRect(x, y, barW, h, 999);
          ctx.fill();
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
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
    (soloistPaired
      ? "Rustify Soloist · Lossless"
      : builtinReady
        ? "Rust Integrado · 320 kbps"
        : nowPlaying.source === "local"
          ? "Audio Local · WebAudio"
          : "Rustify");

  return (
    <div className={`np-editorial ${zenMode ? "zen" : ""}`}>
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
            {track?.cover_url && (
              <img className="np-artwork-glow" src={track.cover_url} alt="" aria-hidden="true" />
            )}
            <button
              type="button"
              className={`np-artwork ${nowPlaying.is_playing ? "playing" : ""}`}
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
              <h1 className="np-title">
                {track ? track.title : "Selecciona una canción para empezar"}
              </h1>
              {track && spotifyConnected && track.source === "spotify_api" && (
                <button
                  type="button"
                  className={`np-like ${nowPlaying.is_liked ? "liked" : ""}`}
                  onClick={onToggleLike}
                  title={nowPlaying.is_liked ? "Quitar de Favoritos" : "Guardar en Favoritos"}
                >
                  <Heart size={19} fill={nowPlaying.is_liked ? "currentColor" : "none"} />
                </button>
              )}
            </div>

            <div className="np-artist">
              {track
                ? track.artist || "Artista desconocido"
                : "Busca en el catálogo, elige una playlist de la izquierda o reproduce archivos locales."}
            </div>

            {track?.album && <div className="np-album">{track.album}</div>}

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
                        {line.text || "♪"}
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
