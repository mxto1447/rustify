import React, { useMemo, useState } from "react";
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock,
  Disc3,
  FolderInput,
  FolderOpen,
  Heart,
  History,
  House,
  LayoutGrid,
  Library,
  List,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Puzzle,
  Radio,
  Search,
  Server,
  Settings,
  Sliders,
  Sparkles,
  User,
  Wallpaper,
  X,
  Youtube,
} from "lucide-react";
import type {
  MystifyLibraryItem,
  NavTab,
  PlaylistSummary,
  SoloistStatus,
  YtmPlaylist,
} from "../types";

interface Props {
  activeTab: NavTab;
  collapsed: boolean;
  pinned?: boolean;
  libraryViewMode?: "list" | "grid" | string;
  wallpaperCount: number;
  currentVersion: string;
  updateAvailable: boolean;
  spotifyConnected: boolean;
  spotifyUser: string | null;
  spotifyAvatar?: string | null;
  playlists: PlaylistSummary[];
  libraryItems?: MystifyLibraryItem[];
  ytmPlaylists: YtmPlaylist[];
  selectedPlaylistId: string | null;
  selectedYtmPlaylistId: string | null;
  activeContextUri?: string | null;
  isPlaying?: boolean;
  soloistStatus: SoloistStatus | null;
  builtinReady: boolean;
  jamActive?: boolean;
  onSelectTab: (tab: NavTab) => void;
  onSelectPlaylist: (playlist: PlaylistSummary) => void;
  onOpenLiked?: () => void;
  onOpenAlbum?: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenArtist?: (id: string, source: "spotify_api" | "youtube") => void;
  onSelectYtmPlaylist: (playlistId: string | null) => void;
  onOpenImportModal: () => void;
  onToggleCollapse: () => void;
  onToggleLibraryViewMode?: () => void;
  onNavigateBack?: () => void;
  onNavigateForward?: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
}

type LibFilter = "all" | "playlist" | "album" | "artist" | "show" | "folder" | "ytm";

const SidebarInner: React.FC<Props> = ({
  activeTab,
  collapsed,
  libraryViewMode = "list",
  wallpaperCount,
  currentVersion,
  updateAvailable,
  spotifyConnected,
  spotifyUser,
  spotifyAvatar,
  playlists,
  libraryItems = [],
  ytmPlaylists,
  selectedPlaylistId,
  selectedYtmPlaylistId,
  activeContextUri,
  isPlaying = false,
  soloistStatus,
  builtinReady,
  jamActive = false,
  onSelectTab,
  onSelectPlaylist,
  onOpenLiked,
  onOpenAlbum,
  onOpenArtist,
  onSelectYtmPlaylist,
  onOpenImportModal,
  onToggleCollapse,
  onToggleLibraryViewMode,
  onNavigateBack,
  onNavigateForward,
  canGoBack = false,
  canGoForward = false,
}) => {
  const [libFilter, setLibFilter] = useState<LibFilter>("all");
  const [libSearchOpen, setLibSearchOpen] = useState(false);
  const [libSearch, setLibSearch] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);

  const audioOk = Boolean(soloistStatus?.paired || builtinReady);

  // Merge rich Mystify LibraryV3 items with playlists fallback
  const mergedLibrary = useMemo<MystifyLibraryItem[]>(() => {
    if (libraryItems.length > 0) return libraryItems;
    const base: MystifyLibraryItem[] = [];
    if (spotifyConnected) {
      base.push({
        uri: "spotify:collection:tracks",
        id: "liked",
        kind: "liked_songs",
        name: "Tus me gusta",
        subtitle: "Playlist · Spotify",
        cover_url: null,
        pinned: true,
        count: null,
      });
    }
    for (const pl of playlists) {
      base.push({
        uri: pl.uri,
        id: pl.id,
        kind: "playlist",
        name: pl.name,
        subtitle: `Playlist · ${pl.owner || "Spotify"}`,
        cover_url: pl.cover_url,
        pinned: false,
        count: pl.track_count,
      });
    }
    return base;
  }, [libraryItems, playlists, spotifyConnected]);

  const filteredLibrary = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return mergedLibrary.filter((item) => {
      if (libFilter === "ytm") return false;
      if (libFilter !== "all") {
        if (libFilter === "playlist" && item.kind !== "playlist" && item.kind !== "liked_songs") {
          return false;
        } else if (libFilter !== "playlist" && item.kind !== libFilter) {
          return false;
        }
      }
      if (q && !item.name.toLowerCase().includes(q) && !item.subtitle.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [mergedLibrary, libFilter, libSearch]);

  const filteredYtm = useMemo(() => {
    if (libFilter !== "all" && libFilter !== "ytm") return [];
    const q = libSearch.trim().toLowerCase();
    if (!q) return ytmPlaylists;
    return ytmPlaylists.filter((p) => p.name.toLowerCase().includes(q));
  }, [ytmPlaylists, libFilter, libSearch]);

  const handleLibItemClick = (item: MystifyLibraryItem) => {
    if (item.kind === "liked_songs") {
      if (onOpenLiked) onOpenLiked();
      else onSelectTab("library");
      return;
    }
    if (item.kind === "album" && onOpenAlbum) {
      onOpenAlbum(item.id, "spotify_api");
      return;
    }
    if (item.kind === "artist" && onOpenArtist) {
      onOpenArtist(item.id, "spotify_api");
      return;
    }
    const existing = playlists.find((p) => p.id === item.id);
    onSelectPlaylist(
      existing ?? {
        id: item.id,
        uri: item.uri,
        name: item.name,
        description: "",
        cover_url: item.cover_url,
        track_count: item.count ?? 0,
        owner: item.subtitle,
      }
    );
  };

  return (
    <aside className={`sidebar mystify-sidebar ${collapsed ? "collapsed" : ""}`}>
      {/* Mystify top bar inside floating sidebar */}
      <div className="mystify-sidebar-top">
        {!collapsed && (
          <div className="mystify-nav-arrows">
            <button
              type="button"
              className="icon-btn"
              disabled={!canGoBack}
              onClick={onNavigateBack}
              title="Atrás"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={!canGoForward}
              onClick={onNavigateForward}
              title="Adelante"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
        <div className="mystify-top-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleCollapse}
            title={collapsed ? "Expandir barra lateral" : "Contraer barra lateral"}
          >
            {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
          {!collapsed && (
            <>
              <button
                type="button"
                className={`icon-btn mystify-orb-btn ${activeTab === "whatsnew" ? "active" : ""}`}
                onClick={() => onSelectTab("whatsnew")}
                title="Novedades de artistas que sigues (What's New)"
              >
                <Sparkles size={15} />
              </button>
              <button
                type="button"
                className={`mystify-avatar-btn ${activeTab === "settings" ? "active" : ""}`}
                onClick={() => onSelectTab("settings")}
                title={spotifyUser ? `${spotifyUser} · Ajustes y Temas` : "Ajustes y Temas"}
              >
                {spotifyAvatar ? (
                  <img src={spotifyAvatar} alt={spotifyUser || "Perfil"} />
                ) : (
                  <User size={14} />
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mystify 3-tile primary pill row (Home / Recents / Local) */}
      {!collapsed ? (
        <div className="mystify-primary-pills">
          <button
            type="button"
            className={`mystify-pill-tile ${activeTab === "home" ? "active" : ""}`}
            onClick={() => onSelectTab("home")}
          >
            <House size={16} />
            <span>Inicio</span>
          </button>
          <button
            type="button"
            className={`mystify-pill-tile ${activeTab === "history" ? "active" : ""}`}
            onClick={() => onSelectTab("history")}
          >
            <Clock size={16} />
            <span>Recientes</span>
          </button>
          <button
            type="button"
            className={`mystify-pill-tile ${activeTab === "library" && !selectedPlaylistId ? "active" : ""}`}
            onClick={() => onSelectTab("library")}
          >
            <FolderOpen size={16} />
            <span>Local</span>
          </button>
        </div>
      ) : (
        <div className="nav-group">
          <button type="button" className={`nav-item ${activeTab === "home" ? "active" : ""}`} onClick={() => onSelectTab("home")} title="Inicio">
            <House size={17} />
          </button>
          <button type="button" className={`nav-item ${activeTab === "search" ? "active" : ""}`} onClick={() => onSelectTab("search")} title="Buscar">
            <Search size={17} />
          </button>
          <button type="button" className={`nav-item ${activeTab === "whatsnew" ? "active" : ""}`} onClick={() => onSelectTab("whatsnew")} title="Novedades">
            <Sparkles size={17} />
          </button>
          <button type="button" className={`nav-item ${activeTab === "library" ? "active" : ""}`} onClick={() => onSelectTab("library")} title="Biblioteca">
            <Library size={17} />
          </button>
          <button type="button" className={`nav-item ${activeTab === "youtube" ? "active" : ""}`} onClick={() => onSelectTab("youtube")} title="YouTube Music">
            <Youtube size={17} />
          </button>
          <button type="button" className={`nav-item ${activeTab === "wallpaper" ? "active" : ""}`} onClick={() => onSelectTab("wallpaper")} title="Fondos Wallpaper Engine">
            <Wallpaper size={17} />
          </button>
          <button type="button" className={`nav-item ${activeTab === "equalizer" ? "active" : ""}`} onClick={() => onSelectTab("equalizer")} title="Ecualizador">
            <Sliders size={17} />
          </button>
          <button type="button" className={`nav-item ${activeTab === "settings" ? "active" : ""}`} onClick={() => onSelectTab("settings")} title="Ajustes">
            <Settings size={17} />
          </button>
        </div>
      )}

      {/* Rustify quick tools row (Wallpaper Engine, YT Music, EQ, More) */}
      {!collapsed && (
        <div className="mystify-tools-strip">
          <button
            type="button"
            className={`mystify-mini-pill ${activeTab === "youtube" ? "active" : ""}`}
            onClick={() => onSelectTab("youtube")}
            title="YouTube Music"
          >
            <Youtube size={13} />
            <span>YT Music</span>
          </button>
          <button
            type="button"
            className={`mystify-mini-pill ${activeTab === "wallpaper" ? "active" : ""}`}
            onClick={() => onSelectTab("wallpaper")}
            title="Wallpaper Engine"
          >
            <Wallpaper size={13} />
            <span>Fondos{wallpaperCount > 0 ? ` (${wallpaperCount})` : ""}</span>
          </button>
          <button
            type="button"
            className={`mystify-mini-pill ${activeTab === "equalizer" ? "active" : ""}`}
            onClick={() => onSelectTab("equalizer")}
            title="Ecualizador 6/12 bandas & Pitch"
          >
            <Sliders size={13} />
            <span>EQ</span>
          </button>
          <button
            type="button"
            className={`mystify-mini-pill ${moreOpen ? "active" : ""}`}
            onClick={() => setMoreOpen((v) => !v)}
            title="Más herramientas (Radio, Jam, Plugins, Updates)"
          >
            <span>•••</span>
          </button>
        </div>
      )}

      {!collapsed && moreOpen && (
        <div className="mystify-more-drawer">
          <button type="button" className={`nav-item ${activeTab === "now" ? "active" : ""}`} onClick={() => { onSelectTab("now"); setMoreOpen(false); }}>
            <Disc3 size={15} /><span>Reproduciendo</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === "providers" ? "active" : ""}`} onClick={() => { onSelectTab("providers"); setMoreOpen(false); }}>
            <Server size={15} /><span>Servidores y Radio</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === "jam" ? "active" : ""}`} onClick={() => { onSelectTab("jam"); setMoreOpen(false); }}>
            <Radio size={15} /><span>Jam & Remoto</span>
            {jamActive && <span className="jam-dot" style={{ marginLeft: "auto" }} />}
          </button>
          <button type="button" className={`nav-item ${activeTab === "plugins" ? "active" : ""}`} onClick={() => { onSelectTab("plugins"); setMoreOpen(false); }}>
            <Puzzle size={15} /><span>Plugins</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === "history" ? "active" : ""}`} onClick={() => { onSelectTab("history"); setMoreOpen(false); }}>
            <BarChart3 size={15} /><span>Estadísticas</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === "changelog" ? "active" : ""}`} onClick={() => { onSelectTab("changelog"); setMoreOpen(false); }}>
            <History size={15} /><span>Novedades v{currentVersion}</span>
            {updateAvailable && <span className="nav-badge highlight">Nueva</span>}
          </button>
          <button type="button" className="nav-item" onClick={() => { onOpenImportModal(); setMoreOpen(false); }}>
            <FolderInput size={15} /><span>Importar M3U / Playlist</span>
          </button>
        </div>
      )}

      {/* Library section modeled directly after Mystify */}
      {!collapsed && (
        <div className="mystify-library-section">
          <div className="mystify-library-header">
            <div className="mystify-library-title-group">
              <span className="mystify-library-title">Biblioteca</span>
              {onToggleLibraryViewMode && (
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 24, height: 24 }}
                  onClick={onToggleLibraryViewMode}
                  title={libraryViewMode === "grid" ? "Cambiar a lista" : "Cambiar a cuadrícula"}
                >
                  {libraryViewMode === "grid" ? <List size={14} /> : <LayoutGrid size={14} />}
                </button>
              )}
            </div>
            <div className="mystify-library-actions">
              <button
                type="button"
                className={`icon-btn ${libSearchOpen ? "active" : ""}`}
                style={{ width: 26, height: 26 }}
                onClick={() => {
                  setLibSearchOpen((v) => !v);
                  if (libSearchOpen) setLibSearch("");
                }}
                title="Filtrar biblioteca"
              >
                {libSearchOpen ? <X size={13} /> : <Search size={13} />}
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                onClick={onOpenImportModal}
                title="Importar playlist"
              >
                <FolderInput size={13} />
              </button>
            </div>
          </div>

          {libSearchOpen && (
            <div className="mystify-lib-search-box">
              <input
                type="text"
                className="mystify-lib-search-input"
                placeholder="Filtrar en tu biblioteca…"
                value={libSearch}
                onChange={(e) => setLibSearch(e.target.value)}
                autoFocus
              />
            </div>
          )}

          <div className="mystify-filter-chips">
            {(
              [
                ["all", "Todo"],
                ["playlist", "Playlists"],
                ["album", "Álbumes"],
                ["artist", "Artistas"],
                ["show", "Podcasts"],
                ["ytm", "YT Music"],
              ] as [LibFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`mystify-chip ${libFilter === key ? "active" : ""}`}
                onClick={() => setLibFilter(libFilter === key && key !== "all" ? "all" : key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={`mystify-library-list ${libraryViewMode === "grid" ? "grid-mode" : ""}`}>
            {filteredLibrary.map((item) => {
              const isSelected =
                (item.kind === "playlist" && selectedPlaylistId === item.id) ||
                (item.kind === "liked_songs" && activeTab === "library" && !selectedPlaylistId);
              const isItemPlaying =
                isPlaying && activeContextUri && item.uri && activeContextUri === item.uri;

              return (
                <button
                  key={item.uri || item.id}
                  type="button"
                  className={`mystify-lib-row ${isSelected ? "active" : ""} ${isItemPlaying ? "playing" : ""}`}
                  onClick={() => handleLibItemClick(item)}
                  title={`${item.name} — ${item.subtitle}`}
                >
                  <div className={`mystify-lib-art ${item.kind === "artist" ? "round" : ""} ${item.kind === "liked_songs" ? "liked-grad" : ""}`}>
                    {item.kind === "liked_songs" ? (
                      <Heart size={15} fill="currentColor" />
                    ) : item.cover_url ? (
                      <img src={item.cover_url} alt="" loading="lazy" />
                    ) : (
                      <Music2 size={14} />
                    )}
                  </div>
                  <div className="mystify-lib-meta">
                    <div className="mystify-lib-name">{item.name}</div>
                    <div className="mystify-lib-sub">
                      {item.pinned && <Pin size={10} className="mystify-pin-icon" />}
                      <span>
                        {item.count != null && item.kind === "liked_songs"
                          ? `${item.count} canciones`
                          : item.subtitle}
                      </span>
                    </div>
                  </div>
                  {isItemPlaying && (
                    <span className="mystify-eq-bars" aria-label="Reproduciendo">
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                </button>
              );
            })}

            {filteredYtm.map((pl) => (
              <button
                key={`ytm-${pl.id}`}
                type="button"
                className={`mystify-lib-row ${selectedYtmPlaylistId === pl.id ? "active" : ""}`}
                onClick={() => onSelectYtmPlaylist(pl.id)}
                title={`${pl.name} · YT Music`}
              >
                <div className="mystify-lib-art">
                  {pl.cover_url ? (
                    <img src={pl.cover_url} alt="" loading="lazy" />
                  ) : (
                    <Youtube size={14} color="#ff4e45" />
                  )}
                </div>
                <div className="mystify-lib-meta">
                  <div className="mystify-lib-name">{pl.name}</div>
                  <div className="mystify-lib-sub">YT Music · {pl.tracks.length} pistas</div>
                </div>
              </button>
            ))}

            {filteredLibrary.length === 0 && filteredYtm.length === 0 && (
              <div className="mystify-lib-empty">
                {spotifyConnected
                  ? "No hay resultados con ese filtro."
                  : "Conecta Spotify o guarda playlists de YouTube Music."}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Subtle native engine status pill at bottom */}
      {!collapsed && (
        <button
          type="button"
          className={`mystify-engine-foot ${audioOk ? "ready" : ""}`}
          onClick={() => onSelectTab("settings")}
          title="Estado del motor de audio nativo Mystify"
        >
          <span className={`mystify-engine-dot ${audioOk ? "on" : ""}`} />
          <span className="mystify-engine-label">
            {audioOk
              ? `Mystify Native · ${soloistStatus?.stream_quality || "Audio Rust"}`
              : "Conectar cuenta Spotify"}
          </span>
        </button>
      )}
    </aside>
  );
};

export const Sidebar = React.memo(SidebarInner);
