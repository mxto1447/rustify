import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Command,
  Disc3,
  History,
  House,
  Library,
  Maximize2,
  Mic2,
  Moon,
  Palette,
  PictureInPicture2,
  Play,
  Radio,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Wallpaper,
  Youtube,
} from "lucide-react";
import type { NavTab } from "../types";

export interface PaletteAction {
  id: string;
  label: string;
  group: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onSelectTab: (tab: NavTab) => void;
  onSearchQuery: (query: string, target: "search" | "youtube") => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleFullscreen: () => void;
  onToggleZen: () => void;
  onToggleMiniPlayer: () => void;
  onToggleIsland: () => void;
  onSetSleepTimer: (mode: "off" | "countdown" | "end_of_track", minutes?: number) => void;
  onToggleRomanization: () => void;
  onToggleDiscordRpc: () => void;
  onSelectTheme: (preset: string) => void;
}

export const CommandPalette: React.FC<Props> = ({
  open,
  onClose,
  onSelectTab,
  onSearchQuery,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleFullscreen,
  onToggleZen,
  onToggleMiniPlayer,
  onToggleIsland,
  onSetSleepTimer,
  onToggleRomanization,
  onToggleDiscordRpc,
  onSelectTheme,
}) => {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const actions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      { id: "nav-home", label: "Ir a Inicio", group: "Navegación", hint: "Alt 1", icon: <House size={15} />, run: () => onSelectTab("home") },
      { id: "nav-now", label: "Ir a Reproduciendo", group: "Navegación", hint: "Alt 2", icon: <Disc3 size={15} />, run: () => onSelectTab("now") },
      { id: "nav-search", label: "Ir a Buscar (Spotify)", group: "Navegación", hint: "Ctrl K", icon: <Search size={15} />, run: () => onSelectTab("search") },
      { id: "nav-ytm", label: "Ir a YouTube Music", group: "Navegación", hint: "Alt 4", icon: <Youtube size={15} />, run: () => onSelectTab("youtube") },
      { id: "nav-lib", label: "Ir a Biblioteca", group: "Navegación", hint: "Alt 5", icon: <Library size={15} />, run: () => onSelectTab("library") },
      { id: "nav-jam", label: "Ir a Jam & Control Remoto LAN", group: "Navegación", icon: <Radio size={15} />, run: () => onSelectTab("jam") },
      { id: "nav-hist", label: "Ir a Historial y Estadísticas", group: "Navegación", hint: "Alt 6", icon: <Clock size={15} />, run: () => onSelectTab("history") },
      { id: "nav-lyrics", label: "Ir a Letras sincronizadas", group: "Navegación", hint: "L", icon: <Mic2 size={15} />, run: () => onSelectTab("lyrics") },
      { id: "nav-eq", label: "Ir a Ecualizador y Velocidad", group: "Navegación", icon: <Sliders size={15} />, run: () => onSelectTab("equalizer") },
      { id: "nav-wall", label: "Ir a Fondos Wallpaper Engine", group: "Navegación", hint: "W", icon: <Wallpaper size={15} />, run: () => onSelectTab("wallpaper") },
      { id: "nav-cl", label: "Ir a Novedades y Actualizaciones", group: "Navegación", icon: <History size={15} />, run: () => onSelectTab("changelog") },
      { id: "nav-cfg", label: "Ir a Ajustes", group: "Navegación", icon: <Settings size={15} />, run: () => onSelectTab("settings") },
      { id: "act-play", label: "Reproducir / Pausar", group: "Reproducción", hint: "Espacio", icon: <Play size={15} />, run: onTogglePlay },
      { id: "act-next", label: "Siguiente pista", group: "Reproducción", hint: "Ctrl →", icon: <Play size={15} />, run: onNext },
      { id: "act-prev", label: "Pista anterior", group: "Reproducción", hint: "Ctrl ←", icon: <Play size={15} />, run: onPrev },
      { id: "act-fs", label: "Alternar Pantalla Completa", group: "Vista", hint: "F", icon: <Maximize2 size={15} />, run: onToggleFullscreen },
      { id: "act-zen", label: "Alternar Modo Zen", group: "Vista", hint: "Z", icon: <Sparkles size={15} />, run: onToggleZen },
      { id: "act-mini", label: "Alternar Mini-Reproductor flotante", group: "Vista", icon: <PictureInPicture2 size={15} />, run: onToggleMiniPlayer },
      { id: "act-island", label: "Alternar Widget Island flotante", group: "Vista", icon: <Sparkles size={15} />, run: onToggleIsland },
      { id: "slp-15", label: "Temporizador de apagado: 15 minutos", group: "Sonora", icon: <Moon size={15} />, run: () => onSetSleepTimer("countdown", 15) },
      { id: "slp-30", label: "Temporizador de apagado: 30 minutos", group: "Sonora", icon: <Moon size={15} />, run: () => onSetSleepTimer("countdown", 30) },
      { id: "slp-end", label: "Temporizador: Pausar al terminar pista", group: "Sonora", icon: <Moon size={15} />, run: () => onSetSleepTimer("end_of_track") },
      { id: "slp-off", label: "Cancelar temporizador de apagado", group: "Sonora", icon: <Moon size={15} />, run: () => onSetSleepTimer("off") },
      { id: "act-rom", label: "Alternar Romanización de Letras", group: "Sonora", icon: <Mic2 size={15} />, run: onToggleRomanization },
      { id: "act-rpc", label: "Alternar Discord Rich Presence", group: "Sonora", icon: <Command size={15} />, run: onToggleDiscordRpc },
      { id: "thm-adp", label: "Tema: Obsidian V2 (Adaptativo)", group: "Temas", icon: <Palette size={15} />, run: () => onSelectTheme("adaptive") },
      { id: "thm-aur", label: "Tema: Aurora Boreal", group: "Temas", icon: <Palette size={15} />, run: () => onSelectTheme("aurora") },
      { id: "thm-sun", label: "Tema: Amber Sunset", group: "Temas", icon: <Palette size={15} />, run: () => onSelectTheme("sunset") },
      { id: "thm-mid", label: "Tema: Medianoche", group: "Temas", icon: <Palette size={15} />, run: () => onSelectTheme("midnight") },
      { id: "thm-oled", label: "Tema: OLED Negro Puro", group: "Temas", icon: <Palette size={15} />, run: () => onSelectTheme("oled") },
      { id: "thm-nord", label: "Tema: Nord Frío", group: "Temas", icon: <Palette size={15} />, run: () => onSelectTheme("nord") },
      { id: "thm-rose", label: "Tema: Rosa Oscuro", group: "Temas", icon: <Palette size={15} />, run: () => onSelectTheme("rose") },
      { id: "thm-em", label: "Tema: Esmeralda", group: "Temas", icon: <Palette size={15} />, run: () => onSelectTheme("emerald") },
    ];

    const trimmed = query.trim();
    if (!trimmed) return base;

    const lower = trimmed.toLowerCase();
    const filtered = base.filter(
      (a) => a.label.toLowerCase().includes(lower) || a.group.toLowerCase().includes(lower)
    );

    filtered.unshift(
      {
        id: "search-ytm",
        label: `Buscar "${trimmed}" en YouTube Music`,
        group: "Búsqueda rápida",
        icon: <Youtube size={15} />,
        run: () => onSearchQuery(trimmed, "youtube"),
      },
      {
        id: "search-sp",
        label: `Buscar "${trimmed}" en Spotify`,
        group: "Búsqueda rápida",
        icon: <Search size={15} />,
        run: () => onSearchQuery(trimmed, "search"),
      }
    );

    return filtered;
  }, [
    query,
    onSelectTab,
    onSearchQuery,
    onTogglePlay,
    onNext,
    onPrev,
    onToggleFullscreen,
    onToggleZen,
    onToggleMiniPlayer,
    onToggleIsland,
    onToggleRomanization,
    onToggleDiscordRpc,
    onSelectTheme,
  ]);

  if (!open) return null;

  const safeIdx = Math.min(activeIndex, Math.max(0, actions.length - 1));

  const runAction = (act: PaletteAction | undefined) => {
    if (!act) return;
    onClose();
    act.run();
  };

  return (
    <div className="cmd-palette-backdrop" onClick={onClose}>
      <div className="cmd-palette-card" onClick={(e) => e.stopPropagation()}>
        <div className="cmd-palette-input-row">
          <Command size={16} color="var(--accent)" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => (i + 1) % Math.max(1, actions.length));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => (i - 1 + Math.max(1, actions.length)) % Math.max(1, actions.length));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runAction(actions[safeIdx]);
              }
            }}
            placeholder="Escribe un comando, tema o canción a buscar..."
          />
          <span className="kbd-hint">Esc</span>
        </div>

        <div className="cmd-palette-list">
          {actions.map((act, idx) => (
            <button
              key={act.id}
              type="button"
              className={`cmd-palette-item ${idx === safeIdx ? "active" : ""}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => runAction(act)}
            >
              <span className="cmd-palette-item-left">
                {act.icon}
                <span>{act.label}</span>
              </span>
              <span className="cmd-palette-item-right">
                <span className="cmd-palette-group">{act.group}</span>
                {act.hint && <span className="kbd-hint">{act.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
