import React, { useEffect, useRef } from "react";
import { Mic2, Music2 } from "lucide-react";
import { usePlaybackProgress } from "../playbackProgressStore";
import type { LyricsResponse, TrackInfo } from "../types";

interface Props {
  track: TrackInfo | null;
  lyrics: LyricsResponse | null;
  loading: boolean;
  romanizationEnabled: boolean;
  onToggleRomanization: () => void;
  onSeek: (ms: number) => void;
}

export const LyricsView: React.FC<Props> = ({
  track,
  lyrics,
  loading,
  romanizationEnabled,
  onToggleRomanization,
  onSeek,
}) => {
  const progressMs = usePlaybackProgress();
  const activeRef = useRef<HTMLDivElement | null>(null);

  const activeIdx = (() => {
    if (!lyrics || !lyrics.synced || lyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (lyrics.lines[i].time_ms <= progressMs + 280) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  })();

  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [activeIdx]);

  if (!track) {
    return (
      <div className="now-stage">
        <div className="glass-panel" style={{ textAlign: "center", padding: 40, maxWidth: 440 }}>
          <Mic2 size={34} color="var(--ink-muted)" style={{ marginBottom: 12 }} />
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>
            Letras sincronizadas
          </div>
          <div style={{ fontSize: 13.5, color: "var(--ink-secondary)" }}>
            Reproduce una canción en Spotify o en tu biblioteca local para ver su letra en tiempo real (LRCLIB).
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">
            {lyrics?.synced
              ? `Sincronizada${lyrics.word_synced ? " (Palabra a palabra)" : ""} · ${lyrics.source || "LRCLIB"}`
              : `Letra · ${lyrics?.source || "LRCLIB"}`}
          </div>
          <h2 className="view-title">{track.title}</h2>
          <p className="view-subtitle">{track.artist}</p>
        </div>
        <button
          type="button"
          className={`glass-btn ${romanizationEnabled ? "primary" : ""}`}
          onClick={onToggleRomanization}
          title="Mostrar/ocultar romanización (japonés, coreano, cirílico)"
        >
          Aa / ローマ字
        </button>
      </div>

      {loading && (
        <div style={{ color: "var(--ink-secondary)", padding: 24, textAlign: "center" }}>
          Buscando letra sincronizada...
        </div>
      )}

      {!loading && lyrics?.instrumental && (
        <div className="glass-panel" style={{ textAlign: "center", padding: 42 }}>
          <Music2 size={32} color="var(--accent)" style={{ marginBottom: 10 }} />
          <div style={{ fontSize: 16, fontWeight: 600 }}>Pista instrumental</div>
        </div>
      )}

      {!loading && lyrics?.synced && lyrics.lines.length > 0 && (
        <div className="lyrics-container">
          {lyrics.lines.map((line, i) => {
            const isCurrent = i === activeIdx;
            const isPast = i < activeIdx;
            return (
              <div
                key={`${line.time_ms}-${i}`}
                ref={isCurrent ? activeRef : undefined}
                className={`lyric-line ${isCurrent ? "current" : isPast ? "past" : ""}`}
                onClick={() => onSeek(line.time_ms)}
                title="Clic para saltar a esta línea"
              >
                <div>
                  {lyrics.word_synced && line.words && line.words.length > 0 ? (
                    line.words.map((w, wi) => (
                      <span
                        key={`${w.start_ms}-${wi}`}
                        className={`lyric-word ${
                          isCurrent && progressMs + 120 >= w.start_ms ? "sung" : ""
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
        </div>
      )}

      {!loading && !lyrics?.synced && lyrics?.plain_lyrics && (
        <div
          className="lyrics-container"
          style={{ whiteSpace: "pre-wrap", fontSize: 20, lineHeight: 1.7, color: "rgba(244,246,250,0.85)" }}
        >
          {lyrics.plain_lyrics}
        </div>
      )}

      {!loading && !lyrics?.instrumental && !lyrics?.synced && !lyrics?.plain_lyrics && (
        <div className="glass-panel" style={{ textAlign: "center", padding: 36 }}>
          <div style={{ color: "var(--ink-secondary)", fontSize: 14 }}>
            No se encontró letra disponible para "{track.title}".
          </div>
        </div>
      )}
    </div>
  );
};
