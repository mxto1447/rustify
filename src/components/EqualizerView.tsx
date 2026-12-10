import React from "react";
import { RotateCcw, Sliders } from "lucide-react";
import { EQ_FREQUENCIES, EQ_PRESETS } from "../audioEngine";

interface Props {
  eqEnabled: boolean;
  eqPreset: string;
  eqBands: number[];
  visualizerStyle: "bars" | "wave" | "halo" | "off";
  onChangeEq: (enabled: boolean, preset: string, bands: number[]) => void;
  onChangeVisualizer: (style: "bars" | "wave" | "halo" | "off") => void;
}

function formatHz(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

const EqualizerViewInner: React.FC<Props> = ({
  eqEnabled,
  eqPreset,
  eqBands,
  visualizerStyle,
  onChangeEq,
  onChangeVisualizer,
}) => {
  const applyPreset = (name: string) => {
    const presetBands = EQ_PRESETS[name];
    if (presetBands) {
      onChangeEq(true, name, [...presetBands]);
    }
  };

  const updateBand = (index: number, val: number) => {
    const next = [...eqBands];
    next[index] = val;
    onChangeEq(true, "Personalizado", next);
  };

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Audio & Visualización</div>
          <h2 className="view-title">Ecualizador de 10 Bandas</h2>
          <p className="view-subtitle">
            Ecualizador paramétrico Web Audio para pistas locales y estilos de visualizador ambiental.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            className="glass-btn"
            onClick={() => onChangeEq(eqEnabled, "Flat", new Array(10).fill(0))}
          >
            <RotateCcw size={14} />
            Reiniciar
          </button>
          <button
            type="button"
            className={`glass-btn ${eqEnabled ? "primary" : ""}`}
            onClick={() => onChangeEq(!eqEnabled, eqPreset, eqBands)}
          >
            <Sliders size={14} />
            {eqEnabled ? "EQ Activado" : "EQ Desactivado"}
          </button>
        </div>
      </div>

      {/* Presets */}
      <div className="pill-tabs">
        {Object.keys(EQ_PRESETS).map((name) => (
          <button
            key={name}
            type="button"
            className={`pill-tab ${eqPreset === name ? "active" : ""}`}
            onClick={() => applyPreset(name)}
          >
            {name}
          </button>
        ))}
      </div>

      {/* 10-band sliders */}
      <div className="glass-panel" style={{ marginBottom: 22 }}>
        <div className="eq-sliders-row">
          {EQ_FREQUENCIES.map((hz, i) => {
            const val = eqBands[i] ?? 0;
            return (
              <div key={hz} className="eq-band-col">
                <span className="eq-db">
                  {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
                </span>
                <div className="eq-vertical-wrap">
                  <input
                    type="range"
                    className="eq-vertical"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={val}
                    onChange={(e) => updateBand(i, Number(e.target.value))}
                  />
                </div>
                <span className="eq-hz">{formatHz(hz)}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Visualizer style */}
      <div className="glass-panel">
        <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>
          Estilo de visualizador suave
        </div>
        <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginBottom: 14 }}>
          Elige cómo se muestra el visualizador en la pantalla principal.
        </div>
        <div className="pill-tabs" style={{ marginBottom: 0 }}>
          {(
            [
              ["bars", "Barras Glass"],
              ["halo", "Simétrico Halo"],
              ["wave", "Onda Fluida"],
              ["off", "Oculto (Ultra Minimal)"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`pill-tab ${visualizerStyle === id ? "active" : ""}`}
              onClick={() => onChangeVisualizer(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export const EqualizerView = React.memo(EqualizerViewInner);
