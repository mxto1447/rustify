import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Code2,
  Copy,
  FileOutput,
  Globe,
  Languages,
  Plus,
  Puzzle,
  Radio,
  Server,
  Sliders,
  Sparkles,
  Trash2,
  Webhook,
} from "lucide-react";
import { api } from "../api";
import type { AppSettings, NavTab, PluginManifest, SoloistStatus } from "../types";

interface Props {
  settings: AppSettings;
  soloistStatus: SoloistStatus | null;
  builtinReady: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onNavigateTab: (tab: NavTab) => void;
  onPluginsChanged: () => void;
  onShowToast: (msg: string) => void;
}

const TRANSLATE_LANGS = [
  { code: "", label: "Desactivado" },
  { code: "es", label: "Español (ES)" },
  { code: "en", label: "English (EN)" },
  { code: "pt", label: "Português (PT)" },
  { code: "fr", label: "Français (FR)" },
  { code: "de", label: "Deutsch (DE)" },
  { code: "ja", label: "日本語 (JA)" },
];

const FONT_OPTIONS = [
  { id: "default", label: "Obsidian Sans (Por defecto)" },
  { id: "system", label: "Sistema (Segoe UI / SF)" },
  { id: "mono", label: "Monoespaciada (JetBrains / Consolas)" },
  { id: "serif", label: "Editorial Serif (Georgia)" },
];

export const PluginsView: React.FC<Props> = ({
  settings,
  soloistStatus,
  builtinReady,
  onUpdateSettings,
  onNavigateTab,
  onPluginsChanged,
  onShowToast,
}) => {
  const [cat, setCat] = useState<"all" | "providers" | "lyrics" | "automation" | "custom">("all");
  const [userPlugins, setUserPlugins] = useState<PluginManifest[]>([]);
  const [obsDir, setObsDir] = useState("");
  const [creating, setCreating] = useState(false);

  // Libre.fm inline login
  const [lfmUser, setLfmUser] = useState(settings.librefm_username || "");
  const [lfmPass, setLfmPass] = useState("");
  const [lfmBusy, setLfmBusy] = useState(false);

  // New custom plugin form
  const [pName, setPName] = useState("");
  const [pKind, setPKind] = useState<"theme_css" | "webhook">("theme_css");
  const [pDesc, setPDesc] = useState("");
  const [pCss, setPCss] = useState(":root {\n  --accent: #38bdf8;\n}");
  const [pWebhook, setPWebhook] = useState("");

  const loadPlugins = () => {
    void api.pluginsList().then(setUserPlugins).catch(() => {});
  };

  useEffect(() => {
    loadPlugins();
    void api.pluginsGetObsDir().then(setObsDir).catch(() => {});
  }, []);

  const handleCreatePlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pName.trim()) return;
    try {
      await api.pluginsSave({
        id: "",
        name: pName.trim(),
        version: "1.0.0",
        author: "Usuario",
        description: pDesc.trim() || (pKind === "theme_css" ? "Tema CSS personalizado" : "Webhook de reproducción"),
        kind: pKind,
        enabled: true,
        custom_css: pKind === "theme_css" ? pCss : null,
        webhook_url: pKind === "webhook" ? pWebhook.trim() : null,
      });
      setPName("");
      setPDesc("");
      setCreating(false);
      loadPlugins();
      onPluginsChanged();
      onShowToast("Plugin instalado y activado");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const builtinModules = [
    {
      id: "mod-spotify",
      cat: "providers",
      name: "Spotify Engine (Soloist + Librespot 320k)",
      desc: "Reproducción nativa Rust 320k gapless, Soloist Lossless por WebSocket persistente (<2ms) y Smart Bridge.",
      active: Boolean(soloistStatus?.paired || builtinReady || settings.smart_spotify_bridge !== false),
      icon: <Sparkles size={16} color="#1DB954" />,
      actionLabel: "Configurar",
      onAction: () => onNavigateTab("settings"),
    },
    {
      id: "mod-ytm",
      cat: "providers",
      name: "YouTube Music RAM Spooler",
      desc: "Spooling progresivo estilo Sonora en RAM, prefetch automático de las próximas 2 pistas y Auto-Radio infinita.",
      active: true,
      icon: <Radio size={16} color="#ff4e45" />,
      actionLabel: "Abrir",
      onAction: () => onNavigateTab("youtube"),
    },
    {
      id: "mod-subsonic",
      cat: "providers",
      name: "Subsonic / OpenSubsonic / Navidrome",
      desc: "Conecta servidores autoalojados con autenticación MD5+Salt, álbumes, playlists y streaming por proxy local.",
      active: Boolean(settings.subsonic_url && settings.subsonic_user),
      icon: <Server size={16} color="#2dd4bf" />,
      actionLabel: "Abrir",
      onAction: () => onNavigateTab("providers"),
    },
    {
      id: "mod-jellyfin",
      cat: "providers",
      name: "Jellyfin Music Server",
      desc: "Autenticación directa, exploración de biblioteca musical y streaming universal con EQ y visualizador.",
      active: Boolean(settings.jellyfin_url && settings.jellyfin_api_key),
      icon: <Globe size={16} color="#a78bfa" />,
      actionLabel: "Abrir",
      onAction: () => onNavigateTab("providers"),
    },
    {
      id: "mod-deezer-radio",
      cat: "providers",
      name: "Deezer Catalog + Radio en vivo (30k+)",
      desc: "Charts y búsqueda de Deezer sin cuenta + directorio mundial de +30,000 emisoras de radio en directo.",
      active: true,
      icon: <Radio size={16} color="#fb923c" />,
      actionLabel: "Explorar",
      onAction: () => onNavigateTab("providers"),
    },
    {
      id: "mod-lyrics",
      cat: "lyrics",
      name: "Motor de Letras Sonora (LRCLIB + NetEase + Kugou + .lrc)",
      desc: "Soporte karaoke palabra por palabra, archivos .lrc locales automáticos, romanización y traductor IA en vivo.",
      active: true,
      icon: <Languages size={16} color="#38bdf8" />,
      actionLabel: "Abrir Letras",
      onAction: () => onNavigateTab("lyrics"),
    },
    {
      id: "mod-eq",
      cat: "automation",
      name: "Ecualizador Paramétrico + DSP Sonora",
      desc: "Bandas paramétricas (Hz, Q, dB, tipo de filtro), gráfico de 10 bandas, crossfade, ReplayGain y selector de dispositivo de salida.",
      active: Boolean(settings.eq_enabled || settings.parametric_eq_enabled),
      icon: <Sliders size={16} color="#34d399" />,
      actionLabel: "Abrir EQ",
      onAction: () => onNavigateTab("equalizer"),
    },
  ];

  const visibleModules =
    cat === "all" ? builtinModules : builtinModules.filter((m) => m.cat === cat);

  return (
    <div style={{ maxWidth: 960 }}>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Ecosistema Sonora 100%</div>
          <h2 className="view-title">Plugins, Extensiones y Módulos</h2>
          <p className="view-subtitle">
            Gestiona todos los módulos de Sonora (proveedores, traductor IA de letras, Libre.fm, OBS Overlay, Webhooks y plugins CSS propios).
          </p>
        </div>
        <button type="button" className="glass-btn primary" onClick={() => setCreating((v) => !v)}>
          <Plus size={14} />
          Nuevo plugin personalizado
        </button>
      </div>

      <div className="settings-tabs" style={{ marginBottom: 18 }}>
        {[
          { id: "all", label: "Todos" },
          { id: "providers", label: "Proveedores" },
          { id: "lyrics", label: "Letras e IA" },
          { id: "automation", label: "OBS, Webhooks y Scrobble" },
          { id: "custom", label: `Mis Plugins (${userPlugins.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            className={`pill-tab ${cat === t.id ? "active" : ""}`}
            onClick={() => setCat(t.id as typeof cat)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Create Custom Plugin Form */}
      {creating && (
        <form onSubmit={(e) => void handleCreatePlugin(e)} className="glass-panel" style={{ marginBottom: 18 }}>
          <div style={{ fontWeight: 700, marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
            <Puzzle size={15} color="var(--accent)" />
            Instalar / Crear Plugin Local (.json)
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
            <input
              type="text"
              className="text-input"
              placeholder="Nombre del plugin (ej: Neon Glass CSS o OBS Webhook)"
              value={pName}
              onChange={(e) => setPName(e.target.value)}
            />
            <select
              className="text-input"
              value={pKind}
              onChange={(e) => setPKind(e.target.value as "theme_css" | "webhook")}
            >
              <option value="theme_css">Tema / Inyector CSS personalizado</option>
              <option value="webhook">Webhook HTTP en tiempo real</option>
            </select>
          </div>
          <input
            type="text"
            className="text-input"
            placeholder="Descripción breve"
            value={pDesc}
            onChange={(e) => setPDesc(e.target.value)}
            style={{ marginBottom: 10 }}
          />
          {pKind === "theme_css" ? (
            <textarea
              className="text-input"
              rows={4}
              value={pCss}
              onChange={(e) => setPCss(e.target.value)}
              style={{ fontFamily: "var(--font-mono)", fontSize: 12, marginBottom: 10 }}
            />
          ) : (
            <input
              type="text"
              className="text-input"
              placeholder="https://tu-servidor/webhook (recibe POST JSON en cada cambio de pista)"
              value={pWebhook}
              onChange={(e) => setPWebhook(e.target.value)}
              style={{ marginBottom: 10 }}
            />
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <button type="submit" className="glass-btn primary">Guardar y activar</button>
            <button type="button" className="glass-btn" onClick={() => setCreating(false)}>Cancelar</button>
          </div>
        </form>
      )}

      {/* Built-in Sonora Modules Grid */}
      {cat !== "custom" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
            gap: 12,
            marginBottom: 20,
          }}
        >
          {visibleModules.map((m) => (
            <div key={m.id} className="glass-panel" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 13.5 }}>
                  {m.icon}
                  {m.name}
                </div>
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: m.active ? "rgba(45, 212, 191, 0.16)" : "rgba(255,255,255,0.07)",
                    color: m.active ? "#5eead4" : "var(--ink-secondary)",
                  }}
                >
                  {m.active ? "Activo" : "Listo"}
                </span>
              </div>
              <p style={{ fontSize: 12, color: "var(--ink-secondary)", lineHeight: 1.45, margin: 0, flex: 1 }}>
                {m.desc}
              </p>
              <button type="button" className="glass-btn" onClick={m.onAction} style={{ alignSelf: "flex-start" }}>
                {m.actionLabel}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Lyrics AI Translator & Typography Config */}
      {(cat === "all" || cat === "lyrics") && (
        <div className="glass-panel" style={{ marginBottom: 16 }}>
          <div style={{ fontWeight: 600, fontSize: 14.5, marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
            <Languages size={16} color="#38bdf8" />
            Plugin Traductor de Letras en Tiempo Real (Google / Ollama IA local) & Tipografía
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 11.5, color: "var(--ink-secondary)", marginBottom: 4 }}>Idioma de traducción</div>
              <select
                className="text-input"
                value={settings.lyrics_translate_lang || ""}
                onChange={(e) => onUpdateSettings({ lyrics_translate_lang: e.target.value })}
              >
                {TRANSLATE_LANGS.map((l) => (
                  <option key={l.code} value={l.code}>{l.label}</option>
                ))}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 11.5, color: "var(--ink-secondary)", marginBottom: 4 }}>Ollama URL (Opcional)</div>
              <input
                type="text"
                className="text-input"
                placeholder="http://127.0.0.1:11434"
                value={settings.ollama_url || ""}
                onChange={(e) => onUpdateSettings({ ollama_url: e.target.value })}
              />
            </div>
            <div>
              <div style={{ fontSize: 11.5, color: "var(--ink-secondary)", marginBottom: 4 }}>Tipografía de la interfaz</div>
              <select
                className="text-input"
                value={settings.font_family || "default"}
                onChange={(e) => onUpdateSettings({ font_family: e.target.value })}
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.id} value={f.id}>{f.label}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* OBS Exporter, Webhooks, Libre.fm & Custom CSS */}
      {(cat === "all" || cat === "automation") && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 18 }}>
          <div className="glass-panel">
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6, display: "flex", alignItems: "center", gap: 7 }}>
              <FileOutput size={15} color="#fb923c" />
              Plugin OBS / Streamer Exporter
            </div>
            <p style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 10 }}>
              Escribe automáticamente <code>now_playing.txt</code> y <code>now_playing.json</code> en disco para overlays de OBS / Twitch.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                className={`glass-btn ${settings.obs_export_enabled ? "primary" : ""}`}
                onClick={() => onUpdateSettings({ obs_export_enabled: !settings.obs_export_enabled })}
              >
                {settings.obs_export_enabled ? "Activo" : "Activar OBS Export"}
              </button>
              {obsDir && (
                <button
                  type="button"
                  className="glass-btn"
                  onClick={() => {
                    void navigator.clipboard.writeText(obsDir);
                    onShowToast("Ruta OBS copiada al portapapeles");
                  }}
                >
                  <Copy size={12} />
                  Copiar ruta
                </button>
              )}
            </div>
          </div>

          <div className="glass-panel">
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6, display: "flex", alignItems: "center", gap: 7 }}>
              <Webhook size={15} color="#a78bfa" />
              Webhook Global (Home Assistant / StreamDeck)
            </div>
            <p style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 10 }}>
              Envía un POST JSON automático al cambiar de canción o pausar.
            </p>
            <input
              type="text"
              className="text-input"
              placeholder="http://127.0.0.1:8123/api/webhook/rustify"
              value={settings.webhook_url || ""}
              onChange={(e) => onUpdateSettings({ webhook_url: e.target.value })}
            />
          </div>

          <div className="glass-panel" style={{ gridColumn: "1 / -1" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Libre.fm Scrobbler (Complemento a Last.fm / ListenBrainz / Maloja)</div>
              {settings.librefm_session_key && (
                <span style={{ fontSize: 12, color: "#3be477", display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <CheckCircle2 size={13} />
                  Conectado ({settings.librefm_username})
                </span>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8 }}>
              <input
                type="text"
                className="text-input"
                placeholder="Usuario de Libre.fm"
                value={lfmUser}
                onChange={(e) => setLfmUser(e.target.value)}
              />
              <input
                type="password"
                className="text-input"
                placeholder="Contraseña de Libre.fm"
                value={lfmPass}
                onChange={(e) => setLfmPass(e.target.value)}
              />
              <button
                type="button"
                className="glass-btn primary"
                disabled={lfmBusy}
                onClick={async () => {
                  setLfmBusy(true);
                  try {
                    const user = await api.librefmLogin(lfmUser, lfmPass);
                    setLfmPass("");
                    onUpdateSettings({ librefm_username: user });
                    onShowToast(`Libre.fm conectado como ${user}`);
                  } catch (err) {
                    onShowToast(String(err));
                  } finally {
                    setLfmBusy(false);
                  }
                }}
              >
                {lfmBusy ? "Conectando…" : "Conectar Libre.fm"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* User Custom Plugins List */}
      {(cat === "all" || cat === "custom") && (
        <div className="glass-panel">
          <div style={{ fontWeight: 600, fontSize: 14.5, marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
            <Code2 size={15} color="var(--accent)" />
            Plugins instalados por el usuario ({userPlugins.length})
          </div>
          {userPlugins.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
              Aún no has creado plugins propios. Pulsa <strong>"Nuevo plugin personalizado"</strong> para inyectar temas CSS o webhooks.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {userPlugins.map((pl) => (
                <div
                  key={pl.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "10px 12px",
                    borderRadius: 12,
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                      {pl.name} <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>v{pl.version} · {pl.kind}</span>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>{pl.description}</div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className={`glass-btn ${pl.enabled ? "primary" : ""}`}
                      onClick={async () => {
                        await api.pluginsToggle(pl.id, !pl.enabled);
                        loadPlugins();
                        onPluginsChanged();
                      }}
                    >
                      {pl.enabled ? "Activo" : "Activar"}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Eliminar plugin"
                      onClick={async () => {
                        await api.pluginsDelete(pl.id);
                        loadPlugins();
                        onPluginsChanged();
                        onShowToast(`Plugin "${pl.name}" eliminado`);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
