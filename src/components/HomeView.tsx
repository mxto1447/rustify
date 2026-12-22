import React, { useMemo } from "react";
import {
  Clock,
  Cpu,
  Flame,
  Heart,
  ListMusic,
  ListPlus,
  Music2,
  Play,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Youtube,
} from "lucide-react";
import { formatMs } from "../api";
import { ForYouShelf } from "./ForYouShelf";
import type {
  PlaylistSummary,
  RecentPlaylistEntry,
  SoloistStatus,
  TrackInfo,
  YtmPlaylist,
} from "../types";

interface Props {
  spotifyConnected: boolean;
  spotifyUser: string | null;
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
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onStartRadio: (track: TrackInfo) => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
}

const HomeViewInner: React.FC<Props> = ({
  spotifyConnected,
  spotifyUser,
  playlists,
  ytmPlaylists,
  recentPlaylists,
  recentTracks,
  topTracks,
  likedTracks,
  localTracks,
  soloistStatus,
  builtinReady,
  activeTrackId,
  onPlayTrack,
  onAddToQueue,
  onOpenPlaylist,
  onPlayPlaylist,
  onOpenYtmPlaylist,
  onPlayYtmPlaylist,
  onRefreshRecent,
  onOpenLiked,
  onOpenSearch,
  onOpenSettings,
  onOpenArtist,
  onOpenAlbum,
  onStartRadio,
  onTrackContextMenu,
}) => {
  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return "Buenos días";
    if (h < 19) return "Buenas tardes";
    return "Buenas noches";
  })();

  const audioReady = Boolean(soloistStatus?.paired || builtinReady);
  const engineLabel = soloistStatus?.paired
    ? `Spotify Soloist · ${soloistStatus.stream_quality || "Lossless"}`
    : builtinReady
      ? "Rust Integrado · 320 kbps"
      : soloistStatus?.running
        ? "Soloist esperando vinculación"
        : "Sin motor de audio local";

  const featuredTracks =
    topTracks.length > 0
      ? topTracks.slice(0, 8)
      : recentTracks.length > 0
        ? recentTracks.slice(0, 8)
        : localTracks.slice(0, 8);

  // Order quick-play Spotify tiles prioritizing recently played playlists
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
      .slice(0, 5);
  }, [playlists, recentPlaylists]);

  const handleOpenRecentPlaylist = (entry: RecentPlaylistEntry) => {
    if (entry.source === "youtube") {
      onOpenYtmPlaylist(entry.id);
      return;
    }
    const found = playlists.find((p) => p.id === entry.id);
    if (found) {
      onOpenPlaylist(found);
    } else {
      onOpenPlaylist({
        id: entry.id,
        uri: entry.uri,
        name: entry.name,
        description: "",
        cover_url: entry.cover_url,
        track_count: entry.track_count,
        owner: entry.subtitle || "Spotify",
      });
    }
  };

  const handlePlayRecentPlaylist = (entry: RecentPlaylistEntry) => {
    if (entry.source === "youtube") {
      const ytmPl = ytmPlaylists.find((p) => p.id === entry.id);
      if (ytmPl) {
        onPlayYtmPlaylist(ytmPl);
      } else {
        onOpenYtmPlaylist(entry.id);
      }
      return;
    }
    const found = playlists.find((p) => p.id === entry.id);
    onPlayPlaylist(
      found ?? {
        id: entry.id,
        uri: entry.uri,
        name: entry.name,
        description: "",
        cover_url: entry.cover_url,
        track_count: entry.track_count,
        owner: entry.subtitle || "Spotify",
      }
    );
  };

  return (
    <div className="home-view">
      {/* Top Greeting & Live Engine Badge */}
      <div className="home-hero">
        <div>
          <h1 className="home-greeting">
            {spotifyUser ? `${greeting}, ${spotifyUser}` : greeting}
          </h1>
          <p className="home-sub">
            {spotifyConnected
              ? "Tu biblioteca completa, playlists de YouTube Music, radio inteligente y fondos de Wallpaper Engine."
              : "Explora tu música local, YouTube Music o conecta tu cuenta de Spotify en Ajustes."}
          </p>
        </div>

        <button
          type="button"
          className={`engine-pill ${audioReady ? "ready" : "warn"}`}
          onClick={onOpenSettings}
          title="Configurar motor de audio"
        >
          {soloistStatus?.paired ? <Radio size={13} /> : <Cpu size={13} />}
          <span>{engineLabel}</span>
        </button>
      </div>

      {/* Actionable Audio Setup Banner if Web API connected but neither Soloist nor Built-in is ready */}
      {spotifyConnected && !audioReady && (
        <div className="setup-callout">
          <div className="setup-callout-text">
            <strong>Activa la salida de audio local</strong>
            <span>
              {soloistStatus?.running
                ? `Elige "${soloistStatus.device_name}" una vez en Spotify para terminar de vincular Soloist, o activa el reproductor integrado en 1 clic.`
                : "Configura el reproductor integrado (librespot) o Spotify Soloist para escuchar directamente por tus altavoces sin abrir Spotify."}
            </span>
          </div>
          <button type="button" className="glass-btn primary" onClick={onOpenSettings}>
            <Settings size={14} />
            Configurar audio
          </button>
        </div>
      )}

      {/* Quick-Play Compact 2x3 Tiles */}
      {spotifyConnected && (
        <section className="home-section">
          <div className="quick-tiles-grid">
            <div className="quick-tile" onClick={onOpenLiked} role="button" tabIndex={0}>
              <div className="quick-tile-art liked-gradient">
                <Heart size={20} fill="#ffffff" color="#ffffff" />
              </div>
              <div className="quick-tile-name">Canciones que te gustan</div>
              {likedTracks.length > 0 && (
                <button
                  type="button"
                  className="quick-tile-play"
                  title="Reproducir Favoritos"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayTrack(likedTracks[0], undefined, likedTracks.slice(1));
                  }}
                >
                  <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                </button>
              )}
            </div>

            {quickPlaylists.map((pl) => (
              <div
                key={pl.id}
                className="quick-tile"
                onClick={() => onOpenPlaylist(pl)}
                role="button"
                tabIndex={0}
              >
                <div className="quick-tile-art">
                  {pl.cover_url ? (
                    <img src={pl.cover_url} loading="lazy" decoding="async" alt={pl.name} />
                  ) : (
                    <Music2 size={18} color="var(--ink-muted)" />
                  )}
                </div>
                <div className="quick-tile-name">{pl.name}</div>
                <button
                  type="button"
                  className="quick-tile-play"
                  title={`Reproducir ${pl.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayPlaylist(pl);
                  }}
                >
                  <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Personalized recommendations built from the local listening history */}
      <ForYouShelf
        spotifyConnected={spotifyConnected}
        activeTrackId={activeTrackId}
        onPlayTrack={onPlayTrack}
        onAddToQueue={onAddToQueue}
        onStartRadio={onStartRadio}
        onTrackContextMenu={onTrackContextMenu}
      />

      {/* Recently Played Playlists (Spotify + YouTube Music, live-updated) */}
      {recentPlaylists.length > 0 && (
        <section className="home-section">
          <div className="section-head">
            <div className="section-title-wrap">
              <ListMusic size={16} color="var(--accent)" />
              <h2 className="section-heading">Playlists escuchadas recientemente</h2>
            </div>
            <button type="button" className="section-link" onClick={onRefreshRecent}>
              <RefreshCw size={12} />
              Actualizar
            </button>
          </div>

          <div className="album-shelf">
            {recentPlaylists.slice(0, 8).map((rp) => (
              <div
                key={`${rp.source}-${rp.id}`}
                className="album-card recent-pl-card"
                role="button"
                tabIndex={0}
                onClick={() => handleOpenRecentPlaylist(rp)}
              >
                <div className="album-card-art">
                  {rp.cover_url ? (
                    <img src={rp.cover_url} loading="lazy" decoding="async" alt={rp.name} />
                  ) : (
                    <ListMusic size={28} color="var(--ink-muted)" />
                  )}
                  <span className={`source-chip ${rp.source === "youtube" ? "ytm" : "sp"}`}>
                    {rp.source === "youtube" ? <Youtube size={10} /> : null}
                    {rp.source === "youtube" ? "YTM" : "Spotify"}
                  </span>
                  <button
                    type="button"
                    className="album-card-play"
                    title={`Reproducir ${rp.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePlayRecentPlaylist(rp);
                    }}
                  >
                    <Play size={16} fill="currentColor" style={{ marginLeft: 1 }} />
                  </button>
                </div>
                <div className="track-name">{rp.name}</div>
                <div className="track-sub">
                  {rp.track_count > 0 ? `${rp.track_count} canciones` : rp.subtitle || "Playlist"}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Featured / Top Tracks Shelf */}
      {featuredTracks.length > 0 ? (
        <section className="home-section">
          <div className="section-head">
            <div className="section-title-wrap">
              <Flame size={16} color="#E05A36" />
              <h2 className="section-heading">
                {topTracks.length > 0
                  ? "Tus más escuchadas"
                  : spotifyConnected
                    ? "Para escuchar ahora"
                    : "Tu música local"}
              </h2>
            </div>
            <button type="button" className="section-link" onClick={onOpenSearch}>
              <Search size={13} />
              Buscar más
            </button>
          </div>

          <div className="track-list">
            {featuredTracks.map((tr, idx) => {
              const isCurrent = activeTrackId === tr.id;
              return (
                <div
                  key={`${tr.id}-${idx}`}
                  className={`track-row ${isCurrent ? "playing" : ""}`}
                  onDoubleClick={() =>
                    onPlayTrack(tr, undefined, featuredTracks.slice(idx + 1))
                  }
                  onContextMenu={(e) => {
                    if (onTrackContextMenu) {
                      e.preventDefault();
                      onTrackContextMenu(tr, e);
                    }
                  }}
                >
                  <div className="track-idx">{idx + 1}</div>
                  <div className="track-art">
                    {tr.cover_url ? (
                      <img src={tr.cover_url} loading="lazy" decoding="async" alt={tr.title} />
                    ) : (
                      <Music2 size={16} color="var(--ink-muted)" />
                    )}
                  </div>
                  <div className="track-main">
                    <div className="track-name">{tr.title}</div>
                    <div className="track-sub">
                      {tr.artist_id && (tr.source === "spotify_api" || tr.source === "youtube") ? (
                        <button
                          type="button"
                          className="inline-entity-link"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenArtist(
                              tr.artist_id!,
                              tr.source === "youtube" ? "youtube" : "spotify_api"
                            );
                          }}
                        >
                          {tr.artist}
                        </button>
                      ) : (
                        tr.artist
                      )}
                      {tr.album && (
                        <>
                          {" · "}
                          {tr.album_id && (tr.source === "spotify_api" || tr.source === "youtube") ? (
                            <button
                              type="button"
                              className="inline-entity-link"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenAlbum(
                                  tr.album_id!,
                                  tr.source === "youtube" ? "youtube" : "spotify_api"
                                );
                              }}
                            >
                              {tr.album}
                            </button>
                          ) : (
                            tr.album
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  <div className="track-dur">
                    {tr.duration_ms > 0 ? formatMs(tr.duration_ms) : "Local"}
                  </div>
                  <div className="track-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      title="Reproducir"
                      onClick={() =>
                        onPlayTrack(tr, undefined, featuredTracks.slice(idx + 1))
                      }
                    >
                      <Play size={14} fill="currentColor" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Añadir a la cola"
                      onClick={() => onAddToQueue(tr)}
                    >
                      <ListPlus size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="empty-state-card">
          <Music2 size={32} color="var(--ink-muted)" />
          <h3>Tu biblioteca está lista</h3>
          <p>
            {spotifyConnected
              ? "Usa el buscador (Ctrl K) o abre una playlist de la barra lateral para empezar a reproducir."
              : "Conecta tu cuenta de Spotify o añade una carpeta de música local en Biblioteca."}
          </p>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="glass-btn primary" onClick={onOpenSearch}>
              <Search size={14} />
              Ir a Buscar
            </button>
            {!spotifyConnected && (
              <button type="button" className="glass-btn" onClick={onOpenSettings}>
                <Settings size={14} />
                Conectar Spotify
              </button>
            )}
          </div>
        </div>
      )}

      {/* Recently Played Tracks Shelf (always visible when recentTracks exist) */}
      {recentTracks.length > 0 && (
        <section className="home-section">
          <div className="section-head">
            <div className="section-title-wrap">
              <Clock size={16} color="var(--ink-secondary)" />
              <h2 className="section-heading">Escuchado recientemente</h2>
            </div>
            <button type="button" className="section-link" onClick={onRefreshRecent}>
              <RefreshCw size={12} />
              Sincronizar
            </button>
          </div>

          <div className="album-shelf">
            {recentTracks.slice(0, 8).map((tr, idx) => (
              <button
                key={`rec-${tr.id}-${idx}`}
                type="button"
                className="album-card"
                onClick={() =>
                  onPlayTrack(
                    tr,
                    undefined,
                    tr.source === "youtube" ? undefined : recentTracks.slice(idx + 1)
                  )
                }
              >
                <div className="album-card-art">
                  {tr.cover_url ? (
                    <img src={tr.cover_url} loading="lazy" decoding="async" alt={tr.title} />
                  ) : (
                    <Music2 size={28} color="var(--ink-muted)" />
                  )}
                  <span className="album-card-play">
                    <Play size={16} fill="currentColor" style={{ marginLeft: 1 }} />
                  </span>
                </div>
                <div className="track-name">{tr.title}</div>
                <div className="track-sub">{tr.artist}</div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export const HomeView = React.memo(HomeViewInner);
