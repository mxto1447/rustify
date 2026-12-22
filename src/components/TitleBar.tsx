import React, { useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "../api";
import {
  ArrowUpCircle,
  Command,
  Maximize2,
  Minimize2,
  Minus,
  PictureInPicture2,
  Radio,
  Search,
  Square,
  Wallpaper,
  X,
} from "lucide-react";
import rustifyIcon from "../assets/rustify-icon.png";
import type { SoloistStatus, WallpaperEngineStatus, WallpaperItem, WallpaperSettings } from "../types";

interface Props {
  weStatus: WallpaperEngineStatus | null;
  wallpapers: WallpaperItem[];
  wallpaperSettings: WallpaperSettings;
  zenMode: boolean;
  latestUpdateVersion: string | null;
  jamActive?: boolean;
  jamParticipantCount?: number;
  soloistStatus?: SoloistStatus | null;
  soloistConfigured?: boolean;
  onSoloistClick?: () => void;
  onToggleZen: () => void;
  onToggleMiniPlayer: () => void;
  onToggleIsland: () => void;
  onOpenSearch: () => void;
  onOpenCommandPalette: () => void;
  onOpenShortcuts: () => void;
  onOpenWallpaper: () => void;
  onOpenChangelog: () => void;
  onOpenJam: () => void;
}

const TitleBarInner: React.FC<Props> = ({
  weStatus,
  wallpapers,
  wallpaperSettings,
  zenMode,
  latestUpdateVersion,
  jamActive = false,
  jamParticipantCount = 0,
  soloistStatus = null,
  soloistConfigured = false,
  onSoloistClick,
  onToggleZen,
  onToggleMiniPlayer,
  onToggleIsland,
  onOpenSearch,
  onOpenCommandPalette,
  onOpenShortcuts,
  onOpenWallpaper,
  onOpenChangelog,
  onOpenJam,
}) => {
  const [isMax, setIsMax] = useState(false);

  const activeLabel = (() => {
    if (wallpaperSettings.mode === "ambient_glass") return "Ambient Glass";
    if (wallpaperSettings.mode === "custom_file") return "Fondo personalizado";
    if (wallpaperSettings.mode === "independent_wallpaper") {
      const found = wallpapers.find((w) => w.id === wallpaperSettings.selected_wallpaper_id);
      return found ? `Independiente · ${found.title}` : "Fondo independiente";
    }
    const active =
      weStatus?.active_monitors?.[wallpaperSettings.monitor_index]?.wallpaper ??
      weStatus?.active_wallpaper;
    return active ? `Wallpaper Engine · ${active.title}` : "Wallpaper Engine";
  })();

  const dotClass =
    wallpaperSettings.mode === "sync_wallpaper_engine"
      ? "we-pill-dot"
      : wallpaperSettings.mode === "ambient_glass"
        ? "we-pill-dot ambient"
        : "we-pill-dot independent";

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

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-left" data-tauri-drag-region>
        <div className="brand-mark" data-tauri-drag-region>
          <img src={rustifyIcon} alt="Rustify" className="brand-logo-img" />
          <span>Rustify</span>
        </div>

        <button
          type="button"
          className="we-pill"
          onClick={onOpenWallpaper}
          title="Cambiar o sincronizar fondo de Wallpaper Engine"
        >
          <span className={dotClass} />
          <Wallpaper size={12} />
          <span className="we-pill-text">{activeLabel}</span>
        </button>
      </div>

      {!zenMode && (
        <div className="titlebar-center">
          <button
            type="button"
            className="quick-search-trigger"
            onClick={onOpenSearch}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              <Search size={12} style={{ flexShrink: 0 }} />
              Buscar en Spotify, YouTube Music o Local...
            </span>
            <span className="kbd-hint">Ctrl K</span>
          </button>
        </div>
      )}

      <div className="titlebar-actions">
        {(soloistConfigured || soloistStatus?.running) && (() => {
          const st = soloistStatus;
          const state = st?.paired ? "ready" : st?.last_error && !st.running ? "error" : "connecting";
          const label = st?.paired
            ? st.is_active
              ? "Soloist"
              : "Soloist listo"
            : st?.running
              ? "Vinculando Soloist…"
              : st?.last_error
                ? "Soloist detenido"
                : "Iniciando Soloist…";
          const title = st?.paired
            ? st.is_active
              ? `Rustify Soloist activo${st.stream_quality ? ` · ${st.stream_quality}` : ""}`
              : "Clic para que Rustify Soloist sea el dispositivo activo"
            : st?.last_error || "Rustify está iniciando el receptor Spotify Soloist integrado";
          return (
            <button
              type="button"
              className={`soloist-status-chip ${state}`}
              onClick={onSoloistClick}
              title={title}
            >
              <span className="soloist-dot" />
              <span>{label}</span>
              {st?.paired && st.stream_quality && (
                <span className="soloist-quality-badge">{st.stream_quality}</span>
              )}
            </button>
          );
        })()}

        {jamActive && (
          <button
            type="button"
            className="jam-live-pill"
            onClick={onOpenJam}
            title="Sala Jam LAN activa — clic para abrir"
          >
            <span className="jam-dot" />
            <Radio size={11} />
            <span>Jam · {jamParticipantCount}</span>
          </button>
        )}

        {latestUpdateVersion && (
          <button
            type="button"
            className="we-pill update-pill"
            onClick={onOpenChangelog}
            title={`Actualizar a v${latestUpdateVersion} sin reinstalar`}
          >
            <ArrowUpCircle size={12} />
            <span>v{latestUpdateVersion}</span>
          </button>
        )}

        <button
          type="button"
          className="win-btn"
          onClick={onOpenCommandPalette}
          title="Paleta de comandos rápida (Ctrl P)"
        >
          <Command size={13} />
        </button>
        <button
          type="button"
          className="win-btn"
          onClick={onToggleMiniPlayer}
          title="Mini-reproductor flotante (incluye Widget Island)"
        >
          <PictureInPicture2 size={13} />
        </button>
        <button
          type="button"
          className="win-btn"
          onClick={onToggleZen}
          title={zenMode ? "Salir de Modo Zen" : "Modo Zen (fondo y reproductor minimalista)"}
          style={zenMode ? { color: "var(--accent)" } : undefined}
        >
          {zenMode ? <Minimize2 size={14} /> : <Wallpaper size={13} />}
        </button>

        <span className="titlebar-divider" />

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
  );
};

export const TitleBar = React.memo(TitleBarInner);
