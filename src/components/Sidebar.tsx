import React from "react";
import {
  Clock,
  Disc3,
  History,
  House,
  Library,
  ListMusic,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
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
  onSelectTab: (tab: NavTab) => void;
  onSelectPlaylist: (playlist: PlaylistSummary) => void;
  onSelectYtmPlaylist: (playlistId: string | null) => void;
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
  onSelectTab,
  onSelectPlaylist,
  onSelectYtmPlaylist,
  onToggleCollapse,
}) => {
  const mainItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: "home", label: "Inicio", icon: <House size={17} /> },
    { id: "now", label: "Reproduciendo", icon: <Disc3 size={17} /> },
    { id: "search", label: "Buscar", icon: <Search size={17} /> },
    { id: "youtube", label: "YouTube Music", icon: <Youtube size={17} /> },
    { id: "library", label: "Biblioteca", icon: <Library size={17} /> },
    { id: "history", label: "Historial", icon: <Clock size={17} /> },
  ];

  const studioItems: {
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    badge?: string;
    highlightBadge?: boolean;
  }[] = [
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
          </button>
        ))}
      </div>

      {/* Playlists Rail (Spotify + YouTube Music) */}
      {!collapsed && ((spotifyConnected && playlists.length > 0) || ytmPlaylists.length > 0) && (
        <div className="sidebar-playlists">
          {spotifyConnected && playlists.length > 0 && (
            <>
              <div className="nav-section-label">Playlists</div>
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
            </>
          )}

          {ytmPlaylists.length > 0 && (
            <>
              <div className="nav-section-label" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingRight: 8 }}>
                <span>Playlists YTM</span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 20, height: 20 }}
                  title="Ver todas o crear playlist en YouTube Music"
                  onClick={() => onSelectYtmPlaylist(null)}
                >
                  <Plus size={12} />
                </button>
              </div>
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
            </>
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
            <div className="status-chip" title={audioOk ? "Audio nativo listo" : "Configura el audio en Ajustes"}>
              <span className={`status-led ${audioOk ? "" : spotifyConnected ? "amber" : "warn"}`} />
              <div className="status-chip-text">
                <span className="status-chip-user">
                  {spotifyConnected ? spotifyUser || "Spotify" : "Modo Local"}
                </span>
                <span className="status-chip-engine">
                  {soloistStatus?.paired
                    ? "Soloist Lossless"
                    : builtinReady
                      ? "Rust Nativo"
                      : "Audio pendiente"}
                </span>
              </div>
            </div>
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
