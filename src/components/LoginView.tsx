import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Check, CheckCircle2, Copy, ExternalLink, Headphones, KeyRound, Maximize2, Minus, RefreshCw, X } from "lucide-react";
import { isTauriRuntime } from "../api";
import rustifyLogo from "../assets/rustify-logo.png";
import type { SoloistStatus } from "../types";

interface Props {
  soloistApiKey: string;
  soloistExePath: string;
  spotifyClientId: string;
  spotifyRedirectUri: string;
  spotifyConnected: boolean;
  spotifyUser: string | null;
  soloistStatus: SoloistStatus | null;
  onUnifiedLogin: (
    soloistKey: string,
    soloistExe: string,
    clientId: string,
    redirectUri: string
  ) => Promise<void>;
  onLoginWithRefreshToken: (
    soloistKey: string,
    soloistExe: string,
    clientId: string,
    refreshToken: string
  ) => Promise<void>;
  onActivateSoloist: () => Promise<void>;
  onOpenSpotifyDesktop: () => Promise<void>;
  onContinueWithoutSpotify: () => void;
}

export function LoginView({
  soloistApiKey,
  soloistExePath,
  spotifyClientId,
  spotifyRedirectUri,
  spotifyConnected,
  spotifyUser,
  soloistStatus,
  onUnifiedLogin,
  onLoginWithRefreshToken,
  onActivateSoloist,
  onOpenSpotifyDesktop,
  onContinueWithoutSpotify,
}: Props) {
  const [key, setKey] = useState(soloistApiKey);
  const [clientId, setClientId] = useState(spotifyClientId);
  const [redirectUri, setRedirectUri] = useState(
    spotifyRedirectUri || "http://127.0.0.1:5173/callback"
  );
  const [showRefreshLogin, setShowRefreshLogin] = useState(false);
  const [refreshToken, setRefreshToken] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = Boolean(soloistStatus?.running);

  useEffect(() => {
    if (soloistApiKey) setKey(soloistApiKey);
  }, [soloistApiKey]);

  useEffect(() => {
    if (spotifyClientId) setClientId(spotifyClientId);
  }, [spotifyClientId]);

  useEffect(() => {
    if (spotifyRedirectUri) setRedirectUri(spotifyRedirectUri);
  }, [spotifyRedirectUri]);

  async function copyRedirect() {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (!isTauriRuntime()) {
        throw new Error("Abre la aplicación de escritorio Rustify para vincular tu cuenta.");
      }
      await onUnifiedLogin(key.trim(), soloistExePath, clientId.trim(), redirectUri.trim());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitRefreshToken() {
    setBusy(true);
    setError("");
    try {
      if (!isTauriRuntime()) {
        throw new Error("Abre la aplicación de escritorio Rustify para vincular tu cuenta.");
      }
      await onLoginWithRefreshToken(
        key.trim(),
        soloistExePath,
        clientId.trim(),
        refreshToken.trim()
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const needsAuthStep = !running || (!spotifyConnected && Boolean(clientId.trim()));

  return (
    <div className="login-screen">
      <header className="login-topbar" data-tauri-drag-region>
        <span className="login-topbar-brand" data-tauri-drag-region>
          Rustify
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
        <form
          className="login-card login-card-unified"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <img src={rustifyLogo} alt="Rustify" className="login-logo" />
          <h1 className="login-heading">Conectar Spotify y Biblioteca</h1>
          <p className="login-subtitle">
            Inicia sesión de una sola vez en <strong>Spotify Soloist</strong> (motor de audio) y en{" "}
            <strong>Spotify API</strong> (tus playlists, favoritos y buscador).
          </p>

          <div className="login-fields-stack">
            {!running ? (
              <div className="login-field-group">
                <div className="login-label-row">
                  <span>1. Clave de Spotify Soloist</span>
                  <button
                    type="button"
                    className="login-inline-link"
                    onClick={() =>
                      void openUrl("https://developer.spotify.com/dashboard/soloist").catch((e) =>
                        setError(String(e))
                      )
                    }
                  >
                    <ExternalLink size={11} />
                    Obtener clave
                  </button>
                </div>
                <input
                  type="password"
                  className="glass-input"
                  required
                  placeholder="Pega tu Soloist API Key…"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              </div>
            ) : (
              <div className="login-step-done">
                <CheckCircle2 size={15} color="#3be477" />
                <span>Receptor Soloist iniciado ({soloistStatus?.device_name || "Rustify Soloist"})</span>
              </div>
            )}

            {!spotifyConnected ? (
              <div className="login-field-group">
                <div className="login-label-row">
                  <span>2. Spotify Client ID (Biblioteca y Playlists)</span>
                  <button
                    type="button"
                    className="login-inline-link"
                    onClick={() =>
                      void openUrl("https://developer.spotify.com/dashboard").catch((e) =>
                        setError(String(e))
                      )
                    }
                  >
                    <ExternalLink size={11} />
                    Developer Dashboard
                  </button>
                </div>
                <input
                  type="text"
                  className="glass-input"
                  required
                  placeholder="32 caracteres hexadecimales de tu app en Spotify…"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                />
                <div className="login-redirect-row">
                  <input
                    type="text"
                    className="glass-input login-redirect-input"
                    value={redirectUri}
                    onChange={(e) => setRedirectUri(e.target.value)}
                    aria-label="Redirect URI registrada en Spotify"
                  />
                  <button
                    type="button"
                    className="glass-btn login-copy-btn"
                    onClick={() => void copyRedirect()}
                    title="Copia esta Redirect URI en los ajustes de tu app de Spotify"
                  >
                    {copied ? <Check size={13} color="#3be477" /> : <Copy size={13} />}
                    <span>{copied ? "Copiada" : "Redirect URI"}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="login-step-done">
                <CheckCircle2 size={15} color="#3be477" />
                <span>Biblioteca conectada como {spotifyUser || "Spotify"}</span>
              </div>
            )}
          </div>

          <p className="login-subtitle login-hint-box" role="status">
            Si es tu primera vez en esta red, elige{" "}
            <strong>{soloistStatus?.device_name || "Rustify Soloist"}</strong> en «Conectar a un
            dispositivo» de Spotify. Con la biblioteca autorizada, Rustify intentará vincularlo
            automáticamente.
          </p>

          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}

          {needsAuthStep || !spotifyConnected ? (
            <>
              <button
                type="submit"
                className="login-primary-btn"
                disabled={busy || (!running && !key.trim()) || (!spotifyConnected && !clientId.trim())}
              >
                {busy
                  ? "Conectando Soloist y Biblioteca…"
                  : running && !spotifyConnected
                    ? "Autorizar Biblioteca y Vincular"
                    : "Iniciar sesión en Soloist y Biblioteca"}
              </button>

              {!spotifyConnected && (
                <div style={{ width: "100%", marginTop: 6 }}>
                  <button
                    type="button"
                    className="login-inline-link"
                    style={{ margin: "0 auto", display: "inline-flex" }}
                    onClick={() => setShowRefreshLogin((v) => !v)}
                  >
                    <KeyRound size={12} />
                    {showRefreshLogin
                      ? "Ocultar acceso con Refresh Token"
                      : "¿Ya tienes un Refresh Token? Iniciar sesión directo"}
                  </button>

                  {showRefreshLogin && (
                    <div
                      className="login-field-group"
                      style={{
                        marginTop: 10,
                        padding: 12,
                        borderRadius: 12,
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid rgba(255,255,255,0.09)",
                      }}
                    >
                      <input
                        type="password"
                        className="glass-input"
                        placeholder="Pega tu Spotify Refresh Token (AQA...)"
                        value={refreshToken}
                        onChange={(e) => setRefreshToken(e.target.value)}
                        style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                      />
                      <button
                        type="button"
                        className="glass-btn primary"
                        style={{ marginTop: 8, width: "100%", justifyContent: "center" }}
                        disabled={busy || !clientId.trim() || !refreshToken.trim()}
                        onClick={() => void submitRefreshToken()}
                      >
                        <KeyRound size={13} />
                        {busy ? "Validando Refresh Token…" : "Conectar con Refresh Token"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="login-actions-dual">
              <button
                type="button"
                className="login-primary-btn"
                disabled={busy}
                onClick={() => void onActivateSoloist()}
              >
                <RefreshCw size={14} />
                Vincular Soloist automáticamente
              </button>
              <button
                type="button"
                className="glass-btn"
                style={{ justifyContent: "center" }}
                onClick={() => void onOpenSpotifyDesktop()}
              >
                Abrir Spotify Desktop
              </button>
            </div>
          )}

          <div className="login-guest-divider">o empieza al instante sin credenciales</div>
          <button
            type="button"
            className="login-guest-btn"
            onClick={onContinueWithoutSpotify}
          >
            <Headphones size={15} />
            Entrar sin Spotify (YouTube Music, Música Local y Fondos)
          </button>
        </form>
      </main>
    </div>
  );
}
