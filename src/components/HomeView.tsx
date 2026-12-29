import React, { useMemo } from "react";
import {
  Clock,
  Cpu,
  Disc3,
  Heart,
  ListPlus,
  Music2,
  Play,
  RefreshCw,
  Settings,
  Sparkles,
  Youtube,
} from "lucide-react";
import { formatMs } from "../api";
import type {
  MystifyCard,
  MystifyHomeData,
  PlaylistSummary,
  RecentPlaylistEntry,
  SoloistStatus,
  TrackInfo,
  YtmPlaylist,
} from "../types";

interface Props {
  spotifyConnected: boolean;
  spotifyUser: string | null;
  mystifyHome?: MystifyHomeData | null;
  activeHomeFacet?: string;
  onChangeHomeFacet?: (facet: string) => void;
  playlists: PlaylistSummary[];
  ytmPlaylists: YtmPlaylist[];
  recentPlaylists: RecentPlaylistEntry[];
  recentTracks: TrackInfo[];
  topTracks: TrackInfo[];
  likedTracks: TrackInfo[];
  localTracks: TrackInfo[];
  soloistStatus: SoloistStatus | null;
  builtinReady: boolean;
  activeTrackId: string | null;
  isPlaying?: boolean;
  formatLabel?: string | null;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onOpenPlaylist: (playlist: PlaylistSummary) => void;
  onPlayPlaylist: (playlist: PlaylistSummary) => void;
  onOpenYtmPlaylist: (playlistId: string) => void;
  onPlayYtmPlaylist: (playlist: YtmPlaylist) => void;
  onRefreshRecent: () => void;
  onOpenLiked: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenWhatsNew?: () => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
}

const HomeViewInner: React.FC<Props> = ({
  spotifyConnected,
  spotifyUser,
  mystifyHome,
  activeHomeFacet = "",
  onChangeHomeFacet,
  playlists,
  ytmPlaylists,
  recentPlaylists,
  recentTracks,
  topTracks,
  likedTracks,
  localTracks,
  builtinReady,
  activeTrackId,
  isPlaying = false,
  formatLabel,
  onPlayTrack,
  onAddToQueue,
  onOpenPlaylist,
  onPlayPlaylist,
  onOpenYtmPlaylist,
  onPlayYtmPlaylist,
  onRefreshRecent,
  onOpenLiked,
  onOpenSettings,
  onOpenWhatsNew,
  onOpenArtist,
  onOpenAlbum,
  onTrackContextMenu,
}) => {
  const greeting = (() => {
    if (mystifyHome?.greeting) return mystifyHome.greeting;
    const h = new Date().getHours();
    if (h < 12) return "Buenos días";
    if (h < 19) return "Buenas tardes";
    return "Buenas noches";
  })();

  const engineLabel = builtinReady
    ? `Mystify Native · ${formatLabel || "Rust Audio"}`
    : "Modo Local / YT Music";

  const featuredTracks =
    topTracks.length > 0
      ? topTracks.slice(0, 8)
      : recentTracks.length > 0
        ? recentTracks.slice(0, 8)
        : localTracks.slice(0, 8);

  const quickPlaylists = useMemo(() => {
    const recentOrder = new Map<string, number>();
    recentPlaylists.forEach((rp, idx) => {
      if (rp.source === "spotify_api") {
        recentOrder.set(rp.id, idx);
      }
    });
    return [...playlists]
      .sort((a, b) => {
        const ra = recentOrder.get(a.id);
        const rb = recentOrder.get(b.id);
        if (ra !== undefined && rb !== undefined) return ra - rb;
        if (ra !== undefined) return -1;
        if (rb !== undefined) return 1;
        return 0;
      })
      .slice(0, 7);
  }, [playlists, recentPlaylists]);

  const handleOpenCard = (card: MystifyCard) => {
    if (card.kind === "album") {
      onOpenAlbum(card.id, "spotify_api");
      return;
    }
    if (card.kind === "artist") {
      onOpenArtist(card.id, "spotify_api");
      return;
    }
    if (card.kind === "track" && card.track) {
      onPlayTrack(card.track);
      return;
    }
    onOpenPlaylist({
      id: card.id,
      uri: card.uri,
      name: card.title,
      description: card.subtitle,
      cover_url: card.cover_url,
      track_count: 0,
      owner: card.subtitle || "Spotify",
    });
  };

  const handlePlayCard = (card: MystifyCard) => {
    if (card.kind === "track" && card.track) {
      onPlayTrack(card.track);
      return;
    }
    if (card.kind === "album") {
      onPlayTrack(
        {
          id: card.id,
          uri: card.uri,
          title: card.title,
          artist: card.subtitle,
          album: card.title,
          duration_ms: 0,
          cover_url: card.cover_url,
          source: "spotify_api",
          local_path: null,
          explicit: false,
          album_id: card.id,
        },
        card.uri
      );
      return;
    }
    onPlayPlaylist({
      id: card.id,
      uri: card.uri,
      name: card.title,
      description: card.subtitle,
      cover_url: card.cover_url,
      track_count: 0,
      owner: card.subtitle || "Spotify",
    });
  };

  const chips =
    mystifyHome && mystifyHome.chips.length > 0
      ? [{ id: "", label: "Todo" }, ...mystifyHome.chips]
      : [
          { id: "", label: "Todo" },
          { id: "music-chip", label: "Música" },
          { id: "podcasts-chip", label: "Podcasts" },
        ];

  return (
    <div className="home-view mystify-home">
      {/* Mystify top filter chips + engine pill */}
      <div className="mystify-home-top">
        <div className="mystify-filter-chips">
          {chips.map((c) => (
            <button
              key={c.id || "all"}
              type="button"
              className={`mystify-chip mystify-home-chip ${activeHomeFacet === c.id ? "active" : ""}`}
              onClick={() => onChangeHomeFacet?.(c.id)}
            >
              {c.label}
            </button>
          ))}
          {spotifyConnected && onOpenWhatsNew && (
            <button
              type="button"
              className="mystify-chip mystify-home-chip"
              onClick={onOpenWhatsNew}
            >
              <Sparkles size={12} style={{ marginRight: 5 }} />
              Novedades
            </button>
          )}
        </div>

        <button
          type="button"
          className={`engine-pill ${builtinReady ? "ready" : ""}`}
          onClick={onOpenSettings}
          title="Configuración de audio y temas"
        >
          <Cpu size={13} />
          <span>{engineLabel}</span>
        </button>
      </div>

      {/* Greeting when not in compact home */}
      <div className="mystify-home-greeting-row">
        <h1 className="home-greeting">
          {spotifyUser ? `${greeting}, ${spotifyUser}` : greeting}
        </h1>
      </div>

      {/* Mystify 2-column translucent glass quick-access grid */}
      {(spotifyConnected || quickPlaylists.length > 0 || ytmPlaylists.length > 0) && (
        <section className="mystify-quick-grid">
          {spotifyConnected && (
            <div className="mystify-quick-tile" onClick={onOpenLiked}>
              <div className="mystify-quick-art liked-grad">
                <Heart size={20} fill="currentColor" />
              </div>
              <div className="mystify-quick-meta">
                <div className="mystify-quick-title">Tus me gusta</div>
                <div className="mystify-quick-sub">
                  {likedTracks.length > 0 ? `${likedTracks.length} canciones` : "Favoritos"}
                </div>
              </div>
              <button
                type="button"
                className="mystify-quick-play"
                onClick={(e) => {
                  e.stopPropagation();
                  if (likedTracks[0]) onPlayTrack(likedTracks[0], "spotify:collection:tracks", likedTracks);
                  else onOpenLiked();
                }}
                title="Reproducir Tus me gusta"
              >
                <Play size={15} fill="currentColor" />
              </button>
            </div>
          )}

          {quickPlaylists.map((pl) => (
            <div
              key={pl.id}
              className="mystify-quick-tile"
              onClick={() => onOpenPlaylist(pl)}
            >
              <div className="mystify-quick-art">
                {pl.cover_url ? (
                  <img src={pl.cover_url} alt={pl.name} loading="lazy" />
                ) : (
                  <Music2 size={18} />
                )}
              </div>
              <div className="mystify-quick-meta">
                <div className="mystify-quick-title" title={pl.name}>{pl.name}</div>
                <div className="mystify-quick-sub">{pl.owner || "Playlist"}</div>
              </div>
              <button
                type="button"
                className="mystify-quick-play"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayPlaylist(pl);
                }}
                title={`Reproducir ${pl.name}`}
              >
                <Play size={15} fill="currentColor" />
              </button>
            </div>
          ))}

          {quickPlaylists.length < 4 &&
            ytmPlaylists.slice(0, 4).map((pl) => (
              <div
                key={`ytm-${pl.id}`}
                className="mystify-quick-tile"
                onClick={() => onOpenYtmPlaylist(pl.id)}
              >
                <div className="mystify-quick-art">
                  {pl.cover_url ? (
                    <img src={pl.cover_url} alt={pl.name} loading="lazy" />
                  ) : (
                    <Youtube size={18} color="#ff4e45" />
                  )}
                </div>
                <div className="mystify-quick-meta">
                  <div className="mystify-quick-title">{pl.name}</div>
                  <div className="mystify-quick-sub">YT Music · {pl.tracks.length} pistas</div>
                </div>
                <button
                  type="button"
                  className="mystify-quick-play"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayYtmPlaylist(pl);
                  }}
                >
                  <Play size={15} fill="currentColor" />
                </button>
              </div>
            ))}
        </section>
      )}

      {/* Native Spotify Home shelves from Pathfinder GraphQL */}
      {mystifyHome &&
        mystifyHome.sections.map((section, idx) => {
          if (!section.cards || section.cards.length === 0) return null;
          return (
            <section key={section.uri || `${section.title}-${idx}`} className="mystify-shelf-section">
              <div className="mystify-shelf-header">
                <div>
                  <h2 className="mystify-shelf-title">{section.title || "Recomendado para ti"}</h2>
                  {section.subtitle && (
                    <p className="mystify-shelf-sub">{section.subtitle}</p>
                  )}
                </div>
              </div>
              <div className="mystify-shelf-row">
                {section.cards.slice(0, 12).map((card) => (
                  <div
                    key={card.uri || card.id}
                    className="mystify-media-card"
                    onClick={() => handleOpenCard(card)}
                  >
                    <div className={`mystify-media-art ${card.round ? "round" : ""}`}>
                      {card.cover_url ? (
                        <img src={card.cover_url} alt={card.title} loading="lazy" />
                      ) : (
                        <div className="mystify-media-art-fallback">
                          <Disc3 size={28} />
                        </div>
                      )}
                      <button
                        type="button"
                        className="mystify-card-play-fab"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePlayCard(card);
                        }}
                        title={`Reproducir ${card.title}`}
                      >
                        <Play size={16} fill="currentColor" />
                      </button>
                    </div>
                    <div className="mystify-media-title" title={card.title}>
                      {card.title}
                    </div>
                    <div className="mystify-media-sub" title={card.subtitle}>
                      {card.subtitle}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          );
        })}

      {/* Featured / Recently Played Tracks */}
      {featuredTracks.length > 0 && (
        <section className="mystify-shelf-section">
          <div className="mystify-shelf-header">
            <h2 className="mystify-shelf-title">
              <Clock size={16} style={{ marginRight: 7, verticalAlign: -2 }} />
              {recentTracks.length > 0 ? "Escuchado recientemente" : "Tu música"}
            </h2>
            <button type="button" className="glass-btn" onClick={onRefreshRecent}>
              <RefreshCw size={12} />
              <span>Actualizar</span>
            </button>
          </div>
          <div className="track-list">
            {featuredTracks.map((tr, idx) => {
              const active = activeTrackId === tr.id;
              return (
                <div
                  key={`${tr.id}-${idx}`}
                  className={`track-row ${active ? "active" : ""}`}
                  onClick={() => onPlayTrack(tr, undefined, featuredTracks)}
                  onContextMenu={(e) => {
                    if (onTrackContextMenu) {
                      e.preventDefault();
                      onTrackContextMenu(tr, e);
                    }
                  }}
                >
                  <div className="track-art">
                    {tr.cover_url ? (
                      <img src={tr.cover_url} alt="" loading="lazy" />
                    ) : (
                      <Music2 size={15} color="var(--ink-muted)" />
                    )}
                  </div>
                  <div className="track-main">
                    <div className="track-name" style={{ color: active ? "var(--accent)" : undefined }}>
                      {tr.title}
                    </div>
                    <div className="track-sub">
                      {tr.artist}
                      {tr.album ? ` · ${tr.album}` : ""}
                    </div>
                  </div>
                  {active && isPlaying ? (
                    <span className="mystify-eq-bars"><i /><i /><i /></span>
                  ) : (
                    <div className="track-dur">{formatMs(tr.duration_ms)}</div>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddToQueue(tr);
                    }}
                    title="Añadir a la cola"
                  >
                    <ListPlus size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Connect Spotify CTA when in guest mode */}
      {!spotifyConnected && (
        <section className="glass-panel" style={{ padding: 24, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }}>
              Conecta Spotify en 1 clic (sin Soloist ni claves)
            </div>
            <div style={{ fontSize: 13, color: "var(--ink-secondary)" }}>
              Reproduce tu biblioteca, playlists, FLAC Lossless / 320 kbps y letras palabra a palabra directamente en Rust.
            </div>
          </div>
          <button type="button" className="glass-btn primary" onClick={onOpenSettings}>
            <Settings size={14} />
            <span>Conectar cuenta</span>
          </button>
        </section>
      )}
    </div>
  );
};

export const HomeView = React.memo(HomeViewInner);
