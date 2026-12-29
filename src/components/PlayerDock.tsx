import React, { useEffect, useRef, useState } from "react";
import {
  Cpu,
  FolderPlus,
  Gauge,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Mic2,
  MonitorSpeaker,
  Moon,
  Music2,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Wallpaper,
} from "lucide-react";
import { api, formatMs } from "../api";
import { audioEngine } from "../audioEngine";
import { usePlaybackProgress } from "../playbackProgressStore";
import { PitchKeyPopover, semitoneToCamelot } from "./PitchKeyPopover";
import type { NowPlayingState, SoloistStatus, TrackInfo } from "../types";

interface Props {
  nowPlaying: NowPlayingState;
  isBuffering?: boolean;
  ytmCodecLabel?: string | null;
  lyricsActive: boolean;
  queueOpen: boolean;
  spotifyConnected: boolean;
  soloistStatus: SoloistStatus | null;
  builtinReady: boolean;
  ytmFavoriteIds: Set<string>;
  ytmRadioActive: boolean;
  jamActive?: boolean;
  jamParticipantCount?: number;
  sleepTimerMode: "off" | "countdown" | "end_of_track";
  sleepTimerRemainingSec: number;
  onSetSleepTimer: (mode: "off" | "countdown" | "end_of_track", minutes?: number) => void;
  onToggleYtmFavorite: (track: TrackInfo) => void;
  onAddToYtmPlaylist: (track: TrackInfo) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onVolume: (percent: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onToggleLyrics: () => void;
  onToggleQueue: () => void;
  onOpenDevices: () => void;
  onOpenWallpaper: () => void;
  onOpenJam?: () => void;
  onOpenNowPlaying: () => void;
  onOpenFullscreen: () => void;
  onShowToast?: (msg: string) => void;
  shuffleMode?: string;
  onChangeShuffleMode?: (mode: string) => void;
  pitchSemitones?: number;
  pitchCurrentOnly?: boolean;
  onChangePitch?: (semitones: number, currentOnly: boolean) => void;
}

const SPEED_OPTIONS = [0.75, 0.9, 1.0, 1.1, 1.25, 1.5];

const PlayerDockInner: React.FC<Props> = ({
  nowPlaying,
  isBuffering = false,
  ytmCodecLabel = null,
  lyricsActive,
  queueOpen,
  spotifyConnected,
  soloistStatus,
  builtinReady,
  ytmFavoriteIds,
  ytmRadioActive,
  jamActive = false,
  jamParticipantCount = 0,
  sleepTimerMode,
  sleepTimerRemainingSec,
  onSetSleepTimer,
  onToggleYtmFavorite,
  onAddToYtmPlaylist,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolume,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onToggleLyrics,
  onToggleQueue,
  onOpenDevices,
  onOpenWallpaper,
  onOpenJam,
  onOpenNowPlaying,
  onOpenFullscreen,
  onShowToast,
  shuffleMode = "random",
  onChangeShuffleMode,
  pitchSemitones = 0,
  pitchCurrentOnly = false,
  onChangePitch,
}) => {
  const displayProgressMs = usePlaybackProgress();
  const [draggingPos, setDraggingPos] = useState<number | null>(null);
  const [hoverTime, setHoverTime] = useState<{ pct: number; ms: number } | null>(null);
  const [muted, setMuted] = useState(false);
  const [prevVol, setPrevVol] = useState(80);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pitchOpen, setPitchOpen] = useState(false);
  const [shuffleMenuOpen, setShuffleMenuOpen] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(() => audioEngine.getPlaybackRate());
  const [loopSeg, setLoopSeg] = useState(() => audioEngine.getLoopSegment());
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const pitchRef = useRef<HTMLDivElement | null>(null);
  const shuffleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => {
      setPlaybackRate(audioEngine.getPlaybackRate());
      setLoopSeg(audioEngine.getLoopSegment());
    };
    const onDocDown = (e: MouseEvent) => {
      if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) {
        setToolsOpen(false);
      }
      if (pitchRef.current && !pitchRef.current.contains(e.target as Node)) {
        setPitchOpen(false);
      }
      if (shuffleRef.current && !shuffleRef.current.contains(e.target as Node)) {
        setShuffleMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    const id = window.setInterval(sync, 600);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.clearInterval(id);
    };
  }, []);

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  const track = nowPlaying.track;
  const duration = Math.max(nowPlaying.duration_ms || track?.duration_ms || 0, 1);
  const effectivePos = draggingPos ?? Math.min(displayProgressMs, duration);
  const pct = Math.min(100, Math.max(0, (effectivePos / duration) * 100));
  const supportsSpeed = nowPlaying.source === "local" || nowPlaying.source === "youtube";
  const isNativeMystify = nowPlaying.source === "spotify_api" && builtinReady;
  const nativeAbA = nowPlaying.ab_repeat_a_ms ?? null;
  const nativeAbB = nowPlaying.ab_repeat_b_ms ?? null;
  const effectiveAbA = isNativeMystify ? nativeAbA : loopSeg.aMs;
  const effectiveAbB = isNativeMystify ? nativeAbB : loopSeg.bMs;
  const loopActive = effectiveAbA !== null && effectiveAbB !== null && effectiveAbB > effectiveAbA;
  const effectiveBuffering = isBuffering || Boolean(nowPlaying.audio_loading);
  const formatBadge = nowPlaying.format_label || (nowPlaying.source === "youtube" ? ytmCodecLabel : null);
  const pitchActive = Math.abs(pitchSemitones) > 0.05;
  const hasActiveTool =
    sleepTimerMode !== "off" ||
    Math.abs(playbackRate - 1) > 0.01 ||
    loopActive ||
    jamActive ||
    pitchActive;

  const toggleMute = () => {
    if (muted) {
      setMuted(false);
      onVolume(prevVol || 70);
    } else {
      setPrevVol(nowPlaying.volume_percent || 80);
      setMuted(true);
      onVolume(0);
    }
  };

  const deviceShortLabel =
    nowPlaying.device_name?.startsWith("Smart Bridge")
      ? ytmCodecLabel
        ? `Bridge · ${ytmCodecLabel}`
        : "Smart Bridge"
      : nowPlaying.source === "youtube"
        ? ytmCodecLabel
          ? `YT · ${ytmCodecLabel}`
          : "YT Music"
        : nowPlaying.source === "subsonic"
          ? "Subsonic"
          : nowPlaying.source === "jellyfin"
            ? "Jellyfin"
            : nowPlaying.source === "deezer"
              ? "Deezer"
              : nowPlaying.source === "radio"
                ? ytmCodecLabel
                  ? `Radio · ${ytmCodecLabel}`
                  : "Radio LIVE"
                : nowPlaying.format_label
                  ? `Mystify · ${nowPlaying.format_label}`
                  : builtinReady
                    ? "Mystify Native"
                    : nowPlaying.source === "local"
                      ? "Audio Local"
                      : "Sin salida";

  const loopAPct = effectiveAbA !== null ? Math.min(100, (effectiveAbA / duration) * 100) : null;
  const loopBPct = effectiveAbB !== null ? Math.min(100, (effectiveAbB / duration) * 100) : null;

  return (
    <footer className="player-bar">
      {/* Left: Active Track with Adjacent Actions */}
      <div className="dock-track">
        <button
          type="button"
          className={`dock-thumb ${nowPlaying.is_playing ? "playing" : ""}`}
          onClick={onOpenNowPlaying}
          title="Ir a Reproduciendo"
        >
          {track?.cover_url ? (
            <img src={track.cover_url} alt={track.title} />
          ) : (
            <div className="dock-thumb-empty">
              <Music2 size={18} />
            </div>
          )}
        </button>

        <div className="dock-track-text">
          <div style={{ display: "flex", alignItems: "center", gap: 6, maxWidth: "100%", minWidth: 0 }}>
            <button
              type="button"
              className="dock-track-title"
              onClick={onOpenNowPlaying}
            >
              {track ? track.title : "Sin reproducción activa"}
            </button>
            {nowPlaying.source === "youtube" && ytmRadioActive && (
              <button
                type="button"
                className="radio-live-badge"
                onClick={onToggleQueue}
                title="Radio automática activa — clic para ver recomendaciones"
              >
                <Radio size={10} />
                Radio
              </button>
            )}
          </div>
          <div className="dock-track-artist">
            {track
              ? track.artist || track.album
              : spotifyConnected
                ? "Elige una pista en Inicio, Buscar o Biblioteca"
                : "YouTube Music y audio local listos"}
          </div>
          {track && formatBadge && (
            <div className="dock-format-meta">{formatBadge}</div>
          )}
        </div>

        <div className="dock-track-actions">
          {track && spotifyConnected && track.source === "spotify_api" && (
            <button
              type="button"
              className={`icon-btn ${nowPlaying.is_liked ? "active" : ""}`}
              onClick={onToggleLike}
              title={nowPlaying.is_liked ? "Quitar de Favoritos" : "Guardar en Favoritos"}
            >
              <Heart size={15} fill={nowPlaying.is_liked ? "currentColor" : "none"} />
            </button>
          )}
          {track && track.source === "youtube" && (
            <>
              <button
                type="button"
                className={`icon-btn ${ytmFavoriteIds.has(track.id) ? "active" : ""}`}
                onClick={() => onToggleYtmFavorite(track)}
                title={
                  ytmFavoriteIds.has(track.id)
                    ? "Quitar de Favoritos de YouTube Music"
                    : "Guardar en Favoritos de YouTube Music"
                }
              >
                <Heart size={15} fill={ytmFavoriteIds.has(track.id) ? "currentColor" : "none"} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => onAddToYtmPlaylist(track)}
                title="Guardar en una playlist de YouTube Music"
              >
                <FolderPlus size={15} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Center: Transport & Scrubber with Hover Time Tooltip */}
      <div className="dock-center">
        <div className="transport-row">
          <div className="shuffle-wrap" ref={shuffleRef} style={{ position: "relative" }}>
            <button
              type="button"
              className={`icon-btn ${nowPlaying.shuffle ? "active" : ""}`}
              onClick={onToggleShuffle}
              onContextMenu={(e) => {
                e.preventDefault();
                setShuffleMenuOpen((v) => !v);
              }}
              title={`Aleatorio (${shuffleMode}) — clic derecho para elegir modo`}
            >
              <Shuffle size={14} />
              {nowPlaying.shuffle && shuffleMode !== "random" && (
                <span className="shuffle-mode-dot" />
              )}
            </button>
            {shuffleMenuOpen && onChangeShuffleMode && (
              <div className="shuffle-mode-popover" onClick={(e) => e.stopPropagation()}>
                <div className="dock-tool-label" style={{ marginBottom: 6 }}>
                  <span>Modo Aleatorio</span>
                </div>
                {(
                  [
                    ["random", "Aleatorio", "Orden completamente al azar"],
                    ["balanced", "Equilibrado", "Separa artistas repetidos"],
                    ["fresh", "Fresco", "Prioriza temas menos oídos"],
                    ["smart", "Inteligente", "Intercala recomendaciones"],
                  ] as const
                ).map(([id, label, desc]) => (
                  <button
                    key={id}
                    type="button"
                    className={`shuffle-mode-opt ${shuffleMode === id ? "active" : ""}`}
                    onClick={() => {
                      onChangeShuffleMode(id);
                      setShuffleMenuOpen(false);
                    }}
                  >
                    <strong>{label}</strong>
                    <span>{desc}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="icon-btn" onClick={onPrev} title="Anterior">
            <SkipBack size={17} fill="currentColor" />
          </button>
          <button
            type="button"
            className="play-fab"
            onClick={onTogglePlay}
            title={
              effectiveBuffering
                ? "Cargando flujo de audio…"
                : nowPlaying.is_playing
                  ? "Pausar (Espacio)"
                  : "Reproducir (Espacio)"
            }
          >
            {effectiveBuffering ? (
              <Loader2 size={17} className="spin" />
            ) : nowPlaying.is_playing ? (
              <Pause size={17} fill="currentColor" />
            ) : (
              <Play size={17} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>
          <button type="button" className="icon-btn" onClick={onNext} title="Siguiente">
            <SkipForward size={17} fill="currentColor" />
          </button>
          <button
            type="button"
            className={`icon-btn ${nowPlaying.repeat_mode !== "off" ? "active" : ""}`}
            onClick={onCycleRepeat}
            title={`Repetir: ${nowPlaying.repeat_mode}`}
          >
            {nowPlaying.repeat_mode === "track" ? <Repeat1 size={14} /> : <Repeat size={14} />}
          </button>
        </div>

        <div className="progress-row">
          <span className="time-code">{formatMs(effectivePos)}</span>
          <div
            className="scrubber-wrap"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
              setHoverTime({ pct: ratio * 100, ms: Math.round(ratio * duration) });
            }}
            onMouseLeave={() => setHoverTime(null)}
          >
            {hoverTime && track && (
              <div className="scrubber-tooltip" style={{ left: `${hoverTime.pct}%` }}>
                {formatMs(hoverTime.ms)}
              </div>
            )}
            {loopAPct !== null && <div className="ab-marker" style={{ left: `${loopAPct}%` }} />}
            {loopBPct !== null && <div className="ab-marker" style={{ left: `${loopBPct}%` }} />}
            <input
              type="range"
              className="range-slider"
              min={0}
              max={duration}
              value={effectivePos}
              style={{
                background: `linear-gradient(to right, var(--accent) ${pct}%, rgba(255,255,255,0.16) ${pct}%)`,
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
          </div>
          <span className="time-code">
            {formatMs(nowPlaying.duration_ms || track?.duration_ms || 0)}
          </span>
        </div>
      </div>

      {/* Right: Pitch/Key, Volume, Lyrics, Queue, Devices, Tools & Fullscreen */}
      <div className="dock-right">
        {onChangePitch && (
          <div className="pitch-trigger-wrap" ref={pitchRef} style={{ position: "relative" }}>
            <button
              type="button"
              className={`pitch-badge-btn ${pitchActive || pitchOpen ? "active" : ""}`}
              onClick={() => setPitchOpen((v) => !v)}
              title="Pitch & Key Shifter (piano de 12 teclas y notación Camelot)"
            >
              <span>
                {pitchActive
                  ? `${semitoneToCamelot(pitchSemitones)} ${pitchSemitones > 0 ? "+" : ""}${pitchSemitones.toFixed(0)}`
                  : "Key"}
              </span>
            </button>
            {pitchOpen && (
              <PitchKeyPopover
                semitones={pitchSemitones}
                currentOnly={pitchCurrentOnly}
                onChange={onChangePitch}
                onClose={() => setPitchOpen(false)}
              />
            )}
          </div>
        )}

        <div className="volume-box">
          <button
            type="button"
            className="icon-btn"
            onClick={toggleMute}
            title={`Volumen: ${muted ? 0 : nowPlaying.volume_percent}%`}
          >
            {muted || nowPlaying.volume_percent === 0 ? (
              <VolumeX size={15} />
            ) : (
              <Volume2 size={15} />
            )}
          </button>
          <input
            type="range"
            className="range-slider"
            min={0}
            max={100}
            value={muted ? 0 : nowPlaying.volume_percent}
            title={`Volumen: ${muted ? 0 : nowPlaying.volume_percent}%`}
            style={{
              background: `linear-gradient(to right, var(--ink-primary) ${muted ? 0 : nowPlaying.volume_percent}%, rgba(255,255,255,0.16) ${muted ? 0 : nowPlaying.volume_percent}%)`,
            }}
            onChange={(e) => {
              const v = Number(e.target.value);
              setMuted(v === 0);
              onVolume(v);
            }}
          />
          <span className="volume-pct">{muted ? 0 : nowPlaying.volume_percent}%</span>
        </div>

        <button
          type="button"
          className={`icon-btn ${lyricsActive ? "active" : ""}`}
          onClick={onToggleLyrics}
          title="Letras sincronizadas (L)"
        >
          <Mic2 size={15} />
        </button>

        <button
          type="button"
          className={`icon-btn ${queueOpen ? "active" : ""}`}
          onClick={onToggleQueue}
          title="Cola de reproducción con deshacer Ctrl+Z (Q)"
        >
          <ListMusic size={15} />
        </button>

        <div className="sleep-timer-wrap" ref={toolsRef}>
          <button
            type="button"
            className={`icon-btn ${toolsOpen || hasActiveTool ? "active" : ""}`}
            onClick={() => setToolsOpen((o) => !o)}
            title="Herramientas: Salida, Velocidad, Sleep Timer, Loop A-B y Jam"
          >
            <SlidersHorizontal size={15} />
            {hasActiveTool && <span className="dock-tools-dot" />}
          </button>

          {toolsOpen && (
            <div className="dock-tools-popover">
              <div className="dock-tool-section">
                <div className="dock-tool-label">
                  <span>Motor & Salida</span>
                  <span style={{ color: "var(--accent)", fontFamily: "var(--font-mono)" }}>
                    {deviceShortLabel}
                  </span>
                </div>
                <div className="dock-chip-row">
                  <button
                    type="button"
                    className="dock-chip"
                    onClick={() => {
                      setToolsOpen(false);
                      onOpenDevices();
                    }}
                  >
                    <MonitorSpeaker size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    Salida de Audio
                  </button>
                  <button
                    type="button"
                    className="dock-chip"
                    onClick={() => {
                      setToolsOpen(false);
                      onOpenWallpaper();
                    }}
                  >
                    <Wallpaper size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    Fondos
                  </button>
                  {onOpenJam && (
                    <button
                      type="button"
                      className={`dock-chip ${jamActive ? "active" : ""}`}
                      onClick={() => {
                        setToolsOpen(false);
                        onOpenJam();
                      }}
                    >
                      <Radio size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                      {jamActive ? `Jam (${jamParticipantCount})` : "Abrir Jam"}
                    </button>
                  )}
                </div>
              </div>

              {supportsSpeed && (
                <div className="dock-tool-section">
                  <div className="dock-tool-label">
                    <span>
                      <Gauge size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                      Velocidad
                    </span>
                    <span>{playbackRate}x</span>
                  </div>
                  <div className="dock-chip-row">
                    {SPEED_OPTIONS.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        className={`dock-chip ${Math.abs(playbackRate - rate) < 0.01 ? "active" : ""}`}
                        onClick={() => {
                          setPlaybackRate(rate);
                          audioEngine.setPlaybackRate(rate);
                        }}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(supportsSpeed || isNativeMystify) && (
                <div className="dock-tool-section">
                  <div className="dock-tool-label">
                    <span>Bucle A-B</span>
                    <span>
                      {effectiveAbA !== null ? formatMs(effectiveAbA) : "—"} →{" "}
                      {effectiveAbB !== null ? formatMs(effectiveAbB) : "—"}
                    </span>
                  </div>
                  <div className="dock-chip-row">
                    <button
                      type="button"
                      className={`dock-chip ${effectiveAbA !== null ? "active" : ""}`}
                      onClick={() => {
                        if (isNativeMystify) {
                          void api.mystifySetAbRepeat("set_a").then(() => {
                            onShowToast?.(`Punto A marcado en ${formatMs(effectivePos)}`);
                          });
                        } else {
                          const cur = audioEngine.getProgressMs();
                          audioEngine.setLoopSegment(cur, loopSeg.bMs);
                          setLoopSeg({ aMs: cur, bMs: loopSeg.bMs });
                          onShowToast?.(`Punto A marcado en ${formatMs(cur)}`);
                        }
                      }}
                    >
                      Marcar A
                    </button>
                    <button
                      type="button"
                      className={`dock-chip ${effectiveAbB !== null ? "active" : ""}`}
                      onClick={() => {
                        if (isNativeMystify) {
                          void api.mystifySetAbRepeat("set_b").then(() => {
                            onShowToast?.("Bucle A-B nativo activado");
                          });
                        } else {
                          const cur = audioEngine.getProgressMs();
                          const a = loopSeg.aMs ?? 0;
                          if (cur <= a) {
                            onShowToast?.("El punto B debe ir después de A");
                            return;
                          }
                          audioEngine.setLoopSegment(a, cur);
                          setLoopSeg({ aMs: a, bMs: cur });
                          onShowToast?.(`Bucle A-B activo (${formatMs(a)}–${formatMs(cur)})`);
                        }
                      }}
                    >
                      Marcar B
                    </button>
                    {(effectiveAbA !== null || effectiveAbB !== null) && (
                      <button
                        type="button"
                        className="dock-chip danger"
                        onClick={() => {
                          if (isNativeMystify) {
                            void api.mystifySetAbRepeat("clear");
                          } else {
                            audioEngine.clearLoopSegment();
                            setLoopSeg({ aMs: null, bMs: null });
                          }
                        }}
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="dock-tool-section">
                <div className="dock-tool-label">
                  <span>
                    <Moon size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    Sleep Timer
                  </span>
                  <span>
                    {sleepTimerMode === "countdown"
                      ? formatTimer(sleepTimerRemainingSec)
                      : sleepTimerMode === "end_of_track"
                        ? "Fin de pista"
                        : "Apagado"}
                  </span>
                </div>
                <div className="dock-chip-row">
                  {[15, 30, 45, 60].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className="dock-chip"
                      onClick={() => {
                        onSetSleepTimer("countdown", mins);
                        setToolsOpen(false);
                      }}
                    >
                      {mins}m
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`dock-chip ${sleepTimerMode === "end_of_track" ? "active" : ""}`}
                    onClick={() => {
                      onSetSleepTimer("end_of_track");
                      setToolsOpen(false);
                    }}
                  >
                    Fin pista
                  </button>
                  {sleepTimerMode !== "off" && (
                    <button
                      type="button"
                      className="dock-chip danger"
                      onClick={() => {
                        onSetSleepTimer("off");
                        setToolsOpen(false);
                      }}
                    >
                      Cancelar
                    </button>
                  )}
                </div>
              </div>

              <div className="dock-tool-section" style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--ink-muted)" }}>
                  {soloistStatus?.paired ? <Radio size={11} /> : <Cpu size={11} />}
                  <span>{nowPlaying.device_name || deviceShortLabel}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onOpenFullscreen}
          title="Pantalla completa (F11 / F)"
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </footer>
  );
};

export const PlayerDock = React.memo(PlayerDockInner);
