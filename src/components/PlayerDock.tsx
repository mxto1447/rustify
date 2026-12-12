import React, { useState } from "react";
import {
  Cpu,
  FolderPlus,
  Gauge,
  Heart,
  ListMusic,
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
  Volume2,
  VolumeX,
  Wallpaper,
} from "lucide-react";
import { formatMs } from "../api";
import { audioEngine } from "../audioEngine";
import { usePlaybackProgress } from "../playbackProgressStore";
import type { NowPlayingState, SoloistStatus, TrackInfo } from "../types";

interface Props {
  nowPlaying: NowPlayingState;
  lyricsActive: boolean;
  queueOpen: boolean;
  spotifyConnected: boolean;
  soloistStatus: SoloistStatus | null;
  builtinReady: boolean;
  ytmFavoriteIds: Set<string>;
  ytmRadioActive: boolean;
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
  onOpenNowPlaying: () => void;
  onOpenFullscreen: () => void;
}

const SPEED_OPTIONS = [0.75, 0.9, 1.0, 1.1, 1.25, 1.5];

const PlayerDockInner: React.FC<Props> = ({
  nowPlaying,
  lyricsActive,
  queueOpen,
  spotifyConnected,
  soloistStatus,
  builtinReady,
  ytmFavoriteIds,
  ytmRadioActive,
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
  onOpenNowPlaying,
  onOpenFullscreen,
}) => {
  const displayProgressMs = usePlaybackProgress();
  const [draggingPos, setDraggingPos] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [prevVol, setPrevVol] = useState(80);
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(() => audioEngine.getPlaybackRate());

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
    nowPlaying.source === "youtube"
      ? "YT Music"
      : soloistStatus?.paired
        ? soloistStatus.stream_quality?.includes("FLAC")
          ? "Soloist FLAC"
          : "Soloist"
        : builtinReady
          ? "Rust 320k"
          : nowPlaying.source === "local"
            ? "Local"
            : null;

  return (
    <footer className="player-bar">
      {/* Left: Active Track */}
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
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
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
                : "Reproduce música local o conecta Spotify"}
          </div>
        </div>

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

      {/* Center: Single Unified Transport & Scrubber */}
      <div className="dock-center">
        <div className="transport-row">
          <button
            type="button"
            className={`icon-btn ${nowPlaying.shuffle ? "active" : ""}`}
            onClick={onToggleShuffle}
            title="Aleatorio"
          >
            <Shuffle size={14} />
          </button>
          <button type="button" className="icon-btn" onClick={onPrev} title="Anterior">
            <SkipBack size={17} fill="currentColor" />
          </button>
          <button
            type="button"
            className="play-fab"
            onClick={onTogglePlay}
            title={nowPlaying.is_playing ? "Pausar (Espacio)" : "Reproducir (Espacio)"}
          >
            {nowPlaying.is_playing ? (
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
          <input
            type="range"
            className="range-slider"
            min={0}
            max={duration}
            value={effectivePos}
            style={{
              background: `linear-gradient(to right, var(--ink-primary) ${pct}%, rgba(255,255,255,0.16) ${pct}%)`,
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
          <span className="time-code">
            {formatMs(nowPlaying.duration_ms || track?.duration_ms || 0)}
          </span>
        </div>
      </div>

      {/* Right: Speed, Engine Badge, Sleep Timer, Lyrics, Queue, Devices, Wallpaper, Volume, Fullscreen */}
      <div className="dock-right">
        {supportsSpeed && (
          <div className="sleep-timer-wrap">
            <button
              type="button"
              className={`speed-pill-btn ${Math.abs(playbackRate - 1) > 0.01 ? "active" : ""}`}
              onClick={() => {
                setSpeedMenuOpen((o) => !o);
                setSleepMenuOpen(false);
              }}
              title="Velocidad de reproducción"
            >
              <Gauge size={11} />
              <span>{playbackRate}x</span>
            </button>
            {speedMenuOpen && (
              <div className="sleep-timer-popover">
                <div className="sleep-timer-title">Velocidad</div>
                {SPEED_OPTIONS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    className={`sleep-timer-item ${Math.abs(playbackRate - rate) < 0.01 ? "active" : ""}`}
                    onClick={() => {
                      setPlaybackRate(rate);
                      audioEngine.setPlaybackRate(rate);
                      setSpeedMenuOpen(false);
                    }}
                  >
                    {rate}x {rate === 1 ? "(Normal)" : ""}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {deviceShortLabel && (
          <button
            type="button"
            className="dock-engine-badge"
            onClick={onOpenDevices}
            title={nowPlaying.device_name || "Dispositivo de salida"}
          >
            {soloistStatus?.paired ? <Radio size={11} /> : <Cpu size={11} />}
            <span>{deviceShortLabel}</span>
          </button>
        )}

        <div className="sleep-timer-wrap">
          <button
            type="button"
            className={`icon-btn ${sleepTimerMode !== "off" ? "active" : ""}`}
            onClick={() => {
              setSleepMenuOpen((o) => !o);
              setSpeedMenuOpen(false);
            }}
            title="Temporizador de apagado (Sleep Timer)"
          >
            <Moon size={15} />
            {sleepTimerMode === "countdown" && (
              <span className="sleep-timer-badge">{formatTimer(sleepTimerRemainingSec)}</span>
            )}
            {sleepTimerMode === "end_of_track" && (
              <span className="sleep-timer-badge">Fin</span>
            )}
          </button>
          {sleepMenuOpen && (
            <div className="sleep-timer-popover">
              <div className="sleep-timer-title">Temporizador de apagado</div>
              {[15, 30, 45, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  className="sleep-timer-item"
                  onClick={() => {
                    onSetSleepTimer("countdown", mins);
                    setSleepMenuOpen(false);
                  }}
                >
                  {mins} minutos
                </button>
              ))}
              <button
                type="button"
                className={`sleep-timer-item ${sleepTimerMode === "end_of_track" ? "active" : ""}`}
                onClick={() => {
                  onSetSleepTimer("end_of_track");
                  setSleepMenuOpen(false);
                }}
              >
                Al terminar pista actual
              </button>
              {sleepTimerMode !== "off" && (
                <button
                  type="button"
                  className="sleep-timer-item danger"
                  onClick={() => {
                    onSetSleepTimer("off");
                    setSleepMenuOpen(false);
                  }}
                >
                  Cancelar temporizador
                </button>
              )}
            </div>
          )}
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
          title="Cola de reproducción (Q)"
        >
          <ListMusic size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onOpenDevices}
          title="Dispositivos Spotify Connect"
        >
          <MonitorSpeaker size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onOpenWallpaper}
          title="Fondo de Wallpaper Engine (W)"
        >
          <Wallpaper size={15} />
        </button>

        <div className="volume-box">
          <button type="button" className="icon-btn" onClick={toggleMute} title="Silenciar">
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
            style={{
              background: `linear-gradient(to right, var(--ink-primary) ${muted ? 0 : nowPlaying.volume_percent}%, rgba(255,255,255,0.16) ${muted ? 0 : nowPlaying.volume_percent}%)`,
            }}
            onChange={(e) => {
              const v = Number(e.target.value);
              setMuted(v === 0);
              onVolume(v);
            }}
          />
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onOpenFullscreen}
          title="Pantalla completa estilo Apple Music (F)"
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </footer>
  );
};

export const PlayerDock = React.memo(PlayerDockInner);
