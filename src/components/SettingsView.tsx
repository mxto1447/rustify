import React, { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  Gamepad2,
  Headphones,
  Loader2,
  LogIn,
  LogOut,
  Palette,
  Play,
  Power,
  Radio,
  RefreshCw,
  Square,
} from "lucide-react";
import { api, isTauriRuntime } from "../api";
import type { AppSettings, ScrobbleStatus, SoloistStatus } from "../types";

const SOLOIST_KEY_URL = "https://developer.spotify.com/dashboard/soloist";
const SPOTIFY_DASHBOARD_URL = "https://developer.spotify.com/dashboard";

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
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onShowToast: (msg: string) => void;
  onLogin: (clientId: string, clientSecret: string, redirectUri: string) => Promise<void>;
  onRefreshSession: () => Promise<void>;
  onLoginWithRefreshToken: (clientId: string, refreshToken: string) => Promise<void>;
  onLogout: () => Promise<void>;
  onStartSoloist: (apiKey: string, exePath: string) => Promise<void>;
  onStopSoloist: () => Promise<void>;
  onActivateSoloist: () => Promise<void>;
  onOpenSpotifyDesktop: () => void;
}

export const SettingsView: React.FC<Props> = ({
  settings,
  clientId,
  clientSecret,
  redirectUri,
  spotifyConnected,
  spotifyUser,
  spotifyProduct,
  soloistApiKey,
  soloistExePath,
  soloistStatus,
  onUpdateSettings,
  onShowToast,
  onLogin,
  onRefreshSession,
  onLoginWithRefreshToken,
  onLogout,
  onStartSoloist,
  onStopSoloist,
  onActivateSoloist,
  onOpenSpotifyDesktop,
}) => {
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

  return (
    <div style={{ maxWidth: 780 }}>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Configuración</div>
          <h2 className="view-title">Cuenta y reproducción</h2>
          <p className="view-subtitle">
            Spotify Soloist conecta tu cuenta al reproductor. Para ver tus playlists privadas, autoriza la biblioteca con esa misma cuenta.
          </p>
        </div>
      </div>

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
          Ejecuta el receptor oficial de Spotify como <strong>"{soloistStatus?.device_name || "Rustify Soloist"}"</strong> sobre WebSocket local. Si aún no está instalado o caduca a los 90 días, Rustify lo descarga automáticamente del CDN oficial de Spotify.
        </p>

        {soloistStatus?.running && !soloistStatus?.paired && (
          <div className="pairing-box" style={{ marginBottom: 12 }}>
            <div className="pairing-title">
              <Loader2 size={14} className="spin" />
              Vinculación única requerida por Spotify Soloist
            </div>
            <p className="pairing-desc">
              Abre Spotify Desktop o móvil en la misma red, reproduce una canción y selecciona{" "}
              <strong>{soloistStatus.device_name}</strong> en la lista de dispositivos. Solo se hace la primera vez.
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="glass-btn primary"
                onClick={() => void onActivateSoloist()}
              >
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
              Obtener clave en developer.spotify.com/dashboard/soloist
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
                <button
                  type="button"
                  className="glass-btn"
                  onClick={() => void onActivateSoloist()}
                >
                  <CheckCircle2 size={14} color="#3be477" />
                  Transferir reproducción aquí
                </button>
                <button
                  type="button"
                  className="glass-btn"
                  disabled={soloBusy}
                  onClick={() => void handleStopSoloist()}
                >
                  <Square size={13} fill="currentColor" />
                  Cerrar sesión en Rustify
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Web API Account */}
      <div className="glass-panel" style={{ marginBottom: 16 }}>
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
              Abrir Spotify Developer Dashboard
            </button>
          )}
        </div>
        <p style={{ fontSize: 13, color: "var(--ink-secondary)", lineHeight: 1.55, marginBottom: 14 }}>
          Soloist controla la reproducción. Autoriza en Spotify la lectura de tu biblioteca con la misma cuenta que vinculaste al reproductor.
        </p>

        {spotifyConnected ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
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
                {refreshBusy ? "Renovando…" : "Renovar token (Refresh)"}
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

      {/* Apariencia y Temas Adaptativos (Sonora) */}
      <div className="glass-panel" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15, marginBottom: 8 }}>
          <Palette size={17} color="var(--accent)" />
          Apariencia y Temas Adaptativos
        </div>
        <div className="pill-tabs" style={{ marginBottom: 12 }}>
          {(
            [
              ["adaptive", "Adaptativo"],
              ["midnight", "Medianoche"],
              ["oled", "OLED Negro"],
              ["nord", "Nord Frío"],
              ["rose", "Rosa Oscuro"],
              ["emerald", "Esmeralda"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`pill-tab ${settings.theme_preset === id ? "active" : ""}`}
              onClick={() => onUpdateSettings({ theme_preset: id })}
            >
              {label}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button
            type="button"
            className={`glass-btn ${settings.adaptive_theme ? "primary" : ""}`}
            onClick={() => onUpdateSettings({ adaptive_theme: !settings.adaptive_theme })}
          >
            Color de acento desde carátula: {settings.adaptive_theme ? "Activado" : "Desactivado"}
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

      {/* Discord Rich Presence */}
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
          Muestra lo que escuchas en Spotify, YouTube Music o archivos locales directamente en tu perfil de Discord sin procesos extra.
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

      {/* Scrobbling (Last.fm, ListenBrainz, Maloja) */}
      <div className="glass-panel" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>
          Scrobbling (Last.fm · ListenBrainz · Maloja)
        </div>
        <p style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginBottom: 12 }}>
          Registra automáticamente tus reproducciones al superar la mitad de la pista o 4 minutos.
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

      {/* Sistema y Atajos */}
      <div className="glass-panel">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15 }}>
            <Power size={16} color="var(--accent)" />
            Sistema, Bandeja y Atajos de teclado
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={`glass-btn ${settings.minimize_to_tray ? "primary" : ""}`}
              onClick={() => {
                const next = !settings.minimize_to_tray;
                onUpdateSettings({ minimize_to_tray: next });
                onShowToast(
                  next
                    ? "Cerrar ventana ocultará Rustify en la bandeja del sistema"
                    : "Cerrar ventana cerrará la aplicación completamente"
                );
              }}
            >
              Minimizar a bandeja: {settings.minimize_to_tray ? "Sí" : "No"}
            </button>
            <button
              type="button"
              className={`glass-btn ${settings.ytm_auto_radio ? "primary" : ""}`}
              onClick={() => {
                const next = !settings.ytm_auto_radio;
                onUpdateSettings({ ytm_auto_radio: next });
                onShowToast(
                  next
                    ? "Auto-Radio por recomendación activada en YouTube Music"
                    : "Auto-Radio de YouTube Music desactivada"
                );
              }}
            >
              Auto-Radio YTM: {settings.ytm_auto_radio ? "Activa" : "Manual"}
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
          <div><span className="kbd-hint">Ctrl P</span> Paleta de comandos Sonora</div>
          <div><span className="kbd-hint">Ctrl K</span> / <span className="kbd-hint">/</span> Buscar canción</div>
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
    </div>
  );
};
