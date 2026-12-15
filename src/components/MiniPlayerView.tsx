import React, { useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Maximize2,
  Minus,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatMs, isTauriRuntime } from "../api";
import rustifyIcon from "../assets/rustify-icon.png";
import { usePlaybackProgress } from "../playbackProgressStore";
import type { NowPlayingState } from "../types";

interface Props {
  nowPlaying: NowPlayingState;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onVolume: (percent: number) => void;
  onSwitchToIsland?: () => void;
  onExitMini: () => void;
}

export const MiniPlayerView: React.FC<Props> = ({
  nowPlaying,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolume,
  onSwitchToIsland,
  onExitMini,
}) => {
  const displayProgressMs = usePlaybackProgress();
  const [draggingPos, setDraggingPos] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [prevVol, setPrevVol] = useState(80);

  const track = nowPlaying.track;
  const duration = Math.max(nowPlaying.duration_ms || track?.duration_ms || 0, 1);
  const effectivePos = draggingPos ?? Math.min(displayProgressMs, duration);
  const pct = Math.min(100, Math.max(0, (effectivePos / duration) * 100));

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

  return (
    <div className="mini-player-shell">
      <div className="mini-player-topbar" data-tauri-drag-region>
        <div className="mini-player-brand" data-tauri-drag-region>
          <img src={rustifyIcon} alt="Rustify" />
          <span>Rustify Mini</span>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          {onSwitchToIsland && (
            <button
              type="button"
              className="win-btn"
              onClick={onSwitchToIsland}
              title="Cambiar a Widget Island compacto"
            >
              <Sparkles size={12} />
            </button>
          )}
          <button
            type="button"
            className="win-btn"
            onClick={() => {
              if (isTauriRuntime()) void getCurrentWindow().minimize();
            }}
            title="Minimizar"
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            className="win-btn"
            onClick={onExitMini}
            title="Volver a vista completa"
          >
            <Maximize2 size={12} />
          </button>
        </div>
      </div>

      <div className="mini-player-body">
        <div className="mini-player-art">
          {track?.cover_url ? (
            <img src={track.cover_url} alt={track.title} />
          ) : (
            <Music2 size={20} color="var(--ink-muted)" />
          )}
        </div>

        <div className="mini-player-info">
          <div className="mini-player-title">{track ? track.title : "Sin reproducción"}</div>
          <div className="mini-player-artist">
            {track ? track.artist || track.album : "Rustify"}
          </div>

          <div className="mini-player-controls">
            <button type="button" className="icon-btn" onClick={onPrev} title="Anterior">
              <SkipBack size={14} fill="currentColor" />
            </button>
            <button
              type="button"
              className="play-fab mini-play-fab"
              onClick={onTogglePlay}
              title={nowPlaying.is_playing ? "Pausar" : "Reproducir"}
            >
              {nowPlaying.is_playing ? (
                <Pause size={14} fill="currentColor" />
              ) : (
                <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
              )}
            </button>
            <button type="button" className="icon-btn" onClick={onNext} title="Siguiente">
              <SkipForward size={14} fill="currentColor" />
            </button>

            <div className="mini-player-vol">
              <button type="button" className="icon-btn" onClick={toggleMute} title="Silenciar">
                {muted || nowPlaying.volume_percent === 0 ? (
                  <VolumeX size={13} />
                ) : (
                  <Volume2 size={13} />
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
          </div>
        </div>
      </div>

      <div className="mini-player-progress">
        <span className="time-code">{formatMs(effectivePos)}</span>
        <input
          type="range"
          className="range-slider"
          min={0}
          max={duration}
          value={effectivePos}
          style={{
            background: `linear-gradient(to right, var(--accent) ${pct}%, rgba(255,255,255,0.14) ${pct}%)`,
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
        <span className="time-code">{formatMs(nowPlaying.duration_ms || track?.duration_ms || 0)}</span>
      </div>
    </div>
  );
};
