import React, { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Gamepad2,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Palette,
  Play,
  Power,
  Radio,
  RefreshCw,
  Sliders,
  Wallpaper,
} from "lucide-react";
import { api, isTauriRuntime } from "../api";
import { MYSTIFY_THEMES } from "../themes";
import type {
  AppSettings,
  ScrobbleStatus,
  SoloistStatus,
  WallpaperEngineStatus,
} from "../types";

interface Props {
  settings: AppSettings;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  spotifyConnected: boolean;
  spotifyUser: string | null;
  spotifyProduct: string | null;
  soloistApiKey: string;
  soloistExePath: string;
  soloistStatus: SoloistStatus | null;
  builtinReady?: boolean;
  weStatus?: WallpaperEngineStatus | null;
  jamActive?: boolean;
  guestMode?: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onShowToast: (msg: string) => void;
  onLogin: (clientId: string, clientSecret: string, redirectUri: string) => Promise<void>;
  onRefreshSession: () => Promise<void>;
  onLoginWithRefreshToken: (clientId: string, refreshToken: string) => Promise<void>;
  onLogout: () => Promise<void>;
  onStartSoloist: (apiKey: string, exePath: string) => Promise<void>;
  onStopSoloist: () => Promise<void>;
  onActivateSoloist: () => Promise<void>;
  onConnectBuiltin?: () => Promise<void>;
  onDisconnectBuiltin?: () => Promise<void>;
  onOpenSpotifyDesktop: () => void;
  onOpenLoginWizard?: () => void;
  onOpenJam?: () => void;
  onAddLocalFolder?: (folder: string) => void;
  onRescanLocal?: () => void;
}

export const SettingsView: React.FC<Props> = ({
  settings,
  spotifyConnected,
  spotifyUser,
  spotifyProduct,
  soloistStatus,
  builtinReady = false,
  weStatus,
  jamActive = false,
  guestMode = false,
  onUpdateSettings,
  onShowToast,
  onRefreshSession,
  onLogout,
  onConnectBuiltin,
  onOpenLoginWizard,
  onOpenJam,
  onAddLocalFolder,
  onRescanLocal,
}) => {
  const [tab, setTab] = useState<"accounts" | "audio" | "appearance" | "integrations">("accounts");
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [builtinBusy, setBuiltinBusy] = useState(false);
  const [autostart, setAutostart] = useState(settings.open_at_login);
  const [scrobbleInfo, setScrobbleInfo] = useState<ScrobbleStatus | null>(null);
  const [lfmToken, setLfmToken] = useState<string | null>(null);
  const [lfmBusy, setLfmBusy] = useState(false);

  useEffect(() => {
    void api.getAutostartEnabled().then(setAutostart).catch(() => {});
    void api.scrobbleStatus().then(setScrobbleInfo).catch(() => {});
  }, []);

  const openExternal = async (url: string) => {
    if (isTauriRuntime()) {
      try {
        await openUrl(url);
        return;
      } catch {
        // fallback
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handlePickLocalFolder = async () => {
    if (!isTauriRuntime() || !onAddLocalFolder) return;
    const picked = await openDialog({ directory: true, multiple: false, title: "Añadir carpeta de música" });
    if (typeof picked === "string" && picked) {
      onAddLocalFolder(picked);
    }
  };

  return (
    <div style={{ maxWidth: 840 }}>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Configuración v2.0</div>
          <h2 className="view-title">Ajustes y Diagnóstico</h2>
          <p className="view-subtitle">
            Gestiona tus cuentas, audio DSP (crossfade y normalización), temas visuales e integraciones.
          </p>
        </div>
        {guestMode && !soloistStatus?.paired && onOpenLoginWizard && (
          <button type="button" className="glass-btn primary" onClick={onOpenLoginWizard}>
            <KeyRound size={14} />
            Asistente de Spotify
          </button>
        )}
      </div>

      <div className="settings-tabs">
        <button
          type="button"
          className={`pill-tab ${tab === "accounts" ? "active" : ""}`}
          onClick={() => setTab("accounts")}
        >
          <Activity size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Cuentas y Motor
        </button>
        <button
          type="button"
          className={`pill-tab ${tab === "audio" ? "active" : ""}`}
          onClick={() => setTab("audio")}
        >
          <Sliders size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Audio y Biblioteca
        </button>
        <button
          type="button"
          className={`pill-tab ${tab === "appearance" ? "active" : ""}`}
          onClick={() => setTab("appearance")}
        >
          <Palette size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Apariencia y Letras
        </button>
        <button
          type="button"
          className={`pill-tab ${tab === "integrations" ? "active" : ""}`}
          onClick={() => setTab("integrations")}
        >
          <Gamepad2 size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Integraciones y Atajos
        </button>
      </div>

      {tab === "accounts" && (
        <>
          {/* System Health Panel */}
          <div className="health-grid">
            <div className="health-card">
              <span className={`health-dot ${builtinReady ? "ok" : "off"}`} />
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>Mystify Native Audio</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  {builtinReady
                    ? `Activo (${soloistStatus?.stream_quality || "Rust Audio"})`
                    : "Inicia sesión para activar"}
                </div>
              </div>
            </div>
            <div className="health-card">
              <span className={`health-dot ${spotifyConnected ? "ok" : "off"}`} />
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>Cuenta Spotify</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  {spotifyConnected ? spotifyUser || "Conectada" : "Sin sesión"}
                </div>
              </div>
            </div>
            <div className="health-card">
              <span className="health-dot ok" />
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>YouTube Music + Local</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  Motor nativo listo (Sin cuenta)
                </div>
              </div>
            </div>
            <div className="health-card">
              <span className={`health-dot ${weStatus?.running ? "ok" : weStatus?.installed ? "warn" : "off"}`} />
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>Wallpaper Engine</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  {weStatus?.running
                    ? "En ejecución"
                    : weStatus?.installed
                      ? "Instalado (Apagado)"
                      : "No detectado"}
                </div>
              </div>
            </div>
          </div>

          {/* Mystify Native Rust Engine Account Card (NO Soloist, NO Developer Client ID!) */}
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 15.5 }}>
                <Play size={16} color="var(--accent)" />
                Motor Nativo Mystify (Rust · Sin Soloist)
              </div>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: builtinReady ? "rgba(59, 228, 119, 0.18)" : "rgba(255, 255, 255, 0.08)",
                  color: builtinReady ? "#3be477" : "var(--ink-secondary)",
                }}
              >
                {builtinReady ? "Conectado · Reproducción Nativa" : "Desconectado"}
              </span>
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-secondary)", lineHeight: 1.55, marginBottom: 14 }}>
              Reproduce audio directamente desde Rust con descifrado PlayPlay y streaming CDN (FLAC Lossless en Premium, Ogg Vorbis 320/160/96 kbps en Free y Premium), sin usar <code>soloist.exe</code> ni claves de desarrollador.
            </p>

            {spotifyConnected ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                  padding: "13px 16px",
                  borderRadius: 14,
                  background: "var(--accent-soft)",
                  border: "1px solid rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)",
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>
                    Conectado como {spotifyUser || "Usuario de Spotify"}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginTop: 2 }}>
                    Plan: {spotifyProduct || "Spotify"} · Calidad: {settings.audio_quality || "auto"}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="glass-btn"
                    disabled={refreshBusy}
                    onClick={async () => {
                      setRefreshBusy(true);
                      try {
                        await onRefreshSession();
                      } finally {
                        setRefreshBusy(false);
                      }
                    }}
                  >
                    <RefreshCw size={13} className={refreshBusy ? "spin" : ""} />
                    {refreshBusy ? "Comprobando…" : "Sincronizar"}
                  </button>
                  <button type="button" className="glass-btn" onClick={() => void onLogout()}>
                    <LogOut size={14} />
                    Cerrar sesión
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                {onOpenLoginWizard && (
                  <button type="button" className="glass-btn primary" onClick={onOpenLoginWizard}>
                    <LogIn size={14} />
                    Iniciar sesión con Spotify (1 clic)
                  </button>
                )}
                {onConnectBuiltin && (
                  <button
                    type="button"
                    className="glass-btn"
                    disabled={builtinBusy}
                    onClick={async () => {
                      setBuiltinBusy(true);
                      try {
                        await onConnectBuiltin();
                      } finally {
                        setBuiltinBusy(false);
                      }
                    }}
                  >
                    {builtinBusy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                    Detectar sesión de Spotify Desktop
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {tab === "audio" && (
        <>
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>
              Sonora DSP: Crossfade y Normalización
            </div>
            <p style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginBottom: 14 }}>
              Transiciones suaves entre pistas y nivelación automática de volumen para YouTube Music y música local.
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ fontSize: 13, minWidth: 130 }}>Crossfade</span>
                <input
                  type="range"
                  className="range-slider"
                  min={0}
                  max={12}
                  step={1}
                  value={settings.crossfade_secs}
                  onChange={(e) => onUpdateSettings({ crossfade_secs: Number(e.target.value) })}
                />
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, minWidth: 58, textAlign: "right", color: "var(--accent)" }}>
                  {settings.crossfade_secs > 0 ? `${settings.crossfade_secs} s` : "Off"}
                </span>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`glass-btn ${settings.normalize_volume ? "primary" : ""}`}
                  onClick={() => onUpdateSettings({ normalize_volume: !settings.normalize_volume })}
                >
                  Normalización de volumen (ReplayGain): {settings.normalize_volume ? "Activa" : "Off"}
                </button>
                <button
                  type="button"
                  className={`glass-btn ${settings.ytm_auto_radio ? "primary" : ""}`}
                  onClick={() => onUpdateSettings({ ytm_auto_radio: !settings.ytm_auto_radio })}
                >
                  Auto-Radio YouTube Music: {settings.ytm_auto_radio ? "Activa" : "Manual"}
                </button>
                <button
                  type="button"
                  className={`glass-btn ${settings.smart_spotify_bridge !== false ? "primary" : ""}`}
                  onClick={() =>
                    onUpdateSettings({
                      smart_spotify_bridge: settings.smart_spotify_bridge === false,
                    })
                  }
                >
                  Smart Bridge (Spotify → YT Music):{" "}
                  {settings.smart_spotify_bridge !== false ? "Activo" : "Off"}
                </button>
              </div>
            </div>
          </div>

          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>
              Aeri Smart Listening & YouTube Music
            </div>
            <p style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginBottom: 14 }}>
              Funciones inteligentes portadas de Aeri: SponsorBlock, Keep Awake en Windows, modo vinilo/tono en velocidad, salto de silencios y filtro de contenido explícito.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={`glass-btn ${settings.sponsorblock_enabled !== false ? "primary" : ""}`}
                onClick={() =>
                  onUpdateSettings({
                    sponsorblock_enabled: settings.sponsorblock_enabled === false,
                  })
                }
              >
                SponsorBlock (saltar intros/anuncios YTM):{" "}
                {settings.sponsorblock_enabled !== false ? "Activo" : "Off"}
              </button>
              <button
                type="button"
                className={`glass-btn ${settings.skip_silence ? "primary" : ""}`}
                onClick={() => onUpdateSettings({ skip_silence: !settings.skip_silence })}
              >
                Saltar silencio final: {settings.skip_silence ? "Activo" : "Off"}
              </button>
              <button
                type="button"
                className={`glass-btn ${settings.preserve_pitch_on_speed !== false ? "primary" : ""}`}
                onClick={() =>
                  onUpdateSettings({
                    preserve_pitch_on_speed: settings.preserve_pitch_on_speed === false,
                  })
                }
              >
                Preservar tono en velocidad:{" "}
                {settings.preserve_pitch_on_speed !== false ? "Sí (Normal)" : "No (Efecto Vinilo)"}
              </button>
              <button
                type="button"
                className={`glass-btn ${settings.keep_screen_awake ? "primary" : ""}`}
                onClick={() => onUpdateSettings({ keep_screen_awake: !settings.keep_screen_awake })}
              >
                Keep Awake (pantalla encendida): {settings.keep_screen_awake ? "Sí" : "No"}
              </button>
              <button
                type="button"
                className={`glass-btn ${settings.hide_explicit ? "primary" : ""}`}
                onClick={() => onUpdateSettings({ hide_explicit: !settings.hide_explicit })}
              >
                Ocultar contenido explícito (E): {settings.hide_explicit ? "Sí" : "No"}
              </button>
              <button
                type="button"
                className={`glass-btn ${settings.ytm_show_comments !== false ? "primary" : ""}`}
                onClick={() =>
                  onUpdateSettings({
                    ytm_show_comments: settings.ytm_show_comments === false,
                  })
                }
              >
                Comentarios de YouTube Music:{" "}
                {settings.ytm_show_comments !== false ? "Mostrar" : "Ocultar"}
              </button>
            </div>
          </div>

          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 15 }}>Carpetas de música local</div>
                <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                  {settings.local_music_dirs.length} carpetas configuradas (MP3, FLAC, WAV, OGG, M4A)
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                {onAddLocalFolder && (
                  <button type="button" className="glass-btn primary" onClick={() => void handlePickLocalFolder()}>
                    <FolderOpen size={14} />
                    Añadir carpeta
                  </button>
                )}
                {onRescanLocal && (
                  <button type="button" className="glass-btn" onClick={onRescanLocal}>
                    <RefreshCw size={14} />
                    Reescanear
                  </button>
                )}
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {settings.local_music_dirs.map((dir) => (
                <div
                  key={dir}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 10px",
                    borderRadius: 10,
                    background: "rgba(255,255,255,0.04)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 11.5,
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{dir}</span>
                  <button
                    type="button"
                    className="dock-chip danger"
                    onClick={() =>
                      onUpdateSettings({
                        local_music_dirs: settings.local_music_dirs.filter((d) => d !== dir),
                      })
                    }
                  >
                    Quitar
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="glass-panel">
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15, marginBottom: 12 }}>
              <Power size={16} color="var(--accent)" />
              Comportamiento de ventana y sistema
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={`glass-btn ${settings.minimize_to_tray ? "primary" : ""}`}
                onClick={() => onUpdateSettings({ minimize_to_tray: !settings.minimize_to_tray })}
              >
                Minimizar a bandeja del sistema: {settings.minimize_to_tray ? "Sí" : "No"}
              </button>
              <button
                type="button"
                className={`glass-btn ${autostart ? "primary" : ""}`}
                onClick={async () => {
                  const next = !autostart;
                  try {
                    await api.setAutostartEnabled(next);
                    setAutostart(next);
                    onUpdateSettings({ open_at_login: next });
                    onShowToast(
                      next
                        ? "Rustify se iniciará al encender Windows"
                        : "Inicio automático desactivado"
                    );
                  } catch (e) {
                    onShowToast(String(e));
                  }
                }}
              >
                Iniciar con Windows: {autostart ? "Sí" : "No"}
              </button>
            </div>
          </div>
        </>
      )}

      {tab === "appearance" && (
        <>
          {/* Mystify Layout Picker: Spotify Flat vs Liquid Glass */}
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 15.5, marginBottom: 12 }}>
              <Palette size={17} color="var(--accent)" />
              Diseño de interfaz (Layout)
            </div>
            <div className="mystify-layout-picker">
              <button
                type="button"
                className={`mystify-layout-card ${(settings.layout_mode || "liquid_glass") === "flat_mystify" ? "active" : ""}`}
                onClick={() => onUpdateSettings({ layout_mode: "flat_mystify" })}
              >
                <div className="mystify-layout-preview flat-preview">
                  <div className="mlp-side" />
                  <div className="mlp-main">
                    <div className="mlp-hero" />
                    <div className="mlp-lines"><i /><i /><i /></div>
                  </div>
                  <div className="mlp-bar" />
                </div>
                <div className="mystify-layout-meta">
                  <strong>Spotify (Flat Mystify)</strong>
                  <span>Estilo clásico de escritorio. Más ligero en GPU.</span>
                </div>
              </button>

              <button
                type="button"
                className={`mystify-layout-card ${(settings.layout_mode || "liquid_glass") === "liquid_glass" ? "active" : ""}`}
                onClick={() => onUpdateSettings({ layout_mode: "liquid_glass" })}
              >
                <div className="mystify-layout-preview glass-preview">
                  <div className="mlp-side glass" />
                  <div className="mlp-main glass">
                    <div className="mlp-search" />
                    <div className="mlp-lines"><i /><i /></div>
                  </div>
                  <div className="mlp-pill" />
                </div>
                <div className="mystify-layout-meta">
                  <strong>Liquid Glass</strong>
                  <span>Cristal esmerilado flotante sobre la portada o Wallpaper Engine.</span>
                </div>
              </button>
            </div>

            {(settings.layout_mode || "liquid_glass") === "liquid_glass" && (
              <div className="mystify-glass-sliders">
                <div className="mystify-slider-line">
                  <span>Desenfoque Glass (Blur)</span>
                  <input
                    type="range"
                    className="range-slider"
                    min={0}
                    max={32}
                    step={1}
                    value={settings.glass_blur ?? 18}
                    onChange={(e) => onUpdateSettings({ glass_blur: Number(e.target.value) })}
                  />
                  <code>{Math.round(settings.glass_blur ?? 18)} px</code>
                </div>
                <div className="mystify-slider-line">
                  <span>Opacidad Glass</span>
                  <input
                    type="range"
                    className="range-slider"
                    min={0.35}
                    max={0.95}
                    step={0.02}
                    value={settings.glass_opacity ?? 0.72}
                    onChange={(e) => onUpdateSettings({ glass_opacity: Number(e.target.value) })}
                  />
                  <code>{Math.round((settings.glass_opacity ?? 0.72) * 100)}%</code>
                </div>
              </div>
            )}
          </div>

          {/* Mystify + Aeri 30-Theme Gallery with miniature UI schematics */}
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 15.5 }}>
                Galería de 30 Temas (13 Mystify + 17 Aeri)
              </div>
              <button
                type="button"
                className={`glass-btn ${settings.adaptive_theme ? "primary" : ""}`}
                onClick={() => onUpdateSettings({ adaptive_theme: !settings.adaptive_theme })}
              >
                Acento dinámico por carátula: {settings.adaptive_theme ? "Sí" : "No"}
              </button>
            </div>

            <div className="mystify-theme-gallery">
              {MYSTIFY_THEMES.map((th) => {
                const isSelected = settings.theme_preset === th.id;
                return (
                  <button
                    key={th.id}
                    type="button"
                    className={`mystify-theme-card ${isSelected ? "active" : ""}`}
                    onClick={() => onUpdateSettings({ theme_preset: th.id })}
                  >
                    <div
                      className="mystify-theme-mini"
                      style={{ background: th.bg, borderColor: isSelected ? th.accent : undefined }}
                    >
                      <div className="mtm-side" style={{ background: th.surface }}>
                        <i style={{ background: th.accent }} />
                        <i style={{ background: th.card }} />
                        <i style={{ background: th.card }} />
                      </div>
                      <div className="mtm-body">
                        <div className="mtm-top" style={{ background: th.surface }}>
                          <span className="mtm-cover" style={{ background: th.accent }} />
                          <div className="mtm-bars">
                            <i style={{ background: th.inkPrimary }} />
                            <i style={{ background: th.inkMuted }} />
                          </div>
                        </div>
                        <div className="mtm-dock" style={{ background: th.surface }}>
                          <span style={{ background: th.accent }} />
                        </div>
                      </div>
                    </div>
                    <div className="mystify-theme-foot">
                      <span>{th.name}</span>
                      {isSelected && <CheckCircle2 size={14} color={th.accent} />}
                    </div>
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
              <button
                type="button"
                className={`glass-btn ${settings.lyrics_romanization ? "primary" : ""}`}
                onClick={() => onUpdateSettings({ lyrics_romanization: !settings.lyrics_romanization })}
              >
                Romanización en letras: {settings.lyrics_romanization ? "Activada" : "Desactivada"}
              </button>
            </div>
          </div>

          <div className="glass-panel">
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 10 }}>
              Preferencias de letras sincronizadas
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ fontSize: 13, minWidth: 140 }}>Offset por defecto</span>
                <input
                  type="range"
                  className="range-slider"
                  min={-3000}
                  max={3000}
                  step={100}
                  value={settings.lyrics_offset_ms}
                  onChange={(e) => onUpdateSettings({ lyrics_offset_ms: Number(e.target.value) })}
                />
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, minWidth: 56, textAlign: "right" }}>
                  {(settings.lyrics_offset_ms / 1000).toFixed(2)}s
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ fontSize: 13, minWidth: 140 }}>Tamaño de fuente</span>
                <input
                  type="range"
                  className="range-slider"
                  min={0.85}
                  max={1.35}
                  step={0.05}
                  value={settings.lyrics_font_scale}
                  onChange={(e) => onUpdateSettings({ lyrics_font_scale: Number(e.target.value) })}
                />
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, minWidth: 56, textAlign: "right" }}>
                  {Math.round(settings.lyrics_font_scale * 100)}%
                </span>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === "integrations" && (
        <>
          {onOpenJam && (
            <div className="glass-panel" style={{ marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15 }}>
                  <Wallpaper size={16} color="var(--accent)" />
                  Jam & Control Remoto LAN (QR)
                </div>
                <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginTop: 2 }}>
                  {jamActive
                    ? "Sala Jam activa ahora mismo en tu red Wi-Fi."
                    : "Comparte cola colaborativa, voto de salto y control móvil por código QR."}
                </div>
              </div>
              <button type="button" className="glass-btn primary" onClick={onOpenJam}>
                <Radio size={14} />
                {jamActive ? "Ver sala activa" : "Abrir Jam & Remoto"}
              </button>
            </div>
          )}

          {/* Discord RPC */}
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15 }}>
                <Gamepad2 size={17} color="#5865F2" />
                Discord Rich Presence (IPC Nativo en Rust)
              </div>
              <button
                type="button"
                className={`glass-btn ${settings.discord_rpc_enabled ? "primary" : ""}`}
                onClick={() =>
                  onUpdateSettings({ discord_rpc_enabled: !settings.discord_rpc_enabled })
                }
              >
                {settings.discord_rpc_enabled ? "Activado" : "Desactivado"}
              </button>
            </div>
            <p style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginBottom: 12 }}>
              Muestra lo que escuchas en Spotify, YouTube Music o archivos locales directamente en tu perfil de Discord.
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                className={`glass-btn ${settings.discord_show_album ? "primary" : ""}`}
                onClick={() =>
                  onUpdateSettings({ discord_show_album: !settings.discord_show_album })
                }
              >
                Mostrar álbum: {settings.discord_show_album ? "Sí" : "No"}
              </button>
              <div className="pill-tabs" style={{ marginBottom: 0 }}>
                {(
                  [
                    ["source", "Insignia: Fuente"],
                    ["rustify", "Insignia: Rustify"],
                    ["none", "Sin insignia"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`pill-tab ${settings.discord_small_badge === id ? "active" : ""}`}
                    onClick={() => onUpdateSettings({ discord_small_badge: id })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Scrobbling */}
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>
              Scrobbling (Last.fm · ListenBrainz · Maloja)
            </div>
            <p style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginBottom: 12 }}>
              Registra tus reproducciones al superar la mitad de la pista o 4 minutos.
              {scrobbleInfo?.last_scrobble ? ` Último scrobble: ${scrobbleInfo.last_scrobble}` : ""}
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink-secondary)" }}>
                Last.fm {settings.lastfm_username ? `· Conectado como ${settings.lastfm_username}` : ""}
              </div>
              {!settings.lastfm_session_key ? (
                <>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      type="text"
                      className="text-input"
                      value={settings.lastfm_api_key}
                      onChange={(e) => onUpdateSettings({ lastfm_api_key: e.target.value })}
                      placeholder="Last.fm API Key"
                      style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12 }}
                    />
                    <input
                      type="password"
                      className="text-input"
                      value={settings.lastfm_api_secret}
                      onChange={(e) => onUpdateSettings({ lastfm_api_secret: e.target.value })}
                      placeholder="Last.fm API Secret"
                      style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12 }}
                    />
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="glass-btn"
                      disabled={lfmBusy || !settings.lastfm_api_key.trim() || !settings.lastfm_api_secret.trim()}
                      onClick={async () => {
                        setLfmBusy(true);
                        try {
                          const [tok, url] = await api.lastfmBeginAuth(
                            settings.lastfm_api_key,
                            settings.lastfm_api_secret
                          );
                          setLfmToken(tok);
                          await openExternal(url);
                          onShowToast("Autoriza Rustify en Last.fm y pulsa Completar vinculación");
                        } catch (e) {
                          onShowToast(String(e));
                        } finally {
                          setLfmBusy(false);
                        }
                      }}
                    >
                      <ExternalLink size={13} />
                      1. Autorizar en Last.fm
                    </button>
                    {lfmToken && (
                      <button
                        type="button"
                        className="glass-btn primary"
                        disabled={lfmBusy}
                        onClick={async () => {
                          setLfmBusy(true);
                          try {
                            const [sk, user] = await api.lastfmCompleteAuth(
                              settings.lastfm_api_key,
                              settings.lastfm_api_secret,
                              lfmToken
                            );
                            onUpdateSettings({ lastfm_session_key: sk, lastfm_username: user });
                            setLfmToken(null);
                            onShowToast(`Last.fm vinculado como ${user}`);
                          } catch (e) {
                            onShowToast(String(e));
                          } finally {
                            setLfmBusy(false);
                          }
                        }}
                      >
                        2. Completar vinculación
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div>
                  <button
                    type="button"
                    className="glass-btn"
                    onClick={() => onUpdateSettings({ lastfm_session_key: "", lastfm_username: "" })}
                  >
                    Desconectar Last.fm ({settings.lastfm_username})
                  </button>
                </div>
              )}

              <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink-secondary)", marginTop: 4 }}>
                ListenBrainz & Maloja
              </div>
              <input
                type="password"
                className="text-input"
                value={settings.listenbrainz_token}
                onChange={(e) => onUpdateSettings({ listenbrainz_token: e.target.value })}
                placeholder="ListenBrainz User Token (opcional)"
                style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
              />
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  type="text"
                  className="text-input"
                  value={settings.maloja_url}
                  onChange={(e) => onUpdateSettings({ maloja_url: e.target.value })}
                  placeholder="URL de Maloja (ej. http://localhost:42010)"
                  style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12 }}
                />
                <input
                  type="password"
                  className="text-input"
                  value={settings.maloja_api_key}
                  onChange={(e) => onUpdateSettings({ maloja_api_key: e.target.value })}
                  placeholder="Maloja API Key"
                  style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12 }}
                />
              </div>
            </div>
          </div>

          <div className="glass-panel">
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>
              Atajos de teclado globales
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: "10px 24px",
                fontSize: 13,
                color: "var(--ink-secondary)",
              }}
            >
              <div><span className="kbd-hint">Espacio</span> Reproducir / Pausar</div>
              <div><span className="kbd-hint">Ctrl P</span> Paleta de comandos</div>
              <div><span className="kbd-hint">Ctrl K</span> / <span className="kbd-hint">/</span> Búsqueda unificada</div>
              <div><span className="kbd-hint">Ctrl → / ←</span> Pista siguiente / anterior</div>
              <div><span className="kbd-hint">Shift → / ←</span> Saltar ±10 s</div>
              <div><span className="kbd-hint">M</span> Silenciar audio</div>
              <div><span className="kbd-hint">F</span> Fullscreen Apple Music</div>
              <div><span className="kbd-hint">L</span> Letras sincronizadas</div>
              <div><span className="kbd-hint">Q</span> Cola de reproducción</div>
              <div><span className="kbd-hint">W</span> Fondos Wallpaper Engine</div>
              <div><span className="kbd-hint">Z</span> Modo Zen</div>
              <div><span className="kbd-hint">Alt 1..6</span> Cambiar de sección</div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
