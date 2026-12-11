import React from "react";
import {
  Clock,
  Cpu,
  Flame,
  Heart,
  ListPlus,
  Music2,
  Play,
  Radio,
  Search,
  Settings,
} from "lucide-react";
import { formatMs } from "../api";
import type { PlaylistSummary, SoloistStatus, TrackInfo } from "../types";

interface Props {
  spotifyConnected: boolean;
  spotifyUser: string | null;
  playlists: PlaylistSummary[];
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
  onOpenLiked: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
}

const HomeViewInner: React.FC<Props> = ({
  spotifyConnected,
  spotifyUser,
  playlists,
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
  onOpenLiked,
  onOpenSearch,
  onOpenSettings,
  onOpenArtist,
  onOpenAlbum,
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
              ? "Tu biblioteca completa, reproducción local en Rust y tus fondos de Wallpaper Engine."
              : "Explora tu música local o conecta tu cuenta de Spotify en Ajustes."}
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

      {/* Quick-Play Compact 2x3 Tiles (Spotifast / Spotify signature shelf) */}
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

            {playlists.slice(0, 5).map((pl) => (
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
                    onPlayTrack(
                      {
                        id: pl.id,
                        uri: pl.uri,
                        title: pl.name,
                        artist: pl.owner,
                        album: "",
                        duration_ms: 0,
                        cover_url: pl.cover_url,
                        source: "spotify_api",
                        local_path: null,
                        explicit: false,
                      },
                      pl.uri
                    );
                  }}
                >
                  <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                </button>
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
                    {tr.source === "spotify_api" && (
                      <button
                        type="button"
                        className="icon-btn"
                        title="Añadir a la cola"
                        onClick={() => onAddToQueue(tr)}
                      >
                        <ListPlus size={15} />
                      </button>
                    )}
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

      {/* Recently Played Horizontal Cards */}
      {recentTracks.length > 0 && topTracks.length > 0 && (
        <section className="home-section">
          <div className="section-head">
            <div className="section-title-wrap">
              <Clock size={16} color="var(--ink-secondary)" />
              <h2 className="section-heading">Escuchado recientemente</h2>
            </div>
          </div>

          <div className="album-shelf">
            {recentTracks.slice(0, 6).map((tr, idx) => (
              <button
                key={`rec-${tr.id}-${idx}`}
                type="button"
                className="album-card"
                onClick={() =>
                  onPlayTrack(tr, undefined, recentTracks.slice(idx + 1))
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
