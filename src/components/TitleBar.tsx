import React, { useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "../api";
import {
  ArrowUpCircle,
  Command,
  Keyboard,
  Maximize2,
  Minimize2,
  Minus,
  PictureInPicture2,
  Search,
  Sparkles,
  Square,
  Wallpaper,
  X,
} from "lucide-react";
import rustifyIcon from "../assets/rustify-icon.png";
import type { WallpaperEngineStatus, WallpaperItem, WallpaperSettings } from "../types";

interface Props {
  weStatus: WallpaperEngineStatus | null;
  wallpapers: WallpaperItem[];
  wallpaperSettings: WallpaperSettings;
  zenMode: boolean;
  latestUpdateVersion: string | null;
  onToggleZen: () => void;
  onToggleMiniPlayer: () => void;
  onOpenSearch: () => void;
  onOpenCommandPalette: () => void;
  onOpenShortcuts: () => void;
  onOpenWallpaper: () => void;
  onOpenChangelog: () => void;
}

const TitleBarInner: React.FC<Props> = ({
  weStatus,
  wallpapers,
  wallpaperSettings,
  zenMode,
  latestUpdateVersion,
  onToggleZen,
  onToggleMiniPlayer,
  onOpenSearch,
  onOpenCommandPalette,
  onOpenShortcuts,
  onOpenWallpaper,
  onOpenChangelog,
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
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
              <Search size={12} />
              Buscar canciones, playlists o música local...
            </span>
            <span className="kbd-hint">Ctrl K</span>
          </button>
        </div>
      )}

      <div className="titlebar-actions">
        {latestUpdateVersion && (
          <button
            type="button"
            className="we-pill update-pill"
            onClick={onOpenChangelog}
            title={`Actualizar a v${latestUpdateVersion} sin reinstalar`}
          >
            <ArrowUpCircle size={12} />
            <span>Actualizar v{latestUpdateVersion}</span>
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
          onClick={onOpenShortcuts}
          title="Guía de atajos de teclado (?)"
        >
          <Keyboard size={13} />
        </button>
        <button
          type="button"
          className="win-btn"
          onClick={onToggleMiniPlayer}
          title="Mini-Reproductor flotante (siempre visible)"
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
          {zenMode ? <Minimize2 size={14} /> : <Sparkles size={14} />}
        </button>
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
