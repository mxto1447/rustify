import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  LogIn,
  Maximize2,
  Minus,
  Radio,
  RefreshCw,
  Square,
  X,
} from "lucide-react";
import { isTauriRuntime } from "../api";
import rustifyLogo from "../assets/rustify-logo.png";
import type { SoloistStatus } from "../types";

const SPOTIFY_DASHBOARD_URL = "https://developer.spotify.com/dashboard";
const SOLOIST_KEY_URL = "https://developer.spotify.com/dashboard/soloist";

interface Props {
  spotifyConnected: boolean;
  spotifyUser: string | null;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  soloistApiKey: string;
  soloistExePath: string;
  soloistStatus: SoloistStatus | null;
  builtinReady: boolean;
  onLoginWebApi: (clientId: string, clientSecret: string, redirectUri: string) => Promise<void>;
  onStartSoloist: (apiKey: string, exePath: string) => Promise<void>;
  onActivateSoloist: () => Promise<void>;
  onConnectBuiltin: () => Promise<void>;
  onOpenSpotifyDesktop: () => void;
  onSkipToApp: () => void;
}

export const LoginView: React.FC<Props> = ({
  spotifyConnected,
  spotifyUser,
  clientId,
  clientSecret,
  redirectUri,
  soloistApiKey,
  soloistExePath,
  soloistStatus,
  onLoginWebApi,
  onStartSoloist,
  onActivateSoloist,
  onConnectBuiltin,
  onOpenSpotifyDesktop,
  onSkipToApp,
}) => {
  const [inputCid, setInputCid] = useState(clientId);
  const [inputSecret, setInputSecret] = useState(clientSecret);
  const [inputRedirect, setInputRedirect] = useState(
    redirectUri || "http://127.0.0.1:5173/callback"
  );
  const [inputSoloKey, setInputSoloKey] = useState(soloistApiKey);
  const [showSoloKey, setShowSoloKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busyWeb, setBusyWeb] = useState(false);
  const [busySoloist, setBusySoloist] = useState(false);
  const [busyBuiltin, setBusyBuiltin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isMax, setIsMax] = useState(false);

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

  const openExternal = async (url: string) => {
    if (isTauriRuntime()) {
      try {
        await openUrl(url);
        return;
      } catch {
        // fallback below
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleCopyRedirect = async () => {
    await navigator.clipboard.writeText(inputRedirect);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleMinimize = () => {
    if (isTauriRuntime()) void getCurrentWindow().minimize();
  };

  const handleToggleMax = async () => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setIsMax(await win.isMaximized());
  };

  const handleClose = () => {
    if (isTauriRuntime()) void getCurrentWindow().close();
  };

  const handleWebLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputCid.trim() || busyWeb) return;
    setBusyWeb(true);
    setError(null);
    try {
      await onLoginWebApi(inputCid.trim(), inputSecret.trim(), inputRedirect.trim());
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyWeb(false);
    }
  };

  const handleSoloistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputSoloKey.trim() || busySoloist) return;
    setBusySoloist(true);
    setError(null);
    try {
      await onStartSoloist(inputSoloKey.trim(), soloistExePath);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusySoloist(false);
    }
  };

  const handleBuiltinClick = async () => {
    if (busyBuiltin) return;
    setBusyBuiltin(true);
    setError(null);
    try {
      await onConnectBuiltin();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyBuiltin(false);
    }
  };

  const waitingForSoloistPair = Boolean(soloistStatus?.running && !soloistStatus?.paired);

  return (
    <div className="login-screen">
      <header className="login-topbar" data-tauri-drag-region>
        <div className="login-topbar-brand" data-tauri-drag-region>
          <span className="login-rust-dot" />
          <span>Rustify</span>
        </div>
        <div className="titlebar-actions">
          <button type="button" className="win-btn" onClick={handleMinimize} title="Minimizar">
            <Minus size={14} />
          </button>
          <button type="button" className="win-btn" onClick={handleToggleMax} title="Maximizar">
            {isMax ? <Maximize2 size={12} /> : <Square size={12} />}
          </button>
          <button type="button" className="win-btn close" onClick={handleClose} title="Cerrar">
            <X size={14} />
          </button>
        </div>
      </header>

      <div className="login-center">
        {!spotifyConnected ? (
          /* STEP 1: PERSONAL SPOTIFY APP SIGN-IN (Same architecture as Spotifast) */
          <form className="login-card" onSubmit={(e) => void handleWebLogin(e)}>
            <div className="login-header-row">
              <div className="login-logo-wrap">
                <img src={rustifyLogo} alt="Rustify" className="login-logo" />
              </div>
              <div className="login-step-indicator">Paso 1 de 2 · Catálogo y Biblioteca</div>
              <h1 className="login-heading">Conecta tu cuenta de Spotify</h1>
              <p className="login-subtitle">
                Registra una app gratuita en Spotify Developer para cargar tus playlists, favoritos y búsqueda sin límites de cuota.
              </p>
            </div>

            <div className="login-steps">
              <div className="login-step-box">
                <div className="login-step-head">
                  <span className="login-step-badge">1</span>
                  <div style={{ flex: 1 }}>
                    <div className="login-step-title">Crea tu app en Spotify Developer</div>
                    <div className="login-step-desc">
                      Pega esta Redirect URI exacta en los ajustes de tu app:
                    </div>
                  </div>
                  <button
                    type="button"
                    className="glass-btn"
                    onClick={() => void openExternal(SPOTIFY_DASHBOARD_URL)}
                  >
                    <ExternalLink size={13} />
                    Abrir Dashboard
                  </button>
                </div>

                <div className="login-copy-row">
                  <input
                    type="text"
                    className="text-input"
                    value={inputRedirect}
                    onChange={(e) => setInputRedirect(e.target.value)}
                    style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                  />
                  <button
                    type="button"
                    className="glass-btn"
                    onClick={() => void handleCopyRedirect()}
                  >
                    {copied ? <Check size={14} color="#1DB954" /> : <Copy size={14} />}
                    {copied ? "Copiada" : "Copiar"}
                  </button>
                </div>
              </div>

              <div className="login-step-box">
                <div className="login-step-head">
                  <span className="login-step-badge">2</span>
                  <div>
                    <div className="login-step-title">Pega tu Client ID (32 caracteres)</div>
                    <div className="login-step-desc">
                      No hace falta Client Secret (autenticación local PKCE).
                    </div>
                  </div>
                </div>

                <input
                  type="text"
                  className="text-input"
                  value={inputCid}
                  onChange={(e) => setInputCid(e.target.value)}
                  placeholder="Ej: 34c285eb57f54a199c8e..."
                  style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}
                  autoFocus
                />

                <input
                  type="password"
                  className="text-input"
                  value={inputSecret}
                  onChange={(e) => setInputSecret(e.target.value)}
                  placeholder="Client Secret (opcional)"
                  style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                />
              </div>
            </div>

            {error && <div className="login-error">{error}</div>}

            <button
              type="submit"
              className="login-primary-btn"
              disabled={busyWeb || !inputCid.trim()}
            >
              {busyWeb ? <Loader2 size={16} className="spin" /> : <LogIn size={16} />}
              {busyWeb ? "Esperando confirmación en el navegador..." : "Iniciar sesión con Spotify"}
            </button>

            <button type="button" className="login-guest-btn" onClick={onSkipToApp}>
              <Headphones size={14} />
              Usar solo con música local
            </button>
          </form>
        ) : (
          /* STEP 2: CHOOSE AUDIO ENGINE — SOLOIST OR BUILT-IN LIBRESPOT (Exact Spotifast flow!) */
          <div className="login-card login-card-wide">
            <div className="login-header-row">
              <div className="login-connected-pill">
                <CheckCircle2 size={14} />
                <span>Sesión iniciada como {spotifyUser || "Spotify"}</span>
              </div>
              <div className="login-step-indicator">Paso 2 de 2 · Salida de audio nativa</div>
              <h1 className="login-heading">Elige tu reproductor local</h1>
              <p className="login-subtitle">
                Igual que en Spotifast, puedes usar el motor oficial <strong>Spotify Soloist</strong> (Lossless) o el <strong>Reproductor Integrado en Rust</strong> sin abrir Spotify Desktop.
              </p>
            </div>

            <div className="engine-choice-grid">
              {/* Option A: Built-in Rust Player (Instant 1-click, zero Spotify Desktop needed) */}
              <div className="engine-card recommended">
                <div className="engine-card-top">
                  <div className="engine-icon-box rust">
                    <Cpu size={18} />
                  </div>
                  <span className="engine-tag">Sin abrir Spotify · 1 clic</span>
                </div>
                <h3 className="engine-title">Reproductor Integrado (Rust)</h3>
                <p className="engine-desc">
                  Audio directo a 320 kbps mediante <code>librespot</code>. Se autoriza una sola vez en el navegador y suena al instante sin necesitar otro cliente abierto.
                </p>
                <button
                  type="button"
                  className="login-primary-btn"
                  disabled={busyBuiltin}
                  onClick={() => void handleBuiltinClick()}
                  style={{ marginTop: "auto" }}
                >
                  {busyBuiltin ? <Loader2 size={15} className="spin" /> : <Headphones size={15} />}
                  {busyBuiltin ? "Autorizando en navegador..." : "Activar reproductor integrado"}
                </button>
              </div>

              {/* Option B: Official Spotify Soloist */}
              <form className="engine-card" onSubmit={(e) => void handleSoloistSubmit(e)}>
                <div className="engine-card-top">
                  <div className="engine-icon-box soloist">
                    <Radio size={18} />
                  </div>
                  <span className="engine-tag green">
                    {soloistStatus?.installed ? "Binario listo · Lossless" : "Descarga automática"}
                  </span>
                </div>
                <h3 className="engine-title">Spotify Soloist (Oficial)</h3>
                <p className="engine-desc">
                  Receptor oficial de Spotify hasta 24-bit FLAC. Requiere tu clave personal de Soloist y elegir el dispositivo una vez.
                </p>

                {!waitingForSoloistPair ? (
                  <>
                    <button
                      type="button"
                      className="login-docs-btn"
                      onClick={() => void openExternal(SOLOIST_KEY_URL)}
                    >
                      <ExternalLink size={13} />
                      Solicitar clave personal de Soloist
                    </button>

                    <div className="login-key-wrap">
                      <input
                        type={showSoloKey ? "text" : "password"}
                        className="text-input"
                        value={inputSoloKey}
                        onChange={(e) => setInputSoloKey(e.target.value)}
                        placeholder="Pega tu Soloist API Key..."
                        style={{ fontFamily: "var(--font-mono)", fontSize: 12, paddingRight: 38 }}
                      />
                      <button
                        type="button"
                        className="login-eye-btn"
                        onClick={() => setShowSoloKey((s) => !s)}
                      >
                        {showSoloKey ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>

                    <button
                      type="submit"
                      className="glass-btn primary"
                      style={{ width: "100%", justifyContent: "center", height: 42 }}
                      disabled={busySoloist || !inputSoloKey.trim()}
                    >
                      {busySoloist ? <Loader2 size={15} className="spin" /> : <Radio size={15} />}
                      {busySoloist ? "Iniciando Soloist..." : "Configurar Spotify Soloist"}
                    </button>
                  </>
                ) : (
                  <div className="pairing-box">
                    <div className="pairing-title">
                      <Loader2 size={14} className="spin" />
                      Esperando vinculación única
                    </div>
                    <p className="pairing-desc">
                      Abre Spotify, reproduce cualquier canción y elige{" "}
                      <strong>{soloistStatus?.device_name || "Rustify Soloist"}</strong> en la lista de dispositivos.
                    </p>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        className="glass-btn primary"
                        style={{ flex: 1, justifyContent: "center" }}
                        onClick={() => void onActivateSoloist()}
                      >
                        <RefreshCw size={13} />
                        Ya lo elegí
                      </button>
                      <button
                        type="button"
                        className="glass-btn"
                        onClick={onOpenSpotifyDesktop}
                      >
                        Abrir Spotify
                      </button>
                    </div>
                  </div>
                )}
              </form>
            </div>

            {error && <div className="login-error">{error}</div>}

            <button type="button" className="login-guest-btn" onClick={onSkipToApp}>
              Continuar al reproductor (configurar más tarde en Ajustes)
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
