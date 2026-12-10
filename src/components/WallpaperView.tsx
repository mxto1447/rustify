import React, { useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Check,
  FolderOpen,
  Monitor,
  RefreshCw,
  Search,
  Sparkles,
  Wallpaper,
} from "lucide-react";
import { mediaFileUrl } from "../api";
import type {
  BackgroundMode,
  WallpaperEngineStatus,
  WallpaperItem,
  WallpaperSettings,
} from "../types";

interface Props {
  mediaPort: number;
  weStatus: WallpaperEngineStatus | null;
  wallpapers: WallpaperItem[];
  settings: WallpaperSettings;
  loading: boolean;
  onUpdateSettings: (patch: Partial<WallpaperSettings>) => void;
  onRescan: () => void;
  onApplyToDesktop: (item: WallpaperItem) => void;
}

const WallpaperViewInner: React.FC<Props> = ({
  mediaPort,
  weStatus,
  wallpapers,
  settings,
  loading,
  onUpdateSettings,
  onRescan,
  onApplyToDesktop,
}) => {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return wallpapers.filter((w) => {
      if (typeFilter !== "all" && w.wallpaper_type !== typeFilter) return false;
      if (!q) return true;
      return (
        w.title.toLowerCase().includes(q) ||
        w.tags.some((t) => t.toLowerCase().includes(q)) ||
        w.wallpaper_type.toLowerCase().includes(q)
      );
    });
  }, [wallpapers, query, typeFilter]);

  const counts = useMemo(() => {
    const c = { all: wallpapers.length, video: 0, scene: 0, web: 0 };
    wallpapers.forEach((w) => {
      if (w.wallpaper_type === "video") c.video++;
      else if (w.wallpaper_type === "scene") c.scene++;
      else if (w.wallpaper_type === "web") c.web++;
    });
    return c;
  }, [wallpapers]);

  const handlePickCustomFile = async () => {
    const selected = await open({
      multiple: false,
      title: "Elegir video o imagen de fondo",
      filters: [
        {
          name: "Videos e imágenes",
          extensions: ["mp4", "webm", "mov", "gif", "jpg", "jpeg", "png", "webp"],
        },
      ],
    });
    if (typeof selected === "string" && selected) {
      const ext = selected.split(".").pop()?.toLowerCase() ?? "";
      const kind = ["mp4", "webm", "mov"].includes(ext) ? "video" : "image";
      onUpdateSettings({
        mode: "custom_file",
        custom_file_path: selected,
        custom_file_kind: kind,
      });
    }
  };

  const modes: { id: BackgroundMode; title: string; desc: string }[] = [
    {
      id: "sync_wallpaper_engine",
      title: "Sincronizar con Wallpaper Engine",
      desc: "Usa automáticamente el mismo fondo activo en tu escritorio (Video, Web o Escena).",
    },
    {
      id: "independent_wallpaper",
      title: "Fondo Independiente",
      desc: "Elige cualquier fondo de tu biblioteca de Wallpaper Engine solo para Rustify.",
    },
    {
      id: "custom_file",
      title: "Archivo Local",
      desc: "Usa cualquier video (.mp4/.webm), GIF o imagen propia de tu PC.",
    },
    {
      id: "ambient_glass",
      title: "Ambient Glass Puro",
      desc: "Degradado fluido con los colores de la portada actual sin fondo externo.",
    },
  ];

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Integración nativa en Rust</div>
          <h2 className="view-title">Estudio Wallpaper Engine</h2>
          <p className="view-subtitle">
            {weStatus?.installed
              ? `Detectado (${weStatus.running ? "en ejecución" : "instalado"})${weStatus.active_profile ? ` · Perfil ${weStatus.active_profile}` : ""} · ${wallpapers.length} fondos encontrados`
              : "No se detectó instalación de Wallpaper Engine; puedes usar archivos locales o Ambient Glass."}
          </p>
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="glass-btn"
            onClick={handlePickCustomFile}
          >
            <FolderOpen size={14} />
            Elegir archivo local
          </button>
          <button
            type="button"
            className="glass-btn"
            onClick={onRescan}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} />
            Actualizar
          </button>
        </div>
      </div>

      {/* Mode Selector */}
      <div className="we-mode-grid">
        {modes.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`we-mode-card ${settings.mode === m.id ? "active" : ""}`}
            onClick={() => onUpdateSettings({ mode: m.id })}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span className="we-mode-title">{m.title}</span>
              {settings.mode === m.id && <Check size={15} color="var(--accent)" />}
            </div>
            <span className="we-mode-desc">{m.desc}</span>
          </button>
        ))}
      </div>

      {/* Glass Appearance Sliders */}
      <div className="glass-panel" style={{ marginBottom: 22 }}>
        <div className="sliders-grid">
          <div className="slider-field">
            <div className="slider-label-row">
              <span>Desenfoque óptico (Blur)</span>
              <span className="slider-val">{Math.round(settings.blur_px)} px</span>
            </div>
            <input
              type="range"
              className="range-slider"
              min={0}
              max={36}
              step={1}
              value={settings.blur_px}
              onChange={(e) => onUpdateSettings({ blur_px: Number(e.target.value) })}
            />
          </div>

          <div className="slider-field">
            <div className="slider-label-row">
              <span>Oscurecimiento del vidrio</span>
              <span className="slider-val">{Math.round(settings.dim_opacity * 100)}%</span>
            </div>
            <input
              type="range"
              className="range-slider"
              min={0.05}
              max={0.82}
              step={0.02}
              value={settings.dim_opacity}
              onChange={(e) => onUpdateSettings({ dim_opacity: Number(e.target.value) })}
            />
          </div>

          <div className="slider-field">
            <div className="slider-label-row">
              <span>Tinte ambiental de portada</span>
              <span className="slider-val">{Math.round(settings.ambient_tint * 100)}%</span>
            </div>
            <input
              type="range"
              className="range-slider"
              min={0}
              max={0.8}
              step={0.02}
              value={settings.ambient_tint}
              onChange={(e) => onUpdateSettings({ ambient_tint: Number(e.target.value) })}
            />
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "center" }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              fontSize: 12.5,
              color: "var(--ink-secondary)",
              cursor: "pointer",
            }}
          >
            <button
              type="button"
              className={`toggle-switch ${settings.prefer_live_capture_for_scenes ? "on" : ""}`}
              onClick={() =>
                onUpdateSettings({
                  prefer_live_capture_for_scenes: !settings.prefer_live_capture_for_scenes,
                })
              }
            >
              <span className="toggle-knob" />
            </button>
            Captura en vivo para escenas 3D/2D sincronizadas
          </label>

          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              fontSize: 12.5,
              color: "var(--ink-secondary)",
              cursor: "pointer",
            }}
          >
            <button
              type="button"
              className={`toggle-switch ${settings.subtle_motion ? "on" : ""}`}
              onClick={() => onUpdateSettings({ subtle_motion: !settings.subtle_motion })}
            >
              <span className="toggle-knob" />
            </button>
            Movimiento sutil en fondos estáticos
          </label>

          {weStatus && weStatus.active_monitors.length > 1 && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
              <Monitor size={14} color="var(--ink-secondary)" />
              {weStatus.active_monitors.map((mon, idx) => (
                <button
                  key={mon.monitor_id}
                  type="button"
                  className={`pill-tab ${settings.monitor_index === idx ? "active" : ""}`}
                  style={{ padding: "4px 10px", fontSize: 11.5 }}
                  onClick={() => onUpdateSettings({ monitor_index: idx })}
                >
                  {mon.monitor_id}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Filter & Search over Wallpaper Engine library */}
      <div className="search-bar" style={{ marginBottom: 14 }}>
        <Search size={16} color="var(--ink-secondary)" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar en tus fondos de Wallpaper Engine por nombre o etiqueta..."
        />
      </div>

      <div className="pill-tabs">
        <button
          type="button"
          className={`pill-tab ${typeFilter === "all" ? "active" : ""}`}
          onClick={() => setTypeFilter("all")}
        >
          Todos ({counts.all})
        </button>
        <button
          type="button"
          className={`pill-tab ${typeFilter === "video" ? "active" : ""}`}
          onClick={() => setTypeFilter("video")}
        >
          Video MP4/WebM ({counts.video})
        </button>
        <button
          type="button"
          className={`pill-tab ${typeFilter === "scene" ? "active" : ""}`}
          onClick={() => setTypeFilter("scene")}
        >
          Escena ({counts.scene})
        </button>
        <button
          type="button"
          className={`pill-tab ${typeFilter === "web" ? "active" : ""}`}
          onClick={() => setTypeFilter("web")}
        >
          Web ({counts.web})
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="glass-panel" style={{ textAlign: "center", padding: 36 }}>
          <Wallpaper size={32} color="var(--ink-muted)" style={{ marginBottom: 10 }} />
          <p style={{ color: "var(--ink-secondary)", fontSize: 14 }}>
            No se encontraron fondos con ese filtro.
          </p>
        </div>
      ) : (
        <div className="we-grid">
          {filtered.map((item) => {
            const isSelectedInApp =
              (settings.mode === "independent_wallpaper" &&
                settings.selected_wallpaper_id === item.id) ||
              (settings.mode === "sync_wallpaper_engine" && item.is_active);
            const thumb = mediaFileUrl(mediaPort, item.preview_path);

            return (
              <div
                key={item.id}
                className={`we-card ${isSelectedInApp ? "selected" : ""}`}
              >
                <div
                  className="we-thumb"
                  onClick={() =>
                    onUpdateSettings({
                      mode: "independent_wallpaper",
                      selected_wallpaper_id: item.id,
                    })
                  }
                >
                  {thumb ? (
                    <img src={thumb} alt={item.title} loading="lazy" decoding="async" />
                  ) : (
                    <div
                      style={{
                        width: "100%",
                        height: "100%",
                        display: "grid",
                        placeItems: "center",
                        color: "var(--ink-muted)",
                      }}
                    >
                      <Sparkles size={24} />
                    </div>
                  )}
                  <span className="we-type-tag">{item.wallpaper_type}</span>
                  {item.is_active && <span className="we-active-tag">En escritorio</span>}
                </div>

                <div className="we-card-body">
                  <div className="we-card-title" title={item.title}>
                    {item.title}
                  </div>
                  <div className="we-card-actions">
                    <button
                      type="button"
                      className={`mini-btn ${isSelectedInApp ? "accent" : ""}`}
                      onClick={() =>
                        onUpdateSettings({
                          mode: "independent_wallpaper",
                          selected_wallpaper_id: item.id,
                        })
                      }
                    >
                      {isSelectedInApp ? "Activo aquí" : "Usar en Rustify"}
                    </button>
                    {weStatus?.installed && (
                      <button
                        type="button"
                        className="mini-btn"
                        title="Cambiar también el fondo del escritorio en Wallpaper Engine"
                        onClick={() => onApplyToDesktop(item)}
                      >
                        Escritorio
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const WallpaperView = React.memo(WallpaperViewInner);
