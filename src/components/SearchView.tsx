import React, { useEffect, useRef, useState } from "react";
import { ListPlus, Music2, Play, Search, Settings } from "lucide-react";
import { api, formatMs } from "../api";
import type { PlaylistSummary, TrackInfo } from "../types";

interface Props {
  spotifyConnected: boolean;
  localTracks: TrackInfo[];
  externalQuery?: string;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onOpenSettings: () => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
}

const SearchViewInner: React.FC<Props> = ({
  spotifyConnected,
  localTracks,
  externalQuery,
  onPlayTrack,
  onAddToQueue,
  onOpenSettings,
  onOpenArtist,
  onOpenAlbum,
}) => {
  const [query, setQuery] = useState(externalQuery || "");
  const [loading, setLoading] = useState(false);
  const [tracks, setTracks] = useState<TrackInfo[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (externalQuery) setQuery(externalQuery);
  }, [externalQuery]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setTracks([]);
      setPlaylists([]);
      setError(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      if (!spotifyConnected) {
        const lower = q.toLowerCase();
        setTracks(
          localTracks.filter(
            (t) =>
              t.title.toLowerCase().includes(lower) ||
              t.artist.toLowerCase().includes(lower) ||
              t.album.toLowerCase().includes(lower)
          )
        );
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const res = await api.spotifySearch(q);
        setTracks(res.tracks);
        setPlaylists(res.playlists);
      } catch (e) {
        setError(String(e));
      } finally {
        setLoading(false);
      }
    }, 320);

    return () => window.clearTimeout(timer);
  }, [query, spotifyConnected, localTracks]);

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Catálogo</div>
          <h2 className="view-title">Buscar</h2>
          <p className="view-subtitle">
            {spotifyConnected
              ? "Busca en todo el catálogo de Spotify y añade canciones a la cola."
              : "Buscando en tu música local. Conecta Spotify API en Ajustes para buscar en todo Spotify."}
          </p>
        </div>
        {!spotifyConnected && (
          <button type="button" className="glass-btn primary" onClick={onOpenSettings}>
            <Settings size={14} />
            Conectar Spotify API
          </button>
        )}
      </div>

      <div className="search-bar">
        <Search size={18} color="var(--ink-secondary)" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="¿Qué quieres escuchar hoy?"
        />
      </div>

      {error && (
        <div className="glass-panel" style={{ color: "#fca5a5", marginBottom: 16 }}>
          {error}
        </div>
      )}

      {loading && (
        <div style={{ color: "var(--ink-secondary)", fontSize: 13.5, padding: "8px 4px" }}>
          Buscando...
        </div>
      )}

      {tracks.length > 0 && (
        <div style={{ marginBottom: 28 }}>
          <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Canciones</h3>
          <div className="track-list">
            {tracks.map((tr, idx) => (
              <div key={tr.id} className="track-row">
                <div className="track-idx">{idx + 1}</div>
                <div className="track-art">
                  {tr.cover_url ? (
                    <img src={tr.cover_url} loading="lazy" decoding="async" alt={tr.title} />
                  ) : (
                    <Music2 size={18} color="var(--ink-muted)" />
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
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Reproducir ahora"
                    onClick={() => onPlayTrack(tr, undefined, tracks.slice(idx + 1))}
                  >
                    <Play size={15} fill="currentColor" />
                  </button>
                  {tr.source === "spotify_api" && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Añadir a la cola"
                      onClick={() => onAddToQueue(tr)}
                    >
                      <ListPlus size={16} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {playlists.length > 0 && (
        <div>
          <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Playlists</h3>
          <div className="playlist-grid">
            {playlists.map((pl) => (
              <button
                key={pl.id}
                type="button"
                className="playlist-card"
                onClick={() =>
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
                  )
                }
              >
                <div className="playlist-cover">
                  {pl.cover_url ? (
                    <img src={pl.cover_url} loading="lazy" decoding="async" alt={pl.name} />
                  ) : (
                    <Music2 size={28} color="var(--ink-muted)" />
                  )}
                </div>
                <div className="track-name">{pl.name}</div>
                <div className="track-sub">
                  {pl.owner} · {pl.track_count} temas
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const SearchView = React.memo(SearchViewInner);
