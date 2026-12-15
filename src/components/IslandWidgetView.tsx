import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Maximize2,
  Minus,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { isTauriRuntime } from "../api";
import { usePlaybackProgress } from "../playbackProgressStore";
import type { LyricsResponse, NowPlayingState } from "../types";

interface Props {
  nowPlaying: NowPlayingState;
  lyrics: LyricsResponse | null;
  lyricsOffsetMs: number;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSwitchToMini: () => void;
  onExitIsland: () => void;
}

export const IslandWidgetView: React.FC<Props> = ({
  nowPlaying,
  lyrics,
  lyricsOffsetMs,
  onTogglePlay,
  onPrev,
  onNext,
  onSwitchToMini,
  onExitIsland,
}) => {
  const progressMs = usePlaybackProgress();
  const track = nowPlaying.track;
  const syncedMs = progressMs + lyricsOffsetMs;

  const activeLyric = (() => {
    if (!lyrics?.synced || lyrics.lines.length === 0) return null;
    let cur: string | null = null;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (lyrics.lines[i].time_ms <= syncedMs + 260) {
        cur = lyrics.lines[i].text || "♪";
      } else {
        break;
      }
    }
    return cur;
  })();

  const subtitle = activeLyric || (track ? track.artist || track.album : "Rustify v2");

  return (
    <div className="island-shell" data-tauri-drag-region>
      <div className="island-art" data-tauri-drag-region>
        {track?.cover_url ? (
          <img src={track.cover_url} alt={track.title} />
        ) : (
          <Music2 size={20} color="var(--accent)" />
        )}
      </div>

      <div className="island-meta" data-tauri-drag-region>
        <div className="island-title" data-tauri-drag-region>
          {track ? track.title : "Sin reproducción"}
        </div>
        <div className="island-lyric" data-tauri-drag-region>
          {subtitle}
        </div>
      </div>

      <div className="island-actions">
        <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} onClick={onPrev} title="Anterior">
          <SkipBack size={13} fill="currentColor" />
        </button>
        <button
          type="button"
          className="play-fab"
          style={{ width: 32, height: 32 }}
          onClick={onTogglePlay}
          title={nowPlaying.is_playing ? "Pausar" : "Reproducir"}
        >
          {nowPlaying.is_playing ? (
            <Pause size={14} fill="currentColor" />
          ) : (
            <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
          )}
        </button>
        <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} onClick={onNext} title="Siguiente">
          <SkipForward size={13} fill="currentColor" />
        </button>
        <button
          type="button"
          className="win-btn"
          style={{ width: 26, height: 26 }}
          onClick={onSwitchToMini}
          title="Cambiar a Mini-Reproductor"
        >
          <PictureInPicture2 size={12} />
        </button>
        <button
          type="button"
          className="win-btn"
          style={{ width: 26, height: 26 }}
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
          style={{ width: 26, height: 26 }}
          onClick={onExitIsland}
          title="Restaurar ventana"
        >
          <Maximize2 size={12} />
        </button>
      </div>
    </div>
  );
};
