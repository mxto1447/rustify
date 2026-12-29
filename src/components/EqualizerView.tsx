import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Headphones,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Speaker,
  Trash2,
  Waves,
} from "lucide-react";
import { api } from "../api";
import { audioEngine } from "../audioEngine";
import { PitchKeyPopover } from "./PitchKeyPopover";
import type { AudioOutputDevice, EqProfile, ParametricBand } from "../types";

const PRO_FREQS = [30, 60, 95, 150, 250, 400, 630, 1000, 2400, 4800, 8000, 15000];
const BASIC_INDICES = [1, 3, 5, 7, 8, 11]; // 60, 150, 400, 1k, 2.4k, 15k (exact Mystify Basic)

const MYSTIFY_EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Bass Booster": [5.5, 5, 4.5, 4, 3.5, 3, 2, 1, 0, 0, 0, 0],
  "Vocal Booster": [-1, -1.5, -1, 0, 1.5, 3, 4, 4.5, 3.5, 2, 0.5, 0],
  Electronic: [4.5, 4, 2.5, 1, 0, -1, 0, 1.5, 3, 4, 4.5, 4],
  Acoustic: [1.5, 2, 1.5, 1, 1.5, 2, 2.5, 2.5, 2, 1.5, 2, 1.5],
  Rock: [3.5, 3, 2, 1, -0.5, -1, 0.5, 2, 3, 3.5, 3.5, 3],
  Pop: [-1, 0.5, 1.5, 2.5, 3, 2.5, 1.5, 1, 1.5, 2, 2, 1.5],
  Jazz: [2, 2, 1.5, 1, 0.5, 1, 1.5, 2, 2.5, 2, 1.5, 1],
  "Treble Booster": [0, 0, 0, 0, 0, 0.5, 1.5, 2.5, 4, 5, 5.5, 5.5],
  "Late Night": [3, 2.5, 1.5, 0.5, 0, 0, 0.5, 1, 1.5, 1, 0, -1],
  Loudness: [4, 3.5, 2, 0.5, 0, -0.5, 0, 1, 2.5, 3.5, 4, 3.5],
};

const MYSTIFY_EFFECTS: { id: string; label: string }[] = [
  { id: "none", label: "None" },
  { id: "underwater", label: "Underwater" },
  { id: "underwater_wave", label: "Underwater Wave" },
  { id: "lofi", label: "Lo-Fi" },
  { id: "telephone", label: "Telephone" },
  { id: "echo", label: "Echo" },
  { id: "chorus", label: "Chorus" },
  { id: "reverb", label: "Reverb" },
];

const AUDIO_QUALITIES: { id: string; label: string; detail: string }[] = [
  { id: "auto", label: "Automática", detail: "Ajusta la calidad según tu conexión" },
  { id: "lossless", label: "Lossless FLAC", detail: "Hasta 24-bit / 44.1 kHz (Premium)" },
  { id: "very_high", label: "Muy alta", detail: "320 kbps Ogg Vorbis" },
  { id: "high", label: "Alta", detail: "160 kbps Ogg Vorbis" },
  { id: "normal", label: "Normal", detail: "96 kbps Ogg Vorbis" },
  { id: "low", label: "Baja", detail: "24 kbps · ahorro de datos" },
];

interface Props {
  eqEnabled: boolean;
  eqPreset: string;
  eqBands: number[];
  eqProMode?: boolean;
  eqBands12?: number[];
  eqAutoPreamp?: boolean;
  eqPreampDb?: number;
  eqEffect?: string;
  pitchSemitones?: number;
  pitchCurrentOnly?: boolean;
  audioQuality?: string;
  normalizationMode?: string;
  smartCrossfade?: boolean;
  audioOutputDevice?: string | null;
  parametricEqEnabled?: boolean;
  parametricBands?: ParametricBand[];
  visualizerStyle: "bars" | "wave" | "halo" | "off";
  activeSource?: string;
  crossfadeSecs: number;
  normalizeVolume: boolean;
  bassBoostDb: number;
  stereoPan: number;
  onChangeEq: (enabled: boolean, preset: string, bands: number[]) => void;
  onChangeMystifyEq?: (patch: {
    eq_enabled?: boolean;
    eq_preset?: string;
    eq_pro_mode?: boolean;
    eq_bands_12?: number[];
    eq_auto_preamp?: boolean;
    eq_preamp_db?: number;
    eq_effect?: string;
    pitch_semitones?: number;
    pitch_current_only?: boolean;
    audio_quality?: string;
    normalization_mode?: string;
    smart_crossfade?: boolean;
    audio_output_device?: string | null;
  }) => void;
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
  eqProMode = false,
  eqBands12 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  eqAutoPreamp = true,
  eqPreampDb = 0,
  eqEffect = "none",
  pitchSemitones = 0,
  pitchCurrentOnly = false,
  audioQuality = "auto",
  normalizationMode = "normal",
  smartCrossfade = true,
  audioOutputDevice = null,
  visualizerStyle,
  activeSource = "none",
  crossfadeSecs,
  onChangeEq,
  onChangeMystifyEq,
  onChangeVisualizer,
  onUpdateAudioOptions,
}) => {
  const [graphMode, setGraphMode] = useState<"spectrum" | "response">("spectrum");
  const [spectrumBars, setSpectrumBars] = useState<number[]>(() => new Array(28).fill(0));
  const [computedPreamp, setComputedPreamp] = useState<number>(eqPreampDb);
  const [outputs, setOutputs] = useState<AudioOutputDevice[]>([]);
  const [customProfiles, setCustomProfiles] = useState<EqProfile[]>([]);
  const [profileName, setProfileName] = useState("");
  const [saveOpen, setSaveOpen] = useState(false);

  const bands12 = useMemo(() => {
    const out = new Array(12).fill(0);
    for (let i = 0; i < 12; i++) out[i] = eqBands12[i] ?? 0;
    return out;
  }, [eqBands12]);

  const visibleIndices = eqProMode ? PRO_FREQS.map((_, i) => i) : BASIC_INDICES;
  const activeSourceRef = useRef(activeSource);
  activeSourceRef.current = activeSource;

  useEffect(() => {
    void api.mystifyListAudioOutputs().then(setOutputs).catch(() => {});
    void api.listEqProfiles().then(setCustomProfiles).catch(() => {});
  }, []);

  // Poll live FFT spectrum from Mystify native Rust audio engine (or Web Audio for YTM/local)
  useEffect(() => {
    if (graphMode !== "spectrum") return;
    let alive = true;
    const poll = async () => {
      if (!alive || document.hidden) return;
      try {
        const src = activeSourceRef.current;
        if (src === "spotify_api") {
          const bars = await api.mystifyReadSpectrum(28);
          if (alive && Array.isArray(bars)) setSpectrumBars(bars);
        } else {
          const buf = audioEngine.sampleSpectrumInto(28, false, performance.now() / 1000);
          if (alive) setSpectrumBars(Array.from(buf.slice(0, 28)));
        }
      } catch {
        // ignore
      }
    };
    const id = window.setInterval(() => void poll(), 55);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [graphMode]);

  const commitEq = (
    nextEnabled: boolean,
    nextPreset: string,
    nextBands12: number[],
    opts?: {
      autoPreamp?: boolean;
      preampDb?: number;
      effect?: string;
      pitchSemitones?: number;
      pitchCurrentOnly?: boolean;
      proMode?: boolean;
    }
  ) => {
    const autoP = opts?.autoPreamp ?? eqAutoPreamp;
    const manualP = opts?.preampDb ?? eqPreampDb;
    const eff = opts?.effect ?? eqEffect;
    const pitch = opts?.pitchSemitones ?? pitchSemitones;
    const pitchOnly = opts?.pitchCurrentOnly ?? pitchCurrentOnly;

    onChangeMystifyEq?.({
      eq_enabled: nextEnabled,
      eq_preset: nextPreset,
      eq_pro_mode: opts?.proMode ?? eqProMode,
      eq_bands_12: nextBands12,
      eq_auto_preamp: autoP,
      eq_preamp_db: manualP,
      eq_effect: eff,
      pitch_semitones: pitch,
      pitch_current_only: pitchOnly,
    });

    // Also mirror into Web Audio 10-band EQ for YouTube Music & Local files
    const mapped10 = [
      nextBands12[0],
      nextBands12[1],
      nextBands12[3],
      nextBands12[4],
      nextBands12[5],
      nextBands12[7],
      nextBands12[8],
      nextBands12[9],
      nextBands12[10],
      nextBands12[11],
    ];
    onChangeEq(nextEnabled, nextPreset, mapped10);

    void api
      .mystifyConfigureEq({
        enabled: nextEnabled,
        gains12: nextBands12,
        autoPreamp: autoP,
        preampDb: manualP,
        effect: eff,
        pitchSemitones: pitch,
        pitchCurrentOnly: pitchOnly,
      })
      .then((db) => {
        if (typeof db === "number" && Number.isFinite(db)) setComputedPreamp(db);
      })
      .catch(() => {});
  };

  const handleBandChange = (idx12: number, val: number) => {
    const next = [...bands12];
    next[idx12] = val;
    commitEq(true, "Custom", next);
  };

  const handleSelectPreset = (name: string) => {
    const builtin = MYSTIFY_EQ_PRESETS[name];
    if (builtin) {
      commitEq(true, name, [...builtin]);
      return;
    }
    const custom = customProfiles.find((p) => p.name === name);
    if (custom) {
      const padded = new Array(12).fill(0).map((_, i) => custom.bands[i] ?? 0);
      commitEq(true, custom.name, padded);
    }
  };

  const handleSaveCustom = async () => {
    const clean = profileName.trim();
    if (!clean) return;
    await api.saveEqProfile({ name: clean, bands: [...bands12] });
    const list = await api.listEqProfiles().catch(() => []);
    setCustomProfiles(list);
    setProfileName("");
    setSaveOpen(false);
    commitEq(true, clean, bands12);
  };

  // Compute SVG polyline points for Response Curve mode
  const responsePath = useMemo(() => {
    const pts = visibleIndices.map((bandIdx, i) => {
      const x = visibleIndices.length <= 1 ? 50 : (i / (visibleIndices.length - 1)) * 100;
      const g = bands12[bandIdx] ?? 0;
      const y = 50 - (g / 6) * 42;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return pts.join(" ");
  }, [visibleIndices, bands12]);

  const activeDeviceLabel =
    outputs.find((o) => o.id === audioOutputDevice)?.name || "System default";

  return (
    <div className="mystify-eq-page">
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Mystify Native Rust DSP · 64-bit Biquad & WSOLA</div>
          <h2 className="view-title">Audio, Ecualizador y Pitch</h2>
          <p className="view-subtitle">
            Ecualizador nativo de 6/12 bandas con espectro FFT en vivo, Auto Preamp, Limitador, 8 efectos y Pitch/Key Shifter.
          </p>
        </div>
      </div>

      {/* Mystify signature Equalizer Card */}
      <section className="mystify-eq-card">
        <div className="mystify-eq-card-top">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h3 className="mystify-eq-heading">Equalizer</h3>
            <span className="mystify-device-chip" title="Dispositivo de salida activo">
              <Speaker size={12} />
              <span>{activeDeviceLabel}</span>
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="mystify-segmented">
              <button
                type="button"
                className={!eqProMode ? "active" : ""}
                onClick={() => commitEq(eqEnabled, eqPreset, bands12, { proMode: false })}
              >
                Basic
              </button>
              <button
                type="button"
                className={eqProMode ? "active" : ""}
                onClick={() => commitEq(eqEnabled, eqPreset, bands12, { proMode: true })}
              >
                Pro
              </button>
            </div>

            <button
              type="button"
              className={`mystify-switch ${eqEnabled ? "on" : ""}`}
              onClick={() => commitEq(!eqEnabled, eqPreset, bands12)}
              aria-label="Activar o desactivar ecualizador"
            >
              <span />
            </button>
          </div>
        </div>

        {/* Preset bar */}
        <div className="mystify-eq-preset-row">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <select
              className="mystify-select"
              value={eqPreset}
              onChange={(e) => handleSelectPreset(e.target.value)}
            >
              {Object.keys(MYSTIFY_EQ_PRESETS).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              {customProfiles.map((cp) => (
                <option key={cp.name} value={cp.name}>
                  ★ {cp.name}
                </option>
              ))}
              {!MYSTIFY_EQ_PRESETS[eqPreset] &&
                !customProfiles.some((c) => c.name === eqPreset) && (
                  <option value={eqPreset}>{eqPreset}</option>
                )}
            </select>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setSaveOpen((v) => !v)}
              title="Guardar preset personalizado"
            >
              <Plus size={15} />
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="glass-btn"
              onClick={() => commitEq(eqEnabled, "Flat", new Array(12).fill(0))}
            >
              <RotateCcw size={13} />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {saveOpen && (
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            <input
              type="text"
              className="text-input"
              placeholder="Nombre del nuevo preset…"
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleSaveCustom();
              }}
            />
            <button type="button" className="glass-btn primary" onClick={() => void handleSaveCustom()}>
              <Save size={13} />
              <span>Guardar</span>
            </button>
          </div>
        )}

        {/* Sliders + Live FFT Spectrum backdrop (modeled after Mystify equalizer.webp) */}
        <div className={`mystify-eq-stage ${!eqEnabled ? "disabled" : ""}`}>
          <div className="mystify-eq-yaxis">
            <span>dB</span>
            <span>+6</span>
            <span>0</span>
            <span>-6</span>
            <span>Hz</span>
          </div>

          <div className="mystify-eq-graph-wrap">
            {/* Horizontal reference lines */}
            <div className="mystify-eq-gridlines">
              <span />
              <span className="zero" />
              <span />
            </div>

            {/* Live FFT Spectrum bars behind sliders */}
            {graphMode === "spectrum" && (
              <div className="mystify-eq-spectrum-bg" aria-hidden="true">
                {spectrumBars.map((lvl, idx) => (
                  <div
                    key={idx}
                    className="mystify-eq-spectrum-bar"
                    style={{ height: `${Math.max(4, Math.min(100, lvl * 100))}%` }}
                  />
                ))}
              </div>
            )}

            {/* Response curve SVG overlay */}
            {graphMode === "response" && (
              <svg className="mystify-eq-response-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
                <polyline
                  points={responsePath}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}

            {/* Frequency vertical sliders */}
            <div
              className="mystify-eq-sliders"
              style={{ gridTemplateColumns: `repeat(${visibleIndices.length}, minmax(0, 1fr))` }}
            >
              {visibleIndices.map((idx12) => {
                const gain = bands12[idx12] ?? 0;
                const fillPct = ((gain + 6) / 12) * 100;
                return (
                  <div key={idx12} className="mystify-eq-col">
                    <div className="mystify-eq-db">
                      {gain > 0 ? `+${gain.toFixed(gain % 1 === 0 ? 0 : 1)}` : gain.toFixed(gain % 1 === 0 ? 0 : 1)}
                    </div>
                    <div
                      className="mystify-eq-slider-track"
                      onDoubleClick={() => handleBandChange(idx12, 0)}
                      title="Doble clic para restablecer a 0 dB"
                    >
                      <div
                        className="mystify-eq-slider-fill"
                        style={{ height: `${fillPct}%` }}
                      />
                      <div
                        className="mystify-eq-slider-thumb"
                        style={{ bottom: `calc(${fillPct}% - 4px)` }}
                      />
                      <input
                        type="range"
                        className="mystify-eq-vertical-input"
                        min={-6}
                        max={6}
                        step={0.5}
                        value={gain}
                        onChange={(e) => handleBandChange(idx12, Number(e.target.value))}
                        aria-label={`${PRO_FREQS[idx12]} Hz`}
                      />
                    </div>
                    <div className="mystify-eq-hz">{formatHz(PRO_FREQS[idx12])}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer controls under EQ graph */}
        <div className="mystify-eq-footer-meta">
          <span className="mystify-eq-hint">
            {eqProMode ? "12 bandas (Pro)" : "6 bandas (Basic)"} · Arrastra para ajustar · Doble clic para 0 dB
          </span>
          <div className="mystify-segmented">
            <button
              type="button"
              className={graphMode === "response" ? "active" : ""}
              onClick={() => setGraphMode("response")}
            >
              Response
            </button>
            <button
              type="button"
              className={graphMode === "spectrum" ? "active" : ""}
              onClick={() => setGraphMode("spectrum")}
            >
              Spectrum
            </button>
          </div>
        </div>

        {/* Auto Preamp + Limiter + Sound Effect */}
        <div className="mystify-eq-bottom-controls">
          <div className="mystify-eq-control-row">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button
                type="button"
                className={`mystify-switch ${eqAutoPreamp ? "on" : ""}`}
                onClick={() => commitEq(eqEnabled, eqPreset, bands12, { autoPreamp: !eqAutoPreamp })}
              >
                <span />
              </button>
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>Auto preamp</span>
              <span className="mystify-mono-dim">
                {computedPreamp.toFixed(1)} dB
              </span>
            </div>
            <span className="mystify-limiter-pill">Limiter on</span>
          </div>

          <div className="mystify-eq-control-row">
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span style={{ fontWeight: 600, fontSize: 13.5, minWidth: 56 }}>Effect</span>
              <select
                className="mystify-select"
                value={eqEffect}
                onChange={(e) => commitEq(eqEnabled, eqPreset, bands12, { effect: e.target.value })}
              >
                {MYSTIFY_EFFECTS.map((ef) => (
                  <option key={ef.id} value={ef.id}>
                    {ef.label}
                  </option>
                ))}
              </select>
              <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                Efecto DSP nativo en tiempo real
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Pitch & Key Shifter + Playback Quality Grid */}
      <div className="mystify-audio-grid">
        <section className="glass-panel">
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 15, marginBottom: 10 }}>
            <Sparkles size={15} color="var(--accent)" />
            <span>Pitch & Key Shifter (WSOLA Phase-Aligned)</span>
          </div>
          <PitchKeyPopover
            semitones={pitchSemitones}
            currentOnly={pitchCurrentOnly}
            onChange={(semi, only) =>
              commitEq(eqEnabled, eqPreset, bands12, {
                pitchSemitones: semi,
                pitchCurrentOnly: only,
              })
            }
          />
        </section>

        <section className="glass-panel" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 15 }}>
            <Headphones size={15} color="var(--accent)" />
            <span>Calidad de Streaming, Normalización y Salida</span>
          </div>

          <div>
            <div className="mystify-field-label">Calidad de audio (Spotify Native)</div>
            <div className="mystify-quality-grid">
              {AUDIO_QUALITIES.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  className={`mystify-quality-opt ${audioQuality === q.id ? "active" : ""}`}
                  onClick={() => {
                    onChangeMystifyEq?.({ audio_quality: q.id });
                    void api.mystifySetAudioQuality(q.id);
                  }}
                >
                  <strong>{q.label}</strong>
                  <span>{q.detail}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mystify-field-label">Nivel de volumen (Normalización LUFS)</div>
            <div className="mystify-segmented" style={{ width: "100%" }}>
              {(
                [
                  ["loud", "Loud (-11)"],
                  ["normal", "Normal (-14)"],
                  ["quiet", "Quiet (-19)"],
                  ["off", "Off"],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  style={{ flex: 1 }}
                  className={normalizationMode === m ? "active" : ""}
                  onClick={() => {
                    onChangeMystifyEq?.({ normalization_mode: m });
                    onUpdateAudioOptions({ normalize_volume: m !== "off" });
                    void api.mystifySetNormalization(m);
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 6 }}>
              <span>Crossfade inteligente</span>
              <span style={{ color: "var(--accent)", fontFamily: "var(--font-mono)" }}>
                {crossfadeSecs > 0 ? `${crossfadeSecs}s` : "Off (Gapless)"}
              </span>
            </div>
            <input
              type="range"
              className="range-slider"
              min={0}
              max={12}
              step={1}
              value={crossfadeSecs}
              onChange={(e) => onUpdateAudioOptions({ crossfade_secs: Number(e.target.value) })}
            />
            <label className="pitch-toggle-row" style={{ marginTop: 6 }}>
              <input
                type="checkbox"
                checked={smartCrossfade}
                onChange={(e) => onChangeMystifyEq?.({ smart_crossfade: e.target.checked })}
              />
              <span>Evitar crossfade entre pistas consecutivas del mismo álbum</span>
            </label>
          </div>

          <div>
            <div className="mystify-field-label">Dispositivo de salida (WASAPI / cpal)</div>
            <select
              className="mystify-select"
              style={{ width: "100%" }}
              value={audioOutputDevice || ""}
              onChange={(e) => {
                const val = e.target.value || null;
                onChangeMystifyEq?.({ audio_output_device: val });
                void api.mystifySetAudioOutput(val);
              }}
            >
              <option value="">Predeterminado del sistema</option>
              {outputs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="mystify-field-label">Visualizador en vista Reproduciendo</div>
            <div className="mystify-filter-chips">
              {(["bars", "wave", "halo", "off"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`mystify-chip ${visualizerStyle === st ? "active" : ""}`}
                  onClick={() => onChangeVisualizer(st)}
                >
                  {st === "bars" ? (
                    <><Activity size={12} style={{ marginRight: 4 }} />Barras</>
                  ) : st === "wave" ? (
                    <><Waves size={12} style={{ marginRight: 4 }} />Onda</>
                  ) : st === "halo" ? (
                    <><Sliders size={12} style={{ marginRight: 4 }} />Halo</>
                  ) : (
                    "Desactivado"
                  )}
                </button>
              ))}
            </div>
          </div>

          {customProfiles.length > 0 && (
            <div>
              <div className="mystify-field-label">Tus presets guardados</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {customProfiles.map((cp) => (
                  <div key={cp.name} className="mystify-custom-preset-chip">
                    <button type="button" onClick={() => handleSelectPreset(cp.name)}>
                      {cp.name}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteEqProfile(cp.name);
                        setCustomProfiles(await api.listEqProfiles().catch(() => []));
                      }}
                      title="Eliminar"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export const EqualizerView = React.memo(EqualizerViewInner);
