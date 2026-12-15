import React, { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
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
  Square,
  Wallpaper,
} from "lucide-react";
import { api, isTauriRuntime } from "../api";
import type {
  AppSettings,
  ScrobbleStatus,
  SoloistStatus,
  WallpaperEngineStatus,
} from "../types";

const SOLOIST_KEY_URL = "https://developer.spotify.com/dashboard/soloist";
const SPOTIFY_DASHBOARD_URL = "https://developer.spotify.com/dashboard";

const THEME_SWATCHES: { id: string; label: string; color: string; bg: string }[] = [
  { id: "adaptive", label: "Obsidian V2 (Adaptativo)", color: "#2dd4bf", bg: "#07090f" },
  { id: "aurora", label: "Aurora Boreal", color: "#2dd4bf", bg: "#060b16" },
  { id: "sunset", label: "Amber Sunset", color: "#fb923c", bg: "#120b09" },
  { id: "midnight", label: "Medianoche", color: "#6366f1", bg: "#080c18" },
  { id: "oled", label: "OLED Puro", color: "#ffffff", bg: "#000000" },
  { id: "nord", label: "Nord Ártico", color: "#88c0d0", bg: "#141922" },
  { id: "rose", label: "Rosa Neón", color: "#f43f5e", bg: "#140910" },
  { id: "emerald", label: "Esmeralda", color: "#10b981", bg: "#07120e" },
];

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
  clientId,
  redirectUri,
  spotifyConnected,
  spotifyUser,
  spotifyProduct,
  soloistApiKey,
  soloistExePath,
  soloistStatus,
  builtinReady = false,
  weStatus,
  jamActive = false,
  guestMode = false,
  onUpdateSettings,
  onShowToast,
  onLogin,
  onRefreshSession,
  onLoginWithRefreshToken,
  onLogout,
  onStartSoloist,
  onStopSoloist,
  onActivateSoloist,
  onConnectBuiltin,
  onDisconnectBuiltin,
  onOpenSpotifyDesktop,
  onOpenLoginWizard,
  onOpenJam,
  onAddLocalFolder,
  onRescanLocal,
}) => {
  const [tab, setTab] = useState<"accounts" | "audio" | "appearance" | "integrations">("accounts");
  const [inputCid, setInputCid] = useState(clientId);
  const [inputRedirect, setInputRedirect] = useState(
    redirectUri || "http://127.0.0.1:5173/callback"
  );
  const [inputRefreshToken, setInputRefreshToken] = useState("");
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [inputSoloKey, setInputSoloKey] = useState(soloistApiKey);
  const [inputSoloExe, setInputSoloExe] = useState(soloistExePath);
  const [busy, setBusy] = useState(false);
  const [soloBusy, setSoloBusy] = useState(false);
  const [builtinBusy, setBuiltinBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [autostart, setAutostart] = useState(settings.open_at_login);
  const [scrobbleInfo, setScrobbleInfo] = useState<ScrobbleStatus | null>(null);
  const [lfmToken, setLfmToken] = useState<string | null>(null);
  const [lfmBusy, setLfmBusy] = useState(false);

  useEffect(() => {
    void api.getAutostartEnabled().then(setAutostart).catch(() => {});
    void api.scrobbleStatus().then(setScrobbleInfo).catch(() => {});
  }, []);

  useEffect(() => {
    if (clientId) setInputCid(clientId);
  }, [clientId]);

  useEffect(() => {
    if (redirectUri) setInputRedirect(redirectUri);
  }, [redirectUri]);

  useEffect(() => {
    if (soloistApiKey) setInputSoloKey(soloistApiKey);
  }, [soloistApiKey]);

  useEffect(() => {
    if (soloistExePath) setInputSoloExe(soloistExePath);
  }, [soloistExePath]);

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

  const handleCopy = async () => {
    await navigator.clipboard.writeText(inputRedirect);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleConnect = async () => {
    setBusy(true);
    try {
      await onLogin(inputCid, "", inputRedirect);
    } finally {
      setBusy(false);
    }
  };

  const handleStartSoloist = async () => {
    setSoloBusy(true);
    try {
      await onStartSoloist(inputSoloKey, inputSoloExe);
    } finally {
      setSoloBusy(false);
    }
  };

  const handleStopSoloist = async () => {
    setSoloBusy(true);
    try {
      await onStopSoloist();
    } finally {
      setSoloBusy(false);
    }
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
              <span className={`health-dot ${soloistStatus?.paired ? "ok" : soloistStatus?.running ? "warn" : "off"}`} />
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>Spotify Soloist</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  {soloistStatus?.paired
                    ? `Conectado (${soloistStatus.stream_quality || "Lossless"})`
                    : soloistStatus?.running
                      ? "Esperando vinculación"
                      : "Opcional (Inactivo)"}
                </div>
              </div>
            </div>
            <div className="health-card">
              <span className={`health-dot ${spotifyConnected ? "ok" : "off"}`} />
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>Spotify Web API</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                  {spotifyConnected ? spotifyUser || "Autorizada" : "Sin sesión (Opcional)"}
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

          {/* Built-in Rust 320k librespot Player (1-click, no Spotify Desktop required) */}
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15 }}>
                <Play size={16} color="var(--accent)" />
                Reproductor Integrado en Rust (320 kbps Ogg · 1 clic)
              </div>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: builtinReady ? "rgba(29, 185, 84, 0.18)" : "rgba(255, 255, 255, 0.08)",
                  color: builtinReady ? "#3be477" : "var(--ink-secondary)",
                }}
              >
                {builtinReady ? "Activo · 320k Gapless" : "Disponible"}
              </span>
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-secondary)", lineHeight: 1.55, marginBottom: 12 }}>
              Reproduce pistas de Spotify directamente dentro de Rustify usando el motor nativo <code>librespot</code> en Rust con precarga gapless y sin necesitar Spotify Desktop ni clave Soloist (requiere Spotify Premium).
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {onConnectBuiltin && (
                <button
                  type="button"
                  className={`glass-btn ${builtinReady ? "" : "primary"}`}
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
                  {builtinBusy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                  {builtinReady ? "Reconectar motor Rust 320k" : "Activar Reproductor Integrado (1 clic)"}
                </button>
              )}
              {builtinReady && onDisconnectBuiltin && (
                <button
                  type="button"
                  className="glass-btn"
                  disabled={builtinBusy}
                  onClick={async () => {
                    setBuiltinBusy(true);
                    try {
                      await onDisconnectBuiltin();
                    } finally {
                      setBuiltinBusy(false);
                    }
                  }}
                >
                  <Square size={13} />
                  Desconectar
                </button>
              )}
            </div>
          </div>

          {/* Soloist */}
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15 }}>
                <Radio size={17} color="#1DB954" />
                Spotify Soloist (Lossless 24-bit oficial)
              </div>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: soloistStatus?.paired
                    ? "rgba(29, 185, 84, 0.18)"
                    : soloistStatus?.running
                      ? "rgba(251, 191, 36, 0.16)"
                      : "rgba(255, 255, 255, 0.08)",
                  color: soloistStatus?.paired
                    ? "#3be477"
                    : soloistStatus?.running
                      ? "#fde68a"
                      : "var(--ink-secondary)",
                }}
              >
                {soloistStatus?.paired
                  ? `Listo · ${soloistStatus.stream_quality || "Lossless"}`
                  : soloistStatus?.running
                    ? "Esperando vinculación en Spotify"
                    : soloistStatus?.installed
                      ? "Instalado (Apagado)"
                      : "Descarga automática"}
              </span>
            </div>

            <p style={{ fontSize: 13, color: "var(--ink-secondary)", lineHeight: 1.55, marginBottom: 12 }}>
              Ejecuta el receptor oficial de Spotify como <strong>"{soloistStatus?.device_name || "Rustify Soloist"}"</strong> sobre WebSocket local.
            </p>

            {soloistStatus?.running && !soloistStatus?.paired && (
              <div className="pairing-box" style={{ marginBottom: 12 }}>
                <div className="pairing-title">
                  <Loader2 size={14} className="spin" />
                  Vinculación única requerida por Spotify Soloist
                </div>
                <p className="pairing-desc">
                  Abre Spotify Desktop o móvil en la misma red y selecciona{" "}
                  <strong>{soloistStatus.device_name}</strong> en la lista de dispositivos.
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="glass-btn primary" onClick={() => void onActivateSoloist()}>
                    <RefreshCw size={13} />
                    Comprobar / Transferir a Soloist
                  </button>
                  <button type="button" className="glass-btn" onClick={onOpenSpotifyDesktop}>
                    Abrir Spotify Desktop
                  </button>
                </div>
              </div>
            )}

            {soloistStatus?.last_error && (
              <div className="login-error" style={{ marginBottom: 12 }}>
                {soloistStatus.last_error}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                  Clave personal de Spotify Soloist:
                </span>
                <button
                  type="button"
                  className="section-link"
                  onClick={() => void openExternal(SOLOIST_KEY_URL)}
                >
                  <ExternalLink size={12} />
                  Obtener clave
                </button>
              </div>

              <input
                type="password"
                className="text-input"
                value={inputSoloKey}
                onChange={(e) => setInputSoloKey(e.target.value)}
                placeholder="Pega tu Soloist API Key..."
                style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}
              />

              <input
                type="text"
                className="text-input"
                value={inputSoloExe}
                onChange={(e) => setInputSoloExe(e.target.value)}
                placeholder={soloistStatus?.exe_path || "Ruta de soloist.exe (opcional — descarga automática)"}
                style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
              />

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
                <button
                  type="button"
                  className="glass-btn primary"
                  disabled={soloBusy || !inputSoloKey.trim()}
                  onClick={() => void handleStartSoloist()}
                >
                  <Play size={14} fill="currentColor" />
                  {soloBusy
                    ? "Iniciando..."
                    : soloistStatus?.running
                      ? "Reiniciar Soloist"
                      : "Iniciar Spotify Soloist"}
                </button>

                {soloistStatus?.running && (
                  <>
                    <button type="button" className="glass-btn" onClick={() => void onActivateSoloist()}>
                      <CheckCircle2 size={14} color="#3be477" />
                      Transferir reproducción aquí
                    </button>
                    <button type="button" className="glass-btn" disabled={soloBusy} onClick={() => void handleStopSoloist()}>
                      <Square size={13} fill="currentColor" />
                      Cerrar sesión en Rustify
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Web API Account */}
          <div className="glass-panel">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
              <div style={{ fontWeight: 600, fontSize: 15 }}>
                Cuenta Spotify (Catálogo, Búsqueda y Playlists)
              </div>
              {!spotifyConnected && (
                <button
                  type="button"
                  className="section-link"
                  onClick={() => void openExternal(SPOTIFY_DASHBOARD_URL)}
                >
                  <ExternalLink size={12} />
                  Spotify Developer Dashboard
                </button>
              )}
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-secondary)", lineHeight: 1.55, marginBottom: 14 }}>
              Autoriza en Spotify la lectura de tu biblioteca y playlists privadas.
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
                    Conectado como {spotifyUser || "Usuario"}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginTop: 2 }}>
                    Plan: {spotifyProduct || "Spotify"} · Web API activa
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
                    {refreshBusy ? "Renovando…" : "Renovar token"}
                  </button>
                  <button type="button" className="glass-btn" onClick={() => void onLogout()}>
                    <LogOut size={14} />
                    Cerrar sesión
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type="text"
                    className="text-input"
                    value={inputRedirect}
                    onChange={(e) => setInputRedirect(e.target.value)}
                    style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                  />
                  <button type="button" className="glass-btn" onClick={() => void handleCopy()}>
                    {copied ? <Check size={14} color="#3be477" /> : <Copy size={14} />}
                    {copied ? "Copiado" : "Copiar URI"}
                  </button>
                </div>

                <input
                  type="text"
                  className="text-input"
                  value={inputCid}
                  onChange={(e) => setInputCid(e.target.value)}
                  placeholder="Client ID (32 caracteres hexadecimales)"
                  style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}
                />

                <input
                  type="password"
                  className="text-input"
                  value={inputRefreshToken}
                  onChange={(e) => setInputRefreshToken(e.target.value)}
                  placeholder="Refresh Token (opcional, para conectar sin navegador)"
                  style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                />

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="glass-btn primary"
                    disabled={busy || !inputCid.trim()}
                    onClick={() => void handleConnect()}
                  >
                    <LogIn size={14} />
                    {busy ? "Esperando a Spotify…" : "Autorizar biblioteca"}
                  </button>
                  {inputRefreshToken.trim() && (
                    <button
                      type="button"
                      className="glass-btn"
                      disabled={refreshBusy || !inputCid.trim()}
                      onClick={async () => {
                        setRefreshBusy(true);
                        try {
                          await onLoginWithRefreshToken(inputCid, inputRefreshToken);
                          setInputRefreshToken("");
                        } finally {
                          setRefreshBusy(false);
                        }
                      }}
                    >
                      <RefreshCw size={13} />
                      {refreshBusy ? "Conectando…" : "Conectar con Refresh Token"}
                    </button>
                  )}
                </div>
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
          <div className="glass-panel" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15, marginBottom: 12 }}>
              <Palette size={17} color="var(--accent)" />
              Paleta de colores v2.0
            </div>
            <div className="theme-swatch-grid" style={{ marginBottom: 14 }}>
              {THEME_SWATCHES.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  className={`theme-swatch-card ${settings.theme_preset === sw.id ? "active" : ""}`}
                  onClick={() => onUpdateSettings({ theme_preset: sw.id })}
                >
                  <span
                    className="theme-swatch-dot"
                    style={{ background: `linear-gradient(135deg, ${sw.color} 0%, ${sw.bg} 100%)` }}
                  />
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>{sw.label}</span>
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                className={`glass-btn ${settings.adaptive_theme ? "primary" : ""}`}
                onClick={() => onUpdateSettings({ adaptive_theme: !settings.adaptive_theme })}
              >
                Acento dinámico por carátula: {settings.adaptive_theme ? "Activado" : "Desactivado"}
              </button>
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
