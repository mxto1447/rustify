import React, { useEffect, useState } from "react";
import { Info, RotateCcw, Save, Sliders, X } from "lucide-react";
import { api } from "../api";
import { audioEngine, EQ_FREQUENCIES, EQ_PRESETS } from "../audioEngine";
import type { EqProfile } from "../types";

interface Props {
  eqEnabled: boolean;
  eqPreset: string;
  eqBands: number[];
  visualizerStyle: "bars" | "wave" | "halo" | "off";
  activeSource?: string;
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
  activeSource = "none",
  onChangeEq,
  onChangeVisualizer,
}) => {
  const [customProfiles, setCustomProfiles] = useState<EqProfile[]>([]);
  const [profileName, setProfileName] = useState("");
  const [playbackRate, setPlaybackRate] = useState(() => audioEngine.getPlaybackRate());
  const [preampDb, setPreampDb] = useState(() => audioEngine.getPreampDb());

  useEffect(() => {
    void api.listEqProfiles().then(setCustomProfiles).catch(() => {});
  }, []);

  const handleSaveProfile = async () => {
    const clean = profileName.trim();
    if (!clean) return;
    const profile: EqProfile = { name: clean, bands: [...eqBands] };
    await api.saveEqProfile(profile);
    setProfileName("");
    const updated = await api.listEqProfiles().catch(() => []);
    setCustomProfiles(updated);
    onChangeEq(true, clean, [...eqBands]);
  };

  const handleDeleteProfile = async (name: string) => {
    await api.deleteEqProfile(name);
    const updated = await api.listEqProfiles().catch(() => []);
    setCustomProfiles(updated);
  };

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

      {/* Scope Info Banner */}
      <div className="glass-panel eq-scope-banner" style={{ marginBottom: 16 }}>
        <Info size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
        <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", lineHeight: 1.45 }}>
          {activeSource === "local" || activeSource === "youtube" ? (
            <span>
              <strong style={{ color: "var(--ink-primary)" }}>Procesamiento en vivo activo:</strong>{" "}
              el ecualizador Web Audio de 10 bandas, preamplificador y velocidad están actuando directamente sobre el audio de{" "}
              {activeSource === "youtube" ? "YouTube Music" : "tu música local"}.
            </span>
          ) : (
            <span>
              <strong style={{ color: "var(--ink-primary)" }}>Alcance del ecualizador:</strong>{" "}
              las 10 bandas, el preamplificador y la velocidad procesan en tiempo real pistas de{" "}
              <strong>YouTube Music</strong> y <strong>Música Local</strong>. Con Spotify Soloist el audio se envía en modo Bit-Perfect y se muestra el visualizador ambiental.
            </span>
          )}
        </div>
      </div>

      {/* Presets + Disk-Persisted Sonora EQ Profiles */}
      <div className="pill-tabs" style={{ flexWrap: "wrap" }}>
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
        {customProfiles.map((prof) => (
          <span
            key={prof.name}
            style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
          >
            <button
              type="button"
              className={`pill-tab ${eqPreset === prof.name ? "active" : ""}`}
              onClick={() => onChangeEq(true, prof.name, [...prof.bands])}
            >
              {prof.name}
            </button>
            <button
              type="button"
              className="icon-btn"
              title={`Eliminar perfil ${prof.name}`}
              onClick={() => void handleDeleteProfile(prof.name)}
              style={{ width: 22, height: 22 }}
            >
              <X size={12} />
            </button>
          </span>
        ))}
      </div>

      <div className="glass-panel" style={{ marginBottom: 16, display: "flex", gap: 8, alignItems: "center" }}>
        <input
          type="text"
          className="text-input"
          value={profileName}
          onChange={(e) => setProfileName(e.target.value)}
          placeholder="Nombre de perfil personalizado (guardado en disco)..."
          style={{ flex: 1 }}
        />
        <button
          type="button"
          className="glass-btn primary"
          disabled={!profileName.trim()}
          onClick={() => void handleSaveProfile()}
        >
          <Save size={14} />
          Guardar perfil
        </button>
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

      {/* Playback Speed & Preamp Gain (Sonora audio controls for Local & YouTube Music) */}
      <div className="glass-panel" style={{ marginBottom: 22 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>Velocidad y Normalización</div>
            <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
              Ajusta la velocidad de reproducción y ganancia previa para pistas locales y YouTube Music.
            </div>
          </div>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--accent)" }}>
            {playbackRate.toFixed(2)}x · {preampDb > 0 ? `+${preampDb.toFixed(1)}` : preampDb.toFixed(1)} dB
          </span>
        </div>

        <div className="pill-tabs" style={{ marginBottom: 14 }}>
          {[0.75, 0.9, 1.0, 1.1, 1.25, 1.5].map((rate) => (
            <button
              key={rate}
              type="button"
              className={`pill-tab ${Math.abs(playbackRate - rate) < 0.01 ? "active" : ""}`}
              onClick={() => {
                setPlaybackRate(rate);
                audioEngine.setPlaybackRate(rate);
              }}
            >
              {rate}x
            </button>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 12.5, color: "var(--ink-secondary)", minWidth: 96 }}>
            Preamplificador
          </span>
          <input
            type="range"
            className="range-slider"
            min={-12}
            max={6}
            step={0.5}
            value={preampDb}
            onChange={(e) => {
              const db = Number(e.target.value);
              setPreampDb(db);
              audioEngine.setPreampDb(db);
            }}
            style={{ flex: 1 }}
          />
          <button
            type="button"
            className="glass-btn"
            onClick={() => {
              setPreampDb(0);
              setPlaybackRate(1);
              audioEngine.setPreampDb(0);
              audioEngine.setPlaybackRate(1);
            }}
          >
            0 dB / 1x
          </button>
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
