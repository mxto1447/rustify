import React, { useEffect, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  Clock,
  Download,
  FolderPlus,
  Heart,
  ListMusic,
  ListPlus,
  Music2,
  Play,
  RefreshCw,
} from "lucide-react";
import { api, formatMs, isTauriRuntime } from "../api";
import type { PlaylistSummary, TrackInfo } from "../types";

export type LibrarySection = "playlists" | "liked" | "recent" | "local";

interface Props {
  spotifyConnected: boolean;
  playlists: PlaylistSummary[];
  externalPlaylist: PlaylistSummary | null;
  externalSection: LibrarySection | null;
  localTracks: TrackInfo[];
  activeTrackId: string | null;
  onClearExternalPlaylist: () => void;
  onSelectPlaylist: (pl: PlaylistSummary) => void;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onAddLocalFolder: (folder: string) => void;
  onRescanLocal: () => void;
  onRefreshPlaylists?: (playlists: PlaylistSummary[]) => void;
  onOpenSettings: () => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
  onShowToast?: (msg: string) => void;
}

const LibraryViewInner: React.FC<Props> = ({
  spotifyConnected,
  playlists: propPlaylists,
  externalPlaylist,
  externalSection,
  localTracks,
  activeTrackId,
  onClearExternalPlaylist,
  onSelectPlaylist,
  onPlayTrack,
  onAddToQueue,
  onAddLocalFolder,
  onRescanLocal,
  onRefreshPlaylists,
  onOpenSettings,
  onOpenArtist,
  onOpenAlbum,
  onTrackContextMenu,
  onShowToast,
}) => {
  const [section, setSection] = useState<LibrarySection>(
    externalSection ?? (spotifyConnected ? "playlists" : "local")
  );
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>(propPlaylists);
  const [tracks, setTracks] = useState<TrackInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const playlistId = externalPlaylist?.id;

  useEffect(() => {
    setPlaylists(propPlaylists);
  }, [propPlaylists]);

  useEffect(() => {
    if (externalSection) {
      setSection(externalSection);
    }
  }, [externalSection]);

  useEffect(() => {
    let cancelled = false;
    setLoadError("");
    setTracks([]);
    setLoading(false);
    if (!spotifyConnected) {
      if (section !== "local") setSection("local");
      return;
    }

    const load = async () => {
      setLoading(true);
      try {
        if (playlistId) {
          const res = await api.spotifyGetPlaylistTracks(playlistId);
          if (!cancelled) setTracks(res);
        } else if (section === "playlists") {
          const res = await api.spotifyGetPlaylists();
          if (!cancelled) {
            setPlaylists(res);
            onRefreshPlaylists?.(res);
          }
        } else {
          const res = await (section === "liked" ? api.spotifyGetLikedTracks() : api.spotifyGetRecentlyPlayed());
          if (!cancelled) setTracks(res);
        }
      } catch (e) {
        if (!cancelled) setLoadError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    if (
      playlistId ||
      (section !== "local" && (section !== "playlists" || !propPlaylists.length || attempt > 0))
    ) {
      void load();
    }
    return () => { cancelled = true; };
  }, [section, spotifyConnected, playlistId, propPlaylists.length, attempt, onRefreshPlaylists]);

  const handlePickFolder = async () => {
    const folder = await open({
      directory: true,
      multiple: false,
      title: "Seleccionar carpeta de música local",
    });
    if (typeof folder === "string" && folder) {
      onAddLocalFolder(folder);
    }
  };

  const renderTrackList = (list: TrackInfo[], contextUri?: string) => (
    <div className="track-list">
      {list.map((tr, idx) => {
        const isCurrent = activeTrackId === tr.id;
        return (
          <div
            key={`${tr.id}-${idx}`}
            className={`track-row ${isCurrent ? "playing" : ""}`}
            onDoubleClick={() => onPlayTrack(tr, contextUri, list.slice(idx + 1))}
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
                <img src={tr.cover_url} loading="lazy" decoding="async" alt="" />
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
                onClick={() => onPlayTrack(tr, contextUri, list.slice(idx + 1))}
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
  );

  return (
    <div>
      {externalPlaylist ? (
        <div className="playlist-hero">
          <div className="playlist-hero-art">
            {externalPlaylist.cover_url ? (
              <img src={externalPlaylist.cover_url} alt={externalPlaylist.name} />
            ) : (
              <Music2 size={42} color="var(--ink-muted)" />
            )}
          </div>
          <div className="playlist-hero-meta">
            <div className="view-eyebrow">Playlist</div>
            <h2 className="view-title">{externalPlaylist.name}</h2>
            <p className="view-subtitle">
              {externalPlaylist.owner} · {tracks.length || externalPlaylist.track_count} canciones
            </p>
            <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
              {tracks.length > 0 && (
                <>
                  <button
                    type="button"
                    className="glass-btn primary"
                    onClick={() =>
                      onPlayTrack(tracks[0], externalPlaylist.uri, tracks.slice(1))
                    }
                  >
                    <Play size={14} fill="currentColor" />
                    Reproducir todo
                  </button>
                  <button
                    type="button"
                    className="glass-btn"
                    onClick={async () => {
                      if (!isTauriRuntime()) return;
                      const out = await save({
                        defaultPath: `${externalPlaylist.name}.m3u8`,
                        filters: [{ name: "Playlist M3U", extensions: ["m3u8", "m3u"] }],
                      });
                      if (typeof out === "string" && out) {
                        try {
                          const n = await api.exportPlaylistM3u(out, externalPlaylist.name, tracks);
                          onShowToast?.(`Exportadas ${n} pistas a .M3U`);
                        } catch (e) {
                          onShowToast?.(String(e));
                        }
                      }
                    }}
                  >
                    <Download size={14} />
                    Exportar .M3U
                  </button>
                </>
              )}
              <button
                type="button"
                className="glass-btn"
                onClick={onClearExternalPlaylist}
              >
                <ArrowLeft size={14} />
                Todas las playlists
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="view-header">
          <div>
            <div className="view-eyebrow">Colección</div>
            <h2 className="view-title">Tu Biblioteca</h2>
            <p className="view-subtitle">
              Playlists, favoritos, recientes y archivos locales con ecualizador de 10 bandas.
            </p>
          </div>

          {section === "local" ? (
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="glass-btn" onClick={() => void handlePickFolder()}>
                <FolderPlus size={14} />
                Añadir carpeta
              </button>
              <button type="button" className="glass-btn" onClick={onRescanLocal}>
                <RefreshCw size={14} />
                Escanear
              </button>
            </div>
          ) : (
            spotifyConnected && (
              <button
                type="button"
                className="glass-btn"
                onClick={() => setAttempt((n) => n + 1)}
                title="Actualizar desde Spotify"
              >
                <RefreshCw size={14} />
                Actualizar
              </button>
            )
          )}
        </div>
      )}

      {!externalPlaylist && (
        <div className="pill-tabs">
          {spotifyConnected && (
            <>
              <button
                type="button"
                className={`pill-tab ${section === "playlists" ? "active" : ""}`}
                onClick={() => setSection("playlists")}
              >
                <ListMusic size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
                Playlists
              </button>
              <button
                type="button"
                className={`pill-tab ${section === "liked" ? "active" : ""}`}
                onClick={() => setSection("liked")}
              >
                <Heart size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
                Favoritos
              </button>
              <button
                type="button"
                className={`pill-tab ${section === "recent" ? "active" : ""}`}
                onClick={() => setSection("recent")}
              >
                <Clock size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
                Recientes
              </button>
            </>
          )}
          <button
            type="button"
            className={`pill-tab ${section === "local" ? "active" : ""}`}
            onClick={() => setSection("local")}
          >
            <Music2 size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
            Música Local ({localTracks.length})
          </button>
        </div>
      )}

      {!spotifyConnected && (
        <div
          className="glass-panel"
          style={{
            marginBottom: 18,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              Conecta tu cuenta de Spotify
            </div>
            <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginTop: 3 }}>
              Sincroniza tus playlists, canciones favoritas e historial reciente en Ajustes.
            </div>
          </div>
          <button type="button" className="glass-btn primary" onClick={onOpenSettings}>
            Configurar
          </button>
        </div>
      )}

      {loading && (
        <div style={{ color: "var(--ink-secondary)", fontSize: 13.5, padding: 12 }}>
          Cargando colección...
        </div>
      )}

      {loadError && <p role="alert">{loadError} <button className="glass-btn" onClick={() => setAttempt(n => n + 1)}>Reintentar</button></p>}
      {!loading && !loadError && externalPlaylist && (tracks.length
        ? renderTrackList(tracks, externalPlaylist.uri)
        : <p>Esta playlist no contiene canciones disponibles.</p>)}

      {!loading && !externalPlaylist && section === "playlists" && (
        <div className="playlist-grid">
          {playlists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              className="playlist-card"
              onClick={() => onSelectPlaylist(pl)}
            >
              <div className="playlist-cover">
                {pl.cover_url ? (
                  <img src={pl.cover_url} loading="lazy" decoding="async" alt={pl.name} />
                ) : (
                  <Music2 size={28} color="var(--ink-muted)" />
                )}
              </div>
              <div className="track-name">{pl.name}</div>
              <div className="track-sub">{pl.track_count} canciones</div>
            </button>
          ))}
        </div>
      )}

      {!loading &&
        !externalPlaylist &&
        (section === "liked" || section === "recent") &&
        renderTrackList(tracks)}

      {!loading &&
        !externalPlaylist &&
        section === "local" &&
        (localTracks.length > 0 ? (
          renderTrackList(localTracks)
        ) : (
          <div className="glass-panel" style={{ textAlign: "center", padding: 36 }}>
            <Music2 size={30} color="var(--ink-muted)" style={{ marginBottom: 10 }} />
            <div style={{ fontSize: 14, color: "var(--ink-secondary)", marginBottom: 14 }}>
              Añade una carpeta con archivos .mp3, .flac, .wav, .ogg o .m4a.
            </div>
            <button
              type="button"
              className="glass-btn primary"
              onClick={() => void handlePickFolder()}
            >
              <FolderPlus size={14} />
              Elegir carpeta de música
            </button>
          </div>
        ))}
    </div>
  );
};

export const LibraryView = React.memo(LibraryViewInner);
