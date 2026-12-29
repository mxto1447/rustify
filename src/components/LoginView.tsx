import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Headphones,
  Loader2,
  Maximize2,
  Minus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { api, isTauriRuntime } from "../api";
import rustifyLogo from "../assets/rustify-logo.png";
import type { DeviceLoginStart, MystifyEngineStatus } from "../types";

interface Props {
  spotifyConnected: boolean;
  spotifyUser: string | null;
  engineStatus: MystifyEngineStatus | null;
  onConnected: (userName: string | null, product: string | null) => Promise<void>;
  onContinueWithoutSpotify: () => void;
}

export function LoginView({
  spotifyConnected,
  spotifyUser,
  engineStatus,
  onConnected,
  onContinueWithoutSpotify,
}: Props) {
  const [deviceCode, setDeviceCode] = useState<DeviceLoginStart | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  async function tryDesktopAutoLogin() {
    setAutoBusy(true);
    setError("");
    setStatusMsg("Detectando sesión nativa de Spotify…");
    try {
      const st = await api.mystifyTryAutoLogin();
      if (st.connected) {
        setStatusMsg(`Conectado como ${st.user_name || "Spotify"}`);
        await onConnected(st.user_name, st.product);
      } else {
        setError("No se encontró sesión guardada. Usa el botón 'Iniciar sesión con Spotify'.");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setAutoBusy(false);
    }
  }

  async function startDeviceFlow() {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setBusy(true);
    setError("");
    setStatusMsg("Solicitando código de autorización a Spotify…");
    try {
      if (!isTauriRuntime()) {
        await onConnected("Listener", "premium");
        return;
      }
      const started = await api.mystifyStartDeviceLogin();
      setDeviceCode(started);
      setStatusMsg("Aprueba el inicio de sesión en tu navegador. Esta ventana se conectará automáticamente.");

      const targetUrl = started.verification_uri_complete || started.verification_uri;
      if (targetUrl) {
        void openUrl(targetUrl).catch(() => {});
      }

      const pollLoop = async (waitSec: number) => {
        try {
          const res = await api.mystifyPollDeviceLogin(started.device_code);
          if (res.status === "approved") {
            setStatusMsg(`¡Conectado como ${res.user_name || "Spotify"}!`);
            setBusy(false);
            await onConnected(res.user_name, res.product);
            return;
          }
          if (res.status === "expired") {
            setError("El código expiró. Pulsa de nuevo para generar uno nuevo.");
            setDeviceCode(null);
            setBusy(false);
            return;
          }
          if (res.status === "denied") {
            setError("Autorización cancelada en Spotify.");
            setDeviceCode(null);
            setBusy(false);
            return;
          }
          const nextWait = res.status === "slow_down" ? Math.min(waitSec + 5, 20) : waitSec;
          pollTimerRef.current = window.setTimeout(() => void pollLoop(nextWait), nextWait * 1000);
        } catch (e) {
          setError(String(e));
          setBusy(false);
        }
      };

      const initialInterval = Math.max(3, started.interval || 5);
      pollTimerRef.current = window.setTimeout(() => void pollLoop(initialInterval), initialInterval * 1000);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  async function copyUserCode() {
    if (!deviceCode?.user_code) return;
    try {
      await navigator.clipboard.writeText(deviceCode.user_code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }

  return (
    <div className="login-screen mystify-login-screen">
      <header className="login-topbar" data-tauri-drag-region>
        <span className="login-topbar-brand" data-tauri-drag-region>
          Rustify · Mystify Native Engine
        </span>
        {isTauriRuntime() && (
          <div className="window-controls">
            <button aria-label="Minimizar" onClick={() => void getCurrentWindow().minimize()}>
              <Minus size={14} />
            </button>
            <button
              aria-label="Maximizar o restaurar"
              onClick={() => void getCurrentWindow().toggleMaximize()}
            >
              <Maximize2 size={14} />
            </button>
            <button aria-label="Cerrar" onClick={() => void getCurrentWindow().close()}>
              <X size={14} />
            </button>
          </div>
        )}
      </header>

      <main className="login-center">
        <div className="login-card mystify-login-card">
          <img src={rustifyLogo} alt="Rustify" className="login-logo" />
          <div className="mystify-login-badge">
            <Sparkles size={12} />
            <span>Motor Rust Nativo · Sin Soloist · Sin Claves de Desarrollador</span>
          </div>
          <h1 className="login-heading">Inicia sesión en Spotify</h1>
          <p className="login-subtitle">
            Reproducción directa en Rust (FLAC Lossless / 320 kbps Ogg / Free y Premium), letras palabra a palabra, ecualizador de 12 bandas, Pitch/Key Shifter y fondos de Wallpaper Engine.
          </p>

          {spotifyConnected && (
            <div className="login-step-done" style={{ marginBottom: 12 }}>
              <CheckCircle2 size={16} color="#3be477" />
              <span>Conectado como {spotifyUser || "Spotify"}</span>
            </div>
          )}

          {deviceCode ? (
            <div className="mystify-device-code-box">
              <div className="mystify-device-code-label">Código de verificación</div>
              <div className="mystify-device-code-row">
                <code className="mystify-device-code-value">{deviceCode.user_code}</code>
                <button
                  type="button"
                  className="glass-btn"
                  onClick={() => void copyUserCode()}
                  title="Copiar código"
                >
                  {copied ? <Check size={14} color="#3be477" /> : <Copy size={14} />}
                  <span>{copied ? "Copiado" : "Copiar"}</span>
                </button>
              </div>
              <div className="mystify-device-code-actions">
                <button
                  type="button"
                  className="glass-btn primary"
                  onClick={() =>
                    void openUrl(
                      deviceCode.verification_uri_complete || deviceCode.verification_uri
                    ).catch(() => {})
                  }
                >
                  <ExternalLink size={14} />
                  <span>Abrir Spotify en el navegador</span>
                </button>
                <div className="mystify-device-waiting">
                  <Loader2 size={14} className="spin" />
                  <span>Esperando confirmación…</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="login-actions-stack">
              <button
                type="button"
                className="login-primary-btn mystify-primary-cta"
                disabled={busy || autoBusy}
                onClick={() => void startDeviceFlow()}
              >
                {busy ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
                <span>Iniciar sesión con Spotify (1 clic)</span>
              </button>

              {engineStatus?.dbrts_available && (
                <button
                  type="button"
                  className="glass-btn"
                  style={{ width: "100%", justifyContent: "center", padding: "11px 14px" }}
                  disabled={busy || autoBusy}
                  onClick={() => void tryDesktopAutoLogin()}
                >
                  {autoBusy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                  <span>Usar sesión activa de Spotify Desktop (DPoP automático)</span>
                </button>
              )}
            </div>
          )}

          {statusMsg && !error && (
            <p className="login-subtitle" style={{ marginTop: 10, fontSize: 12.5 }}>
              {statusMsg}
            </p>
          )}

          {error && (
            <p className="login-error" role="alert" style={{ marginTop: 10 }}>
              {error}
            </p>
          )}

          <div className="login-footer-divider" />

          <button
            type="button"
            className="glass-btn"
            style={{ width: "100%", justifyContent: "center", padding: "10px 14px" }}
            onClick={onContinueWithoutSpotify}
          >
            <Headphones size={14} />
            <span>Continuar sin Spotify (YouTube Music, Radio y Archivos Locales)</span>
          </button>
        </div>
      </main>
    </div>
  );
}
