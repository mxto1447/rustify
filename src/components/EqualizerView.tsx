import React, { useEffect, useState } from "react";
import { Info, Plus, Repeat, RotateCcw, Save, Sliders, Speaker, Trash2, X } from "lucide-react";
import { api, formatMs } from "../api";
import { audioEngine, EQ_FREQUENCIES, EQ_PRESETS } from "../audioEngine";
import type { EqProfile, ParametricBand } from "../types";

interface Props {
  eqEnabled: boolean;
  eqPreset: string;
  eqBands: number[];
  parametricEqEnabled?: boolean;
  parametricBands?: ParametricBand[];
  visualizerStyle: "bars" | "wave" | "halo" | "off";
  activeSource?: string;
  crossfadeSecs: number;
  normalizeVolume: boolean;
  bassBoostDb: number;
  stereoPan: number;
  onChangeEq: (enabled: boolean, preset: string, bands: number[]) => void;
  onChangeParametricEq?: (enabled: boolean, bands: ParametricBand[]) => void;
  onChangeVisualizer: (style: "bars" | "wave" | "halo" | "off") => void;
  onUpdateAudioOptions: (patch: {
    crossfade_secs?: number;
    normalize_volume?: boolean;
    bass_boost_db?: number;
    stereo_pan?: number;
  }) => void;
}

function formatHz(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

const EqualizerViewInner: React.FC<Props> = ({
  eqEnabled,
  eqPreset,
  eqBands,
  parametricEqEnabled = false,
  parametricBands = [],
  visualizerStyle,
  activeSource = "none",
  crossfadeSecs,
  normalizeVolume,
  bassBoostDb,
  stereoPan,
  onChangeEq,
  onChangeParametricEq,
  onChangeVisualizer,
  onUpdateAudioOptions,
}) => {
  const [customProfiles, setCustomProfiles] = useState<EqProfile[]>([]);
  const [profileName, setProfileName] = useState("");
  const [playbackRate, setPlaybackRate] = useState(() => audioEngine.getPlaybackRate());
  const [preampDb, setPreampDb] = useState(() => audioEngine.getPreampDb());
  const [loopSeg, setLoopSeg] = useState(() => audioEngine.getLoopSegment());
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedSink, setSelectedSink] = useState(() => audioEngine.getOutputDeviceId());

  useEffect(() => {
    void api.listEqProfiles().then(setCustomProfiles).catch(() => {});
    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((list) => setAudioOutputs(list.filter((d) => d.kind === "audiooutput")))
        .catch(() => {});
    }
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

  const supportsDsp =
    activeSource === "local" ||
    activeSource === "youtube" ||
    activeSource === "subsonic" ||
    activeSource === "jellyfin" ||
    activeSource === "deezer" ||
    activeSource === "radio";

  const addParametricBand = () => {
    if (!onChangeParametricEq) return;
    const next: ParametricBand[] = [
      ...parametricBands,
      {
        id: `pb-${Date.now()}`,
        frequency: 1000,
        gain: 2.5,
        q: 1.4,
        filter_type: "peaking",
        enabled: true,
      },
    ];
    onChangeParametricEq(true, next);
  };

  const updateParametricBand = (id: string, patch: Partial<ParametricBand>) => {
    if (!onChangeParametricEq) return;
    onChangeParametricEq(
      parametricEqEnabled,
      parametricBands.map((b) => (b.id === id ? { ...b, ...patch } : b))
    );
  };

  const removeParametricBand = (id: string) => {
    if (!onChangeParametricEq) return;
    onChangeParametricEq(
      parametricEqEnabled,
      parametricBands.filter((b) => b.id !== id)
    );
  };

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Audio & DSP Sonora v2</div>
          <h2 className="view-title">Ecualizador de 10 Bandas y Estudio</h2>
          <p className="view-subtitle">
            EQ paramétrico, Crossfade de doble deck, Normalización, Bass Boost, Balance y Bucle A-B.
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
          {supportsDsp ? (
            <span>
              <strong style={{ color: "var(--ink-primary)" }}>Procesamiento en vivo activo:</strong>{" "}
              el EQ, Bass Boost, Normalización, Balance y Crossfade están actuando directamente sobre{" "}
              {activeSource === "youtube" ? "YouTube Music" : "tu música local"}.
            </span>
          ) : (
            <span>
              <strong style={{ color: "var(--ink-primary)" }}>Alcance del estudio DSP:</strong>{" "}
              los efectos Web Audio procesan en tiempo real pistas de <strong>YouTube Music</strong> y{" "}
              <strong>Música Local</strong>. Spotify Soloist se mantiene en Bit-Perfect.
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
          <span key={prof.name} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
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
                <span className="eq-db">{val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}</span>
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

      {/* Sonora DSP Suite: Speed, Preamp, Crossfade, Normalization, Bass Boost, Stereo Pan, A-B Loop */}
      <div className="glass-panel" style={{ marginBottom: 22, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>Motor Sonora DSP (Crossfade, Bass Boost, Balance)</div>
            <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
              Transiciones fluidas, nivelación de volumen y ajuste fino de escenario estéreo.
            </div>
          </div>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--accent)" }}>
            {playbackRate.toFixed(2)}x · {preampDb > 0 ? `+${preampDb.toFixed(1)}` : preampDb.toFixed(1)} dB
          </span>
        </div>

        <div className="pill-tabs" style={{ marginBottom: 0 }}>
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
          <span style={{ fontSize: 12.5, color: "var(--ink-secondary)", minWidth: 120 }}>Preamplificador</span>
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
          />
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, minWidth: 52, textAlign: "right" }}>
            {preampDb.toFixed(1)} dB
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 12.5, color: "var(--ink-secondary)", minWidth: 120 }}>Crossfade</span>
          <input
            type="range"
            className="range-slider"
            min={0}
            max={12}
            step={1}
            value={crossfadeSecs}
            onChange={(e) => onUpdateAudioOptions({ crossfade_secs: Number(e.target.value) })}
          />
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, minWidth: 52, textAlign: "right" }}>
            {crossfadeSecs > 0 ? `${crossfadeSecs}s` : "Off"}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 12.5, color: "var(--ink-secondary)", minWidth: 120 }}>Bass Boost (85 Hz)</span>
          <input
            type="range"
            className="range-slider"
            min={0}
            max={12}
            step={0.5}
            value={bassBoostDb}
            onChange={(e) => onUpdateAudioOptions({ bass_boost_db: Number(e.target.value) })}
          />
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, minWidth: 52, textAlign: "right" }}>
            +{bassBoostDb.toFixed(1)} dB
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 12.5, color: "var(--ink-secondary)", minWidth: 120 }}>Balance Estéreo</span>
          <input
            type="range"
            className="range-slider"
            min={-1}
            max={1}
            step={0.05}
            value={stereoPan}
            onChange={(e) => onUpdateAudioOptions({ stereo_pan: Number(e.target.value) })}
          />
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, minWidth: 52, textAlign: "right" }}>
            {Math.abs(stereoPan) < 0.03 ? "Centro" : stereoPan < 0 ? `L ${Math.round(-stereoPan * 100)}%` : `R ${Math.round(stereoPan * 100)}%`}
          </span>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className={`glass-btn ${normalizeVolume ? "primary" : ""}`}
            onClick={() => onUpdateAudioOptions({ normalize_volume: !normalizeVolume })}
          >
            Normalización ReplayGain: {normalizeVolume ? "Activa" : "Off"}
          </button>

          {supportsDsp && (
            <>
              <button
                type="button"
                className={`glass-btn ${loopSeg.aMs !== null ? "primary" : ""}`}
                onClick={() => {
                  const a = audioEngine.getProgressMs();
                  audioEngine.setLoopSegment(a, loopSeg.bMs);
                  setLoopSeg({ aMs: a, bMs: loopSeg.bMs });
                }}
              >
                <Repeat size={13} />
                A: {loopSeg.aMs !== null ? formatMs(loopSeg.aMs) : "Marcar"}
              </button>
              <button
                type="button"
                className={`glass-btn ${loopSeg.bMs !== null ? "primary" : ""}`}
                onClick={() => {
                  const b = audioEngine.getProgressMs();
                  const a = loopSeg.aMs ?? 0;
                  if (b > a) {
                    audioEngine.setLoopSegment(a, b);
                    setLoopSeg({ aMs: a, bMs: b });
                  }
                }}
              >
                B: {loopSeg.bMs !== null ? formatMs(loopSeg.bMs) : "Marcar"}
              </button>
              {(loopSeg.aMs !== null || loopSeg.bMs !== null) && (
                <button
                  type="button"
                  className="glass-btn"
                  onClick={() => {
                    audioEngine.clearLoopSegment();
                    setLoopSeg({ aMs: null, bMs: null });
                  }}
                >
                  Limpiar A-B
                </button>
              )}
            </>
          )}

          <button
            type="button"
            className="glass-btn"
            style={{ marginLeft: "auto" }}
            onClick={() => {
              setPreampDb(0);
              setPlaybackRate(1);
              audioEngine.setPreampDb(0);
              audioEngine.setPlaybackRate(1);
              onUpdateAudioOptions({ bass_boost_db: 0, stereo_pan: 0 });
            }}
          >
            Restablecer DSP
          </button>
        </div>
      </div>

      {/* Sonora Parametric Equalizer & Output Device Selector */}
      <div className="glass-panel" style={{ marginBottom: 22 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>Ecualizador Paramétrico Sonora (Hz / Q / Filtro)</div>
            <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
              Añade filtros paramétricos precisos (Peaking, LowShelf, HighShelf, LowPass, HighPass).
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {onChangeParametricEq && (
              <>
                <button
                  type="button"
                  className={`glass-btn ${parametricEqEnabled ? "primary" : ""}`}
                  onClick={() => onChangeParametricEq(!parametricEqEnabled, parametricBands)}
                >
                  {parametricEqEnabled ? "Paramétrico Activo" : "Activar Paramétrico"}
                </button>
                <button type="button" className="glass-btn" onClick={addParametricBand}>
                  <Plus size={14} />
                  Añadir banda
                </button>
              </>
            )}
          </div>
        </div>

        {parametricBands.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginBottom: 12 }}>
            Sin bandas paramétricas aún. Pulsa <strong>"Añadir banda"</strong> para moldear frecuencias exactas (ej. 60 Hz LowShelf +3.5 dB).
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
            {parametricBands.map((b) => (
              <div
                key={b.id}
                style={{
                  display: "grid",
                  gridTemplateColumns: "auto 120px 1fr 1fr 1fr auto",
                  gap: 8,
                  alignItems: "center",
                  padding: "8px 10px",
                  borderRadius: 10,
                  background: "rgba(255,255,255,0.035)",
                }}
              >
                <input
                  type="checkbox"
                  checked={b.enabled}
                  onChange={(e) => updateParametricBand(b.id, { enabled: e.target.checked })}
                />
                <select
                  className="text-input"
                  value={b.filter_type}
                  onChange={(e) =>
                    updateParametricBand(b.id, {
                      filter_type: e.target.value as ParametricBand["filter_type"],
                    })
                  }
                  style={{ padding: "5px 8px", fontSize: 12 }}
                >
                  <option value="peaking">Peaking</option>
                  <option value="lowshelf">LowShelf</option>
                  <option value="highshelf">HighShelf</option>
                  <option value="lowpass">LowPass</option>
                  <option value="highpass">HighPass</option>
                </select>
                <label style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  Freq: <strong>{Math.round(b.frequency)} Hz</strong>
                  <input
                    type="range"
                    className="range-slider"
                    min={20}
                    max={18000}
                    step={10}
                    value={b.frequency}
                    onChange={(e) => updateParametricBand(b.id, { frequency: Number(e.target.value) })}
                  />
                </label>
                <label style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  Gain: <strong>{b.gain > 0 ? `+${b.gain.toFixed(1)}` : b.gain.toFixed(1)} dB</strong>
                  <input
                    type="range"
                    className="range-slider"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={b.gain}
                    onChange={(e) => updateParametricBand(b.id, { gain: Number(e.target.value) })}
                  />
                </label>
                <label style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  Q: <strong>{b.q.toFixed(2)}</strong>
                  <input
                    type="range"
                    className="range-slider"
                    min={0.3}
                    max={10}
                    step={0.1}
                    value={b.q}
                    onChange={(e) => updateParametricBand(b.id, { q: Number(e.target.value) })}
                  />
                </label>
                <button
                  type="button"
                  className="icon-btn"
                  title="Eliminar banda"
                  onClick={() => removeParametricBand(b.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        {audioOutputs.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, paddingTop: 10, borderTop: "1px solid var(--border-subtle)" }}>
            <Speaker size={15} color="var(--accent)" />
            <span style={{ fontSize: 12.5, minWidth: 140 }}>Dispositivo de salida</span>
            <select
              className="text-input"
              value={selectedSink}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedSink(nextId);
                void audioEngine.setOutputDevice(nextId);
              }}
              style={{ maxWidth: 360 }}
            >
              <option value="">Salida predeterminada del sistema</option>
              {audioOutputs.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.label || `Salida de audio (${dev.deviceId.slice(0, 8)})`}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Visualizer style */}
      <div className="glass-panel">
        <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>Estilo de visualizador suave</div>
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
