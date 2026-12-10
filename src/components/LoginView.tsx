import { useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Maximize2, Minus, X } from "lucide-react";
import { isTauriRuntime } from "../api";
import rustifyLogo from "../assets/rustify-logo.png";
import type { SoloistStatus } from "../types";

interface Props {
  soloistApiKey: string;
  soloistExePath: string;
  soloistStatus: SoloistStatus | null;
  onStartSoloist: (key: string, exe: string) => Promise<void>;
  onOpenSpotifyDesktop: () => Promise<void>;
}

export function LoginView({ soloistApiKey, soloistExePath, soloistStatus, onStartSoloist, onOpenSpotifyDesktop }: Props) {
  const [key, setKey] = useState(soloistApiKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = soloistStatus?.running;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (!isTauriRuntime()) throw new Error("Abre la aplicación de escritorio Rustify para vincular tu cuenta.");
      if (!running) await onStartSoloist(key.trim(), soloistExePath);
      await onOpenSpotifyDesktop();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-screen">
      <header className="login-topbar" data-tauri-drag-region>
        <span className="login-topbar-brand" data-tauri-drag-region>Rustify</span>
        {isTauriRuntime() && <div className="window-controls">
          <button aria-label="Minimizar" onClick={() => void getCurrentWindow().minimize()}><Minus size={14}/></button>
          <button aria-label="Maximizar o restaurar" onClick={() => void getCurrentWindow().toggleMaximize()}><Maximize2 size={14}/></button>
          <button aria-label="Cerrar" onClick={() => void getCurrentWindow().close()}><X size={14}/></button>
        </div>}
      </header>
      <main className="login-center">
        <form className="login-card" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <img src={rustifyLogo} alt="Rustify" className="login-logo"/>
          <h1 className="login-heading">Iniciar sesión con Spotify</h1>
          {!running && <>
            <p className="login-subtitle">Vincula tu cuenta con Spotify Soloist. Usa tu clave personal de Soloist, no tu contraseña de Spotify.</p>
            <button type="button" className="login-docs-btn" onClick={() => void openUrl("https://developer.spotify.com/dashboard/soloist").catch(e => setError(String(e)))}>Obtener mi clave en Spotify</button>
            <label>Clave de Soloist
              <input type="password" className="glass-input" required value={key} onChange={(e) => setKey(e.target.value)} />
            </label>
          </>}
          <p className="login-subtitle" role="status">En Spotify, abre «Conectar a un dispositivo» y elige <strong>{soloistStatus?.device_name || "Rustify"}</strong>. Rustify se abrirá al confirmar la conexión.</p>
          {error && <p className="login-error" role="alert">{error}</p>}
          <button type="submit" className="login-primary-btn" disabled={busy || (!running && !key.trim())}>
            {busy ? "Conectando…" : running ? "Abrir Spotify" : "Iniciar sesión con Spotify"}
          </button>
        </form>
      </main>
    </div>
  );
}
