import React from "react";
import { Music2, RotateCcw } from "lucide-react";

interface Props {
  semitones: number;
  currentOnly: boolean;
  onChange: (semitones: number, currentOnly: boolean) => void;
  onClose?: () => void;
}

const KEYS: { semi: number; note: string; camelot: string; black?: boolean }[] = [
  { semi: 0, note: "C", camelot: "8B" },
  { semi: 1, note: "C#", camelot: "3B", black: true },
  { semi: 2, note: "D", camelot: "10B" },
  { semi: 3, note: "D#", camelot: "5B", black: true },
  { semi: 4, note: "E", camelot: "12B" },
  { semi: 5, note: "F", camelot: "7B" },
  { semi: 6, note: "F#", camelot: "2B", black: true },
  { semi: 7, note: "G", camelot: "9B" },
  { semi: 8, note: "G#", camelot: "4B", black: true },
  { semi: 9, note: "A", camelot: "11B" },
  { semi: 10, note: "A#", camelot: "6B", black: true },
  { semi: 11, note: "B", camelot: "1B" },
];

export function semitoneToCamelot(semi: number): string {
  const norm = ((Math.round(semi) % 12) + 12) % 12;
  return KEYS[norm]?.camelot ?? "8B";
}

export const PitchKeyPopover: React.FC<Props> = ({
  semitones,
  currentOnly,
  onChange,
}) => {
  const rounded = Math.round(semitones);
  const activeKeyMod = ((rounded % 12) + 12) % 12;
  const activeKey = KEYS[activeKeyMod] ?? KEYS[0];

  const handleKeyClick = (targetMod: number) => {
    // Pick nearest shift in [-6, +6] relative to 0
    const delta = targetMod <= 6 ? targetMod : targetMod - 12;
    onChange(delta, currentOnly);
  };

  return (
    <div className="pitch-popover" onClick={(e) => e.stopPropagation()}>
      <div className="pitch-popover-head">
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <Music2 size={14} color="var(--accent)" />
          <span className="pitch-popover-title">Pitch & Key Shifter</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className="camelot-pill">{activeKey.camelot}</span>
          <span className="pitch-semi-readout">
            {semitones > 0 ? `+${semitones.toFixed(1)}` : semitones.toFixed(1)} st
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 24, height: 24 }}
            onClick={() => onChange(0, currentOnly)}
            title="Restablecer a 0 semitonos"
          >
            <RotateCcw size={12} />
          </button>
        </div>
      </div>

      <div className="pitch-piano">
        {KEYS.map((k) => {
          const isActive = activeKeyMod === k.semi && Math.abs(semitones) > 0.05;
          const isRoot = k.semi === 0 && Math.abs(semitones) <= 0.05;
          return (
            <button
              key={k.note}
              type="button"
              className={`piano-key ${k.black ? "black" : "white"} ${isActive || isRoot ? "active" : ""}`}
              onClick={() => handleKeyClick(k.semi)}
              title={`${k.note} · Camelot ${k.camelot}`}
            >
              <span className="piano-key-note">{k.note}</span>
              <span className="piano-key-cam">{k.camelot}</span>
            </button>
          );
        })}
      </div>

      <div className="pitch-slider-row">
        <span>-12</span>
        <input
          type="range"
          min={-12}
          max={12}
          step={0.5}
          value={semitones}
          onChange={(e) => onChange(Number(e.target.value), currentOnly)}
          aria-label="Cambio de tono en semitonos"
        />
        <span>+12</span>
      </div>

      <div className="pitch-quick-row">
        {[-5, -2, -1, 0, 1, 2, 5].map((st) => (
          <button
            key={st}
            type="button"
            className={`pitch-chip ${Math.abs(semitones - st) < 0.05 ? "active" : ""}`}
            onClick={() => onChange(st, currentOnly)}
          >
            {st > 0 ? `+${st}` : st}
          </button>
        ))}
      </div>

      <label className="pitch-toggle-row">
        <input
          type="checkbox"
          checked={currentOnly}
          onChange={(e) => onChange(semitones, e.target.checked)}
        />
        <span>Restablecer automáticamente en la siguiente canción</span>
      </label>
    </div>
  );
};
