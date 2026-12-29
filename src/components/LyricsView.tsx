import React, { useEffect, useRef, useState } from "react";
import { Languages, Loader2, Mic2, Music2 } from "lucide-react";
import { api } from "../api";
import { usePlaybackProgress } from "../playbackProgressStore";
import type { LyricsResponse, TrackInfo } from "../types";

interface Props {
  track: TrackInfo | null;
  lyrics: LyricsResponse | null;
  loading: boolean;
  romanizationEnabled: boolean;
  translateLang?: string;
  offsetMs: number;
  fontScale: number;
  onChangeOffset: (ms: number) => void;
  onChangeFontScale: (scale: number) => void;
  onToggleRomanization: () => void;
  onChangeTranslateLang?: (lang: string) => void;
  onSeek: (ms: number) => void;
}

export const LyricsView: React.FC<Props> = ({
  track,
  lyrics,
  loading,
  romanizationEnabled,
  translateLang = "",
  offsetMs,
  fontScale,
  onChangeOffset,
  onChangeFontScale,
  onToggleRomanization,
  onChangeTranslateLang,
  onSeek,
}) => {
  const progressMs = usePlaybackProgress();
  const activeRef = useRef<HTMLDivElement | null>(null);
  const syncedMs = progressMs + offsetMs;
  const [translatedLines, setTranslatedLines] = useState<string[] | null>(null);
  const [translating, setTranslating] = useState(false);

  useEffect(() => {
    if (!translateLang || !lyrics?.synced || lyrics.lines.length === 0) {
      setTranslatedLines(null);
      return;
    }
    let cancelled = false;
    setTranslating(true);
    void api
      .translateLyrics(
        lyrics.lines.map((l) => l.text || ""),
        translateLang
      )
      .then((res) => {
        if (!cancelled) setTranslatedLines(res);
      })
      .catch(() => {
        if (!cancelled) setTranslatedLines(null);
      })
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [translateLang, lyrics?.track_name, lyrics?.artist_name, lyrics?.lines.length]);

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
            Reproduce una canción en Spotify, YouTube Music o tu biblioteca local para ver su letra en tiempo real.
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
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className="glass-btn"
            onClick={() => onChangeOffset(Math.max(-5000, offsetMs - 250))}
            title="Adelantar letra -0.25s"
          >
            -0.25s
          </button>
          <button
            type="button"
            className="glass-btn"
            onClick={() => onChangeOffset(0)}
            title="Restablecer sincronización de letra"
            style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}
          >
            {offsetMs >= 0 ? `+${(offsetMs / 1000).toFixed(2)}s` : `${(offsetMs / 1000).toFixed(2)}s`}
          </button>
          <button
            type="button"
            className="glass-btn"
            onClick={() => onChangeOffset(Math.min(5000, offsetMs + 250))}
            title="Retrasar letra +0.25s"
          >
            +0.25s
          </button>
          <button
            type="button"
            className="glass-btn"
            onClick={() => onChangeFontScale(Math.max(0.85, Number((fontScale - 0.1).toFixed(2))))}
            title="Reducir tamaño de letra"
          >
            A-
          </button>
          <button
            type="button"
            className="glass-btn"
            onClick={() => onChangeFontScale(Math.min(1.35, Number((fontScale + 0.1).toFixed(2))))}
            title="Aumentar tamaño de letra"
          >
            A+
          </button>
          <button
            type="button"
            className={`glass-btn ${romanizationEnabled ? "primary" : ""}`}
            onClick={onToggleRomanization}
            title="Mostrar/ocultar romanización (japonés, coreano, cirílico)"
          >
            Aa / ローマ字
          </button>
          {onChangeTranslateLang && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              {translating ? <Loader2 size={13} className="spin" /> : <Languages size={13} />}
              <select
                className="text-input"
                value={translateLang}
                onChange={(e) => onChangeTranslateLang(e.target.value)}
                style={{ padding: "5px 8px", fontSize: 12, width: "auto" }}
                title="Traducir letra en tiempo real (Google / Ollama IA)"
              >
                <option value="">Sin traducción</option>
                <option value="es">Traducir → ES</option>
                <option value="en">Traducir → EN</option>
                <option value="pt">Traducir → PT</option>
                <option value="fr">Traducir → FR</option>
                <option value="ja">Traducir → JA</option>
              </select>
            </label>
          )}
        </div>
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
        <div className="mystify-lyrics-canvas">
          <div className="lyrics-container" style={{ fontSize: `${fontScale}em` }}>
            {lyrics.lines.map((line, i) => {
              const isCurrent = i === activeIdx;
              const isPast = i < activeIdx;
              const nextLine = lyrics.lines[i + 1];
              const gapAfterMs =
                nextLine && nextLine.time_ms > (line.end_ms ?? line.time_ms) + 5500
                  ? nextLine.time_ms - (line.end_ms ?? line.time_ms)
                  : 0;
              const inInstrumentalGap =
                isCurrent &&
                gapAfterMs > 0 &&
                syncedMs > (line.end_ms ?? line.time_ms + 3200);

              return (
                <React.Fragment key={`${line.time_ms}-${i}`}>
                  <div
                    ref={isCurrent ? activeRef : undefined}
                    className={`lyric-line ${isCurrent ? "current" : isPast ? "past" : ""} ${line.is_background ? "backing-vocal" : ""}`}
                    onClick={() => onSeek(Math.max(0, line.time_ms - offsetMs))}
                    title="Clic para saltar a esta línea"
                  >
                    <div className="lyric-lead-text">
                      {lyrics.word_synced && line.words && line.words.length > 0 ? (
                        line.words.map((w, wi) => {
                          const sung = isPast || (isCurrent && syncedMs + 80 >= w.start_ms);
                          const activeWord =
                            isCurrent && syncedMs + 80 >= w.start_ms && syncedMs <= w.end_ms + 120;
                          return (
                            <span
                              key={`${w.start_ms}-${wi}`}
                              className={`lyric-word ${sung ? "sung" : ""} ${activeWord ? "active-word" : ""}`}
                            >
                              {w.text}
                            </span>
                          );
                        })
                      ) : (
                        line.text || "♪"
                      )}
                    </div>
                    {line.background_text && (
                      <div className="lyric-backing-text">({line.background_text})</div>
                    )}
                    {romanizationEnabled && line.romanized && (
                      <div className="lyric-romanized">{line.romanized}</div>
                    )}
                    {translatedLines &&
                      translatedLines[i] &&
                      translatedLines[i].toLowerCase() !== (line.text || "").toLowerCase() && (
                        <div
                          className="lyric-romanized"
                          style={{ color: "var(--accent)", opacity: isCurrent ? 0.94 : 0.65 }}
                        >
                          {translatedLines[i]}
                        </div>
                      )}
                  </div>
                  {gapAfterMs > 0 && (
                    <div className={`mystify-instrumental-dots ${inInstrumentalGap ? "active" : ""}`}>
                      <span />
                      <span />
                      <span />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}

      {!loading && !lyrics?.synced && lyrics?.plain_lyrics && (
        <div
          className="lyrics-container"
          style={{
            whiteSpace: "pre-wrap",
            fontSize: Math.round(20 * fontScale),
            lineHeight: 1.7,
            color: "rgba(244,246,250,0.85)",
          }}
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
