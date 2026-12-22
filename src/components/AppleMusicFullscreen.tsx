import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Disc3,
  Expand,
  Heart,
  Image,
  ListMusic,
  Maximize2,
  Mic2,
  Minimize2,
  Minus,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Shrink,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
  Wallpaper,
  X,
} from "lucide-react";
import { formatMs } from "../api";
import { usePlaybackProgress } from "../playbackProgressStore";
import type { LyricsResponse, NowPlayingState } from "../types";

interface Props {
  open: boolean;
  nowPlaying: NowPlayingState;
  lyrics: LyricsResponse | null;
  lyricsLoading: boolean;
  romanizationEnabled: boolean;
  lyricsOffsetMs?: number;
  spotifyConnected: boolean;
  isOsFullscreen?: boolean;
  isMaximized?: boolean;
  onClose: () => void;
  onMinimizeWindow?: () => void;
  onToggleMaximize?: () => void;
  onToggleOsFullscreen?: () => void;
  onCloseWindow?: () => void;
  onSwitchToIsland?: () => void;
  onChangeLyricsOffset?: (ms: number) => void;
  onToggleRomanization: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onVolume: (percent: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onToggleQueue: () => void;
}

export const AppleMusicFullscreen: React.FC<Props> = ({
  open,
  nowPlaying,
  lyrics,
  lyricsLoading,
  romanizationEnabled,
  lyricsOffsetMs = 0,
  spotifyConnected,
  isOsFullscreen = false,
  isMaximized = false,
  onClose,
  onMinimizeWindow,
  onToggleMaximize,
  onToggleOsFullscreen,
  onCloseWindow,
  onSwitchToIsland,
  onChangeLyricsOffset,
  onToggleRomanization,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolume,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onToggleQueue,
}) => {
  const displayProgressMs = usePlaybackProgress();
  const [showLyrics, setShowLyrics] = useState(true);
  const [bgMode, setBgMode] = useState<"artwork" | "wallpaper">("artwork");
  const [draggingPos, setDraggingPos] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [prevVol, setPrevVol] = useState(80);
  const [controlsVisible, setControlsVisible] = useState(true);

  const hideTimerRef = useRef<number | null>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);

  const scheduleAutoHide = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3000);
  }, []);

  useEffect(() => {
    if (!open) {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      return;
    }
    scheduleAutoHide();
    return () => {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [open, scheduleAutoHide]);

  const syncedMs = displayProgressMs + lyricsOffsetMs;
  const activeIdx = (() => {
    if (!lyrics || !lyrics.synced || lyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (lyrics.lines[i].time_ms <= syncedMs + 280) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  })();

  useEffect(() => {
    if (!open || !showLyrics) return;
    if (activeLineRef.current) {
      activeLineRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [open, showLyrics, activeIdx]);

  if (!open) return null;

  const track = nowPlaying.track;
  const duration = Math.max(nowPlaying.duration_ms || track?.duration_ms || 0, 1);
  const effectivePos = draggingPos ?? Math.min(displayProgressMs, duration);
  const pct = Math.min(100, Math.max(0, (effectivePos / duration) * 100));
  const remainingMs = Math.max(0, duration - effectivePos);

  const sourceLabel = (() => {
    if (nowPlaying.source === "spotify_api") {
      if (nowPlaying.device_name?.includes("Rustify")) {
        return "Rustify · Audio Nativo";
      }
      return `Spotify Connect · ${nowPlaying.device_name || "Activo"}`;
    }
    if (nowPlaying.source === "youtube") return "YouTube Music · Rustify";
    if (nowPlaying.source === "local") return "Audio Local";
    if (nowPlaying.source === "smtc") {
      return `En directo · ${nowPlaying.smtc_app_name || "SMTC"}`;
    }
    return "Rustify";
  })();

  const toggleMute = () => {
    if (muted) {
      setMuted(false);
      onVolume(prevVol || 80);
    } else {
      setPrevVol(nowPlaying.volume_percent || 80);
      setMuted(true);
      onVolume(0);
    }
  };

  return (
    <div
      className="am-fullscreen"
      onMouseMove={scheduleAutoHide}
      onClick={scheduleAutoHide}
    >
      {/* Dynamic Apple Music ambient mesh or Wallpaper Engine passthrough (zero 82vmax GPU blur textures) */}
      {bgMode === "artwork" ? (
        <div className="am-backdrop" aria-hidden="true">
          <div className="am-blob am-blob-1 am-blob-accent" />
          <div className="am-blob am-blob-2 am-blob-accent-alt" />
          <div className="am-scrim" />
        </div>
      ) : (
        <div className="am-backdrop am-backdrop-wallpaper" aria-hidden="true" />
      )}

      {/* Top floating bar */}
      <header
        className={`am-topbar ${controlsVisible ? "visible" : "hidden"}`}
        data-tauri-drag-region
      >
        <div className="am-source-pill" data-tauri-drag-region>
          <Radio size={12} />
          <span>{sourceLabel}</span>
        </div>

        <div className="am-top-actions">
          <button
            type="button"
            className="am-icon-pill"
            onClick={(e) => {
              e.stopPropagation();
              setBgMode((m) => (m === "artwork" ? "wallpaper" : "artwork"));
            }}
            title={
              bgMode === "artwork"
                ? "Mostrar fondo de Wallpaper Engine"
                : "Mostrar fondo fluido de carátula"
            }
          >
            {bgMode === "artwork" ? <Wallpaper size={15} /> : <Image size={15} />}
            <span>{bgMode === "artwork" ? "Wallpaper" : "Carátula"}</span>
          </button>

          <button
            type="button"
            className={`am-icon-pill ${romanizationEnabled ? "active" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleRomanization();
            }}
            title="Mostrar/ocultar romanización"
          >
            <span>Aa</span>
          </button>

          <button
            type="button"
            className={`am-icon-pill ${showLyrics ? "active" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              setShowLyrics((s) => !s);
            }}
            title={showLyrics ? "Ocultar letras" : "Mostrar letras"}
          >
            <Mic2 size={15} />
            <span>Letras</span>
          </button>

          <button
            type="button"
            className="am-icon-pill"
            onClick={(e) => {
              e.stopPropagation();
              onToggleQueue();
            }}
            title="Cola de reproducción (Q)"
          >
            <ListMusic size={15} />
          </button>

          {showLyrics && onChangeLyricsOffset && (
            <div
              className="am-icon-pill"
              style={{ gap: 6, cursor: "default" }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => onChangeLyricsOffset(Math.max(-5000, lyricsOffsetMs - 250))}
                title="Adelantar letra -0.25s"
                style={{ fontWeight: 700 }}
              >
                -0.25s
              </button>
              <button
                type="button"
                onClick={() => onChangeLyricsOffset(0)}
                title="Restablecer sincronización"
                style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}
              >
                {lyricsOffsetMs >= 0
                  ? `+${(lyricsOffsetMs / 1000).toFixed(2)}s`
                  : `${(lyricsOffsetMs / 1000).toFixed(2)}s`}
              </button>
              <button
                type="button"
                onClick={() => onChangeLyricsOffset(Math.min(5000, lyricsOffsetMs + 250))}
                title="Retrasar letra +0.25s"
                style={{ fontWeight: 700 }}
              >
                +0.25s
              </button>
            </div>
          )}

          {onSwitchToIsland && (
            <button
              type="button"
              className="am-icon-pill"
              onClick={(e) => {
                e.stopPropagation();
                onSwitchToIsland();
              }}
              title="Cambiar a Widget Island flotante"
            >
              <PictureInPicture2 size={15} />
            </button>
          )}

          <button
            type="button"
            className="am-icon-pill"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            title="Salir del modo inmersivo (Esc)"
          >
            <Minimize2 size={15} />
            <span>Salir</span>
          </button>

          <div className="am-window-controls" onClick={(e) => e.stopPropagation()}>
            {onMinimizeWindow && (
              <button type="button" className="am-win-btn" onClick={onMinimizeWindow} title="Minimizar">
                <Minus size={15} />
              </button>
            )}
            {onToggleMaximize && (
              <button
                type="button"
                className="am-win-btn"
                onClick={onToggleMaximize}
                title={isMaximized && !isOsFullscreen ? "Restaurar" : "Maximizar"}
              >
                {isMaximized && !isOsFullscreen ? <Maximize2 size={13} /> : <Square size={12} />}
              </button>
            )}
            {onToggleOsFullscreen && (
              <button
                type="button"
                className={`am-win-btn ${isOsFullscreen ? "active" : ""}`}
                onClick={onToggleOsFullscreen}
                title={isOsFullscreen ? "Salir de pantalla completa (F11)" : "Pantalla completa (F11)"}
              >
                {isOsFullscreen ? <Shrink size={14} /> : <Expand size={14} />}
              </button>
            )}
            {onCloseWindow && (
              <button type="button" className="am-win-btn close" onClick={onCloseWindow} title="Cerrar">
                <X size={15} />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main stage */}
      <div className={`am-stage ${showLyrics ? "" : "lyrics-hidden"}`}>
        {/* Left column: Artwork & player controls */}
        <section className="am-player-col">
          <div className={`am-cover ${nowPlaying.is_playing ? "playing" : ""}`}>
            {track?.cover_url ? (
              <img src={track.cover_url} alt={track.title} />
            ) : (
              <div className="am-cover-placeholder">
                <Disc3 size={76} strokeWidth={1.25} />
              </div>
            )}
          </div>

          <div className="am-track-row">
            <div className="am-track-meta">
              <h1 className="am-title">
                {track ? track.title : "Nada reproduciéndose"}
              </h1>
              <div className="am-artist">
                {track ? track.artist || "Artista desconocido" : "Elige una canción para empezar"}
              </div>
              {track?.album && <div className="am-album">{track.album}</div>}
            </div>

            {track && spotifyConnected && track.source === "spotify_api" && (
              <button
                type="button"
                className={`am-like-btn ${nowPlaying.is_liked ? "active" : ""}`}
                onClick={onToggleLike}
                title={nowPlaying.is_liked ? "Quitar de Favoritos" : "Guardar en Favoritos"}
              >
                <Heart size={20} fill={nowPlaying.is_liked ? "currentColor" : "none"} />
              </button>
            )}
          </div>

          <div className="am-scrubber">
            <input
              type="range"
              className="am-range"
              min={0}
              max={duration}
              value={effectivePos}
              style={{
                background: `linear-gradient(to right, rgba(255,255,255,0.92) ${pct}%, rgba(255,255,255,0.22) ${pct}%)`,
              }}
              onChange={(e) => setDraggingPos(Number(e.target.value))}
              onMouseUp={(e) => {
                const v = Number((e.target as HTMLInputElement).value);
                setDraggingPos(null);
                onSeek(v);
              }}
              onTouchEnd={() => {
                if (draggingPos !== null) {
                  onSeek(draggingPos);
                  setDraggingPos(null);
                }
              }}
            />
            <div className="am-time-row">
              <span>{formatMs(effectivePos)}</span>
              <span>-{formatMs(remainingMs)}</span>
            </div>
          </div>

          <div className="am-transport">
            <button
              type="button"
              className={`am-ctrl-btn ${nowPlaying.shuffle ? "active" : ""}`}
              onClick={onToggleShuffle}
              title="Aleatorio"
            >
              <Shuffle size={18} />
            </button>

            <button
              type="button"
              className="am-ctrl-btn"
              onClick={onPrev}
              title="Anterior"
            >
              <SkipBack size={26} fill="currentColor" />
            </button>

            <button
              type="button"
              className="am-play-btn"
              onClick={onTogglePlay}
              title={nowPlaying.is_playing ? "Pausar (Espacio)" : "Reproducir (Espacio)"}
            >
              {nowPlaying.is_playing ? (
                <Pause size={26} fill="currentColor" />
              ) : (
                <Play size={26} fill="currentColor" style={{ marginLeft: 3 }} />
              )}
            </button>

            <button
              type="button"
              className="am-ctrl-btn"
              onClick={onNext}
              title="Siguiente"
            >
              <SkipForward size={26} fill="currentColor" />
            </button>

            <button
              type="button"
              className={`am-ctrl-btn ${nowPlaying.repeat_mode !== "off" ? "active" : ""}`}
              onClick={onCycleRepeat}
              title={`Repetir: ${nowPlaying.repeat_mode}`}
            >
              {nowPlaying.repeat_mode === "track" ? (
                <Repeat1 size={18} />
              ) : (
                <Repeat size={18} />
              )}
            </button>
          </div>

          <div className="am-volume">
            <button
              type="button"
              className="am-vol-btn"
              onClick={toggleMute}
              title={muted ? "Activar sonido" : "Silenciar"}
            >
              {muted || nowPlaying.volume_percent === 0 ? (
                <VolumeX size={16} />
              ) : (
                <Volume2 size={16} />
              )}
            </button>
            <input
              type="range"
              className="am-range am-vol-range"
              min={0}
              max={100}
              value={muted ? 0 : nowPlaying.volume_percent}
              style={{
                background: `linear-gradient(to right, rgba(255,255,255,0.88) ${muted ? 0 : nowPlaying.volume_percent}%, rgba(255,255,255,0.2) ${muted ? 0 : nowPlaying.volume_percent}%)`,
              }}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMuted(v === 0);
                onVolume(v);
              }}
            />
          </div>
        </section>

        {/* Right column: Apple Music depth-of-field synced lyrics */}
        {showLyrics && (
          <section className="am-lyrics-col">
            {!track ? (
              <div className="am-lyrics-empty">
                <Mic2 size={36} strokeWidth={1.4} />
                <p>Las letras sincronizadas aparecerán aquí.</p>
              </div>
            ) : lyricsLoading ? (
              <div className="am-lyrics-empty">
                <p>Buscando letra sincronizada...</p>
              </div>
            ) : lyrics?.instrumental ? (
              <div className="am-lyrics-empty">
                <Music2 size={38} strokeWidth={1.4} />
                <p>Pista instrumental</p>
              </div>
            ) : lyrics?.synced && lyrics.lines.length > 0 ? (
              <div className="am-lyrics-scroll">
                <div className="am-lyrics-spacer" />
                {lyrics.lines.map((line, i) => {
                  const isCurrent = i === activeIdx;
                  const dist = Math.abs(i - activeIdx);
                  const depthClass = isCurrent
                    ? "current"
                    : dist === 1
                      ? "near"
                      : "far";
                  const pastClass = activeIdx >= 0 && i < activeIdx ? "past" : "";

                  return (
                    <div
                      key={`${line.time_ms}-${i}`}
                      ref={isCurrent ? activeLineRef : undefined}
                      className={`am-lyric-line ${depthClass} ${pastClass}`}
                      onClick={() => onSeek(Math.max(0, line.time_ms - lyricsOffsetMs))}
                      title="Clic para saltar a esta línea"
                    >
                      <div>
                        {lyrics.word_synced && line.words && line.words.length > 0 ? (
                          line.words.map((w, wi) => (
                            <span
                              key={`${w.start_ms}-${wi}`}
                              className={`lyric-word ${
                                isCurrent && syncedMs + 120 >= w.start_ms ? "sung" : ""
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
                <div className="am-lyrics-spacer" />
              </div>
            ) : lyrics?.plain_lyrics ? (
              <div className="am-lyrics-scroll">
                <div className="am-lyrics-plain">{lyrics.plain_lyrics}</div>
              </div>
            ) : (
              <div className="am-lyrics-empty">
                <Mic2 size={34} strokeWidth={1.4} />
                <p>No hay letra disponible para "{track.title}".</p>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
