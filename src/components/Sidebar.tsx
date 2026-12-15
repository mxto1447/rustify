import React, { useState } from "react";
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Disc3,
  FolderInput,
  History,
  House,
  Library,
  ListMusic,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Puzzle,
  Radio,
  Search,
  Server,
  Settings,
  Sliders,
  Wallpaper,
  Youtube,
} from "lucide-react";
import type { NavTab, PlaylistSummary, SoloistStatus, YtmPlaylist } from "../types";

interface Props {
  activeTab: NavTab;
  collapsed: boolean;
  wallpaperCount: number;
  currentVersion: string;
  updateAvailable: boolean;
  spotifyConnected: boolean;
  spotifyUser: string | null;
  playlists: PlaylistSummary[];
  ytmPlaylists: YtmPlaylist[];
  selectedPlaylistId: string | null;
  selectedYtmPlaylistId: string | null;
  soloistStatus: SoloistStatus | null;
  builtinReady: boolean;
  jamActive?: boolean;
  onSelectTab: (tab: NavTab) => void;
  onSelectPlaylist: (playlist: PlaylistSummary) => void;
  onSelectYtmPlaylist: (playlistId: string | null) => void;
  onOpenImportModal: () => void;
  onToggleCollapse: () => void;
}

const SidebarInner: React.FC<Props> = ({
  activeTab,
  collapsed,
  wallpaperCount,
  currentVersion,
  updateAvailable,
  spotifyConnected,
  spotifyUser,
  playlists,
  ytmPlaylists,
  selectedPlaylistId,
  selectedYtmPlaylistId,
  soloistStatus,
  builtinReady,
  jamActive = false,
  onSelectTab,
  onSelectPlaylist,
  onSelectYtmPlaylist,
  onOpenImportModal,
  onToggleCollapse,
}) => {
  const [spOpen, setSpOpen] = useState(true);
  const [ytmOpen, setYtmOpen] = useState(true);

  const mainItems: { id: NavTab; label: string; icon: React.ReactNode; liveDot?: boolean }[] = [
    { id: "home", label: "Inicio", icon: <House size={17} /> },
    { id: "now", label: "Reproduciendo", icon: <Disc3 size={17} /> },
    { id: "search", label: "Buscar", icon: <Search size={17} /> },
    { id: "youtube", label: "YouTube Music", icon: <Youtube size={17} /> },
    { id: "providers", label: "Servidores y Radio", icon: <Server size={17} /> },
    { id: "library", label: "Biblioteca", icon: <Library size={17} /> },
    { id: "jam", label: "Jam & Remoto", icon: <Radio size={17} />, liveDot: jamActive },
    { id: "history", label: "Historial y Stats", icon: <BarChart3 size={17} /> },
  ];

  const studioItems: {
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    badge?: string;
    highlightBadge?: boolean;
  }[] = [
    { id: "plugins", label: "Plugins", icon: <Puzzle size={17} /> },
    {
      id: "wallpaper",
      label: "Fondos",
      icon: <Wallpaper size={17} />,
      badge: wallpaperCount > 0 ? String(wallpaperCount) : undefined,
    },
    { id: "equalizer", label: "Ecualizador", icon: <Sliders size={17} /> },
    {
      id: "changelog",
      label: "Novedades",
      icon: <History size={17} />,
      badge: updateAvailable ? "Nueva" : `v${currentVersion}`,
      highlightBadge: updateAvailable,
    },
    { id: "settings", label: "Ajustes", icon: <Settings size={17} /> },
  ];

  const audioOk = Boolean(soloistStatus?.paired || builtinReady);

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="nav-group">
        {mainItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav-item ${
              activeTab === item.id &&
              !(item.id === "library" && selectedPlaylistId) &&
              !(item.id === "youtube" && selectedYtmPlaylistId)
                ? "active"
                : ""
            }`}
            onClick={() => onSelectTab(item.id)}
            title={item.label}
          >
            {item.icon}
            {!collapsed && <span>{item.label}</span>}
            {!collapsed && item.liveDot && <span className="jam-dot" style={{ marginLeft: "auto" }} />}
          </button>
        ))}
      </div>

      {/* Collapsible Playlists Rail (Spotify + YouTube Music) */}
      {!collapsed && (
        <div className="sidebar-playlists">
          {spotifyConnected && playlists.length > 0 && (
            <>
              <button
                type="button"
                className="sidebar-section-toggle"
                onClick={() => setSpOpen((v) => !v)}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  {spOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  Playlists Spotify ({playlists.length})
                </span>
              </button>
              {spOpen && (
                <div className="sidebar-playlist-scroll">
                  {playlists.map((pl) => {
                    const active = activeTab === "library" && selectedPlaylistId === pl.id;
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        className={`sidebar-pl-item ${active ? "active" : ""}`}
                        onClick={() => onSelectPlaylist(pl)}
                        title={pl.name}
                      >
                        <div className="sidebar-pl-thumb">
                          {pl.cover_url ? (
                            <img src={pl.cover_url} loading="lazy" decoding="async" alt="" />
                          ) : (
                            <Music2 size={12} color="var(--ink-muted)" />
                          )}
                        </div>
                        <span className="sidebar-pl-name">{pl.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingRight: 4,
            }}
          >
            <button
              type="button"
              className="sidebar-section-toggle"
              style={{ flex: 1 }}
              onClick={() => setYtmOpen((v) => !v)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                {ytmOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                Playlists YTM ({ytmPlaylists.length})
              </span>
            </button>
            <div className="sidebar-pl-actions">
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                title="Importar .M3U o convertir playlist de Spotify a YTM"
                onClick={onOpenImportModal}
              >
                <FolderInput size={12} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                title="Ver todas o crear playlist en YouTube Music"
                onClick={() => onSelectYtmPlaylist(null)}
              >
                <Plus size={12} />
              </button>
            </div>
          </div>

          {ytmOpen && ytmPlaylists.length > 0 && (
            <div className="sidebar-playlist-scroll">
              {ytmPlaylists.map((pl) => {
                const active = activeTab === "youtube" && selectedYtmPlaylistId === pl.id;
                return (
                  <button
                    key={pl.id}
                    type="button"
                    className={`sidebar-pl-item ${active ? "active" : ""}`}
                    onClick={() => onSelectYtmPlaylist(pl.id)}
                    title={`${pl.name} (${pl.tracks.length})`}
                  >
                    <div className="sidebar-pl-thumb">
                      {pl.cover_url ? (
                        <img src={pl.cover_url} loading="lazy" decoding="async" alt="" />
                      ) : (
                        <ListMusic size={12} color="#ff4e45" />
                      )}
                    </div>
                    <span className="sidebar-pl-name">{pl.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="sidebar-footer">
        <div className="nav-group" style={{ gap: 2 }}>
          {!collapsed && <div className="nav-section-label">Estudio</div>}
          {studioItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${activeTab === item.id ? "active" : ""}`}
              onClick={() => onSelectTab(item.id)}
              title={item.label}
            >
              {item.icon}
              {!collapsed && <span>{item.label}</span>}
              {!collapsed && item.badge && (
                <span className={`nav-badge ${item.highlightBadge ? "accent" : ""}`}>
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="sidebar-account-row">
          {!collapsed && (
            <button
              type="button"
              className="status-chip"
              onClick={() => onSelectTab("settings")}
              title={
                audioOk
                  ? "Audio listo — clic para abrir Ajustes"
                  : "Modo sin cuenta / YouTube Music y Local listos — clic para conectar Spotify"
              }
            >
              <span className={`status-led ${audioOk ? "" : spotifyConnected ? "amber" : "warn"}`} />
              <div className="status-chip-text" style={{ textAlign: "left" }}>
                <span className="status-chip-user">
                  {spotifyConnected ? spotifyUser || "Spotify" : "YTM + Local"}
                </span>
                <span className="status-chip-engine">
                  {soloistStatus?.paired
                    ? "Soloist Lossless"
                    : builtinReady
                      ? "Rust Nativo"
                      : "Conectar Spotify"}
                </span>
              </div>
            </button>
          )}

          <button
            type="button"
            className="collapse-btn"
            onClick={onToggleCollapse}
            title={collapsed ? "Expandir barra lateral" : "Compactar barra lateral"}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
      </div>
    </aside>
  );
};

export const Sidebar = React.memo(SidebarInner);
