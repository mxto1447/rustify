import React, { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  Headphones,
  Loader2,
  LogIn,
  LogOut,
  Play,
  Radio,
  RefreshCw,
  Square,
} from "lucide-react";
import { isTauriRuntime } from "../api";
import type { SoloistStatus } from "../types";

const SOLOIST_KEY_URL = "https://developer.spotify.com/dashboard/soloist";
const SPOTIFY_DASHBOARD_URL = "https://developer.spotify.com/dashboard";

interface Props {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  spotifyConnected: boolean;
  spotifyUser: string | null;
  spotifyProduct: string | null;
  builtinReady: boolean;
  soloistApiKey: string;
  soloistExePath: string;
  soloistStatus: SoloistStatus | null;
  onLogin: (clientId: string, clientSecret: string, redirectUri: string) => Promise<void>;
  onLogout: () => Promise<void>;
  onConnectBuiltin: () => Promise<void>;
  onStartSoloist: (apiKey: string, exePath: string) => Promise<void>;
  onStopSoloist: () => Promise<void>;
  onActivateSoloist: () => Promise<void>;
  onOpenSpotifyDesktop: () => void;
}

export const SettingsView: React.FC<Props> = ({
  clientId,
  clientSecret,
  redirectUri,
  spotifyConnected,
  spotifyUser,
  spotifyProduct,
  builtinReady,
  soloistApiKey,
  soloistExePath,
  soloistStatus,
  onLogin,
  onLogout,
  onConnectBuiltin,
  onStartSoloist,
  onStopSoloist,
  onActivateSoloist,
  onOpenSpotifyDesktop,
}) => {
  const [inputCid, setInputCid] = useState(clientId);
  const [inputSecret, setInputSecret] = useState(clientSecret);
  const [inputRedirect, setInputRedirect] = useState(
    redirectUri || "http://127.0.0.1:5173/callback"
  );
  const [inputSoloKey, setInputSoloKey] = useState(soloistApiKey);
  const [inputSoloExe, setInputSoloExe] = useState(soloistExePath);
  const [busy, setBusy] = useState(false);
  const [builtinBusy, setBuiltinBusy] = useState(false);
  const [soloBusy, setSoloBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (clientId) setInputCid(clientId);
  }, [clientId]);

  useEffect(() => {
    if (clientSecret) setInputSecret(clientSecret);
  }, [clientSecret]);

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
      await onLogin(inputCid, inputSecret, inputRedirect);
    } finally {
      setBusy(false);
    }
  };

  const handleBuiltin = async () => {
    setBuiltinBusy(true);
    try {
      await onConnectBuiltin();
    } finally {
      setBuiltinBusy(false);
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
          <h2 className="view-title">Ajustes y Motores de Audio</h2>
          <p className="view-subtitle">
            Arquitectura idéntica a Spotifast: tu propia app para catálogo y playlists, más reproducción local nativa por <strong>librespot</strong> o <strong>Spotify Soloist</strong>.
          </p>
        </div>
      </div>

      {/* Engine 1: Built-in Native Rust Player (librespot) */}
      <div className="glass-panel" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15 }}>
              <Cpu size={17} color="#E05A36" />
              Reproductor Integrado en Rust (librespot · 320 kbps)
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-secondary)", marginTop: 6, lineHeight: 1.5 }}>
              Reproduce directamente por tus altavoces sin abrir Spotify Desktop ni emparejar dispositivos en red local. Requiere Spotify Premium.
            </p>
          </div>
          <button
            type="button"
            className={`glass-btn ${builtinReady && !soloistStatus?.paired ? "active" : "primary"}`}
            disabled={builtinBusy}
            onClick={() => void handleBuiltin()}
          >
            {builtinBusy ? <Loader2 size={14} className="spin" /> : <Headphones size={14} />}
            {builtinBusy
              ? "Autorizando..."
              : builtinReady
                ? "Activo · Reconectar"
                : "Activar en 1 clic"}
          </button>
        </div>
      </div>

      {/* Engine 2: Official Spotify Soloist */}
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
                  Apagar Soloist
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
          Usa el Client ID de tu app personal para consultar tu biblioteca y buscar canciones sin errores 429.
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
            <button type="button" className="glass-btn" onClick={() => void onLogout()}>
              <LogOut size={14} />
              Cerrar sesión
            </button>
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

            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="password"
                className="text-input"
                value={inputSecret}
                onChange={(e) => setInputSecret(e.target.value)}
                placeholder="Client Secret (opcional)"
                style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}
              />
              <button
                type="button"
                className="glass-btn primary"
                disabled={busy || !inputCid.trim()}
                onClick={() => void handleConnect()}
              >
                <LogIn size={14} />
                {busy ? "Esperando..." : "Conectar"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Shortcuts */}
      <div className="glass-panel">
        <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>
          Atajos de teclado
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
          <div><span className="kbd-hint">Ctrl K</span> Buscar canción</div>
          <div><span className="kbd-hint">F</span> Fullscreen Apple Music</div>
          <div><span className="kbd-hint">L</span> Letras sincronizadas</div>
          <div><span className="kbd-hint">Q</span> Cola de reproducción</div>
          <div><span className="kbd-hint">W</span> Fondos Wallpaper Engine</div>
          <div><span className="kbd-hint">Z</span> Modo Zen</div>
        </div>
      </div>
    </div>
  );
};
