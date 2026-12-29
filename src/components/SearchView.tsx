import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link2, ListPlus, Music2, Play, Radio, Search, Settings } from "lucide-react";
import { api, formatMs } from "../api";
import type { PlaylistSummary, TrackInfo } from "../types";

interface Props {
  spotifyConnected: boolean;
  localTracks: TrackInfo[];
  externalQuery?: string;
  hideExplicit?: boolean;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onStartRadio?: (track: TrackInfo) => void;
  onTrackContextMenu?: (track: TrackInfo, e: React.MouseEvent) => void;
  onOpenSettings: () => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onResolveLink?: (raw: string) => Promise<boolean>;
}

const SearchViewInner: React.FC<Props> = ({
  spotifyConnected,
  localTracks,
  externalQuery,
  hideExplicit = false,
  onPlayTrack,
  onAddToQueue,
  onStartRadio,
  onTrackContextMenu,
  onOpenSettings,
  onOpenArtist,
  onOpenAlbum,
  onResolveLink,
}) => {
  const [query, setQuery] = useState(externalQuery || "");
  const [sourceFilter, setSourceFilter] = useState<"all" | "youtube" | "spotify_api" | "local">("all");
  const [loading, setLoading] = useState(false);
  const [spTracks, setSpTracks] = useState<TrackInfo[]>([]);
  const [ytmTracks, setYtmTracks] = useState<TrackInfo[]>([]);
  const [localHits, setLocalHits] = useState<TrackInfo[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [resolvingLink, setResolvingLink] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const reqSeqRef = useRef(0);

  const looksLikeUrl = useMemo(
    () =>
      /https?:\/\/|youtu\.be\/|youtube\.com\/|open\.spotify\.com\/|music\.apple\.com\/|tiktok\.com\/music\//i.test(
        query.trim()
      ),
    [query]
  );

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || looksLikeUrl) {
      setSuggestions([]);
      return;
    }
    const t = window.setTimeout(() => {
      void api
        .ytmSearchSuggestions(q)
        .then(setSuggestions)
        .catch(() => setSuggestions([]));
    }, 180);
    return () => window.clearTimeout(t);
  }, [query, looksLikeUrl]);

  useEffect(() => {
    if (externalQuery) setQuery(externalQuery);
  }, [externalQuery]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSpTracks([]);
      setYtmTracks([]);
      setLocalHits([]);
      setPlaylists([]);
      setError(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      const seq = ++reqSeqRef.current;
      const lower = q.toLowerCase();
      setLocalHits(
        localTracks.filter(
          (t) =>
            t.title.toLowerCase().includes(lower) ||
            t.artist.toLowerCase().includes(lower) ||
            t.album.toLowerCase().includes(lower)
        )
      );

      setLoading(true);
      setError(null);
      try {
        const [spRes, ytmRes] = await Promise.allSettled([
          spotifyConnected ? api.spotifySearch(q) : Promise.resolve({ tracks: [], playlists: [] }),
          api.ytmSearch(q),
        ]);
        if (seq !== reqSeqRef.current) return;
        if (spRes.status === "fulfilled") {
          setSpTracks(spRes.value.tracks);
          setPlaylists(spRes.value.playlists);
        } else {
          setSpTracks([]);
          setPlaylists([]);
        }
        if (ytmRes.status === "fulfilled") {
          setYtmTracks(ytmRes.value.tracks);
        } else {
          setYtmTracks([]);
        }
      } catch (e) {
        if (seq === reqSeqRef.current) setError(String(e));
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
    }, 320);

    return () => window.clearTimeout(timer);
  }, [query, spotifyConnected, localTracks]);

  const combinedTracks = useMemo(() => {
    const raw =
      sourceFilter === "youtube"
        ? ytmTracks
        : sourceFilter === "spotify_api"
          ? spTracks
          : sourceFilter === "local"
            ? localHits
            : [...spTracks, ...ytmTracks, ...localHits];
    return hideExplicit ? raw.filter((t) => !t.explicit) : raw;
  }, [sourceFilter, spTracks, ytmTracks, localHits, hideExplicit]);

  const totalCount = spTracks.length + ytmTracks.length + localHits.length;

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Búsqueda Unificada v2</div>
          <h2 className="view-title">Buscar en todas tus fuentes</h2>
          <p className="view-subtitle">
            Resultados simultáneos de {spotifyConnected ? "Spotify, " : ""}YouTube Music y tu biblioteca local.
          </p>
        </div>
        {!spotifyConnected && (
          <button type="button" className="glass-btn primary" onClick={onOpenSettings}>
            <Settings size={14} />
            Conectar Spotify
          </button>
        )}
      </div>

      <div style={{ position: "relative" }}>
        <div className="search-bar">
          <Search size={18} color="var(--ink-secondary)" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setShowSuggestions(true)}
            onBlur={() => window.setTimeout(() => setShowSuggestions(false), 160)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && looksLikeUrl && onResolveLink) {
                e.preventDefault();
                setResolvingLink(true);
                void onResolveLink(query.trim()).finally(() => setResolvingLink(false));
              }
            }}
            placeholder="Busca o pega un enlace de YouTube, Spotify, Apple Music o TikTok..."
          />
          {looksLikeUrl && onResolveLink && (
            <button
              type="button"
              className="glass-btn primary"
              style={{ padding: "5px 12px", fontSize: 12 }}
              disabled={resolvingLink}
              onClick={() => {
                setResolvingLink(true);
                void onResolveLink(query.trim()).finally(() => setResolvingLink(false));
              }}
            >
              <Link2 size={13} />
              {resolvingLink ? "Abriendo…" : "Abrir enlace"}
            </button>
          )}
        </div>

        {showSuggestions && suggestions.length > 0 && !looksLikeUrl && (
          <div className="aeri-suggestions-dropdown">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="aeri-suggestion-item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setQuery(s);
                  setShowSuggestions(false);
                }}
              >
                <Search size={13} color="var(--ink-muted)" />
                <span>{s}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {query.trim() && (
        <div className="pill-tabs" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className={`pill-tab ${sourceFilter === "all" ? "active" : ""}`}
            onClick={() => setSourceFilter("all")}
          >
            Todo ({totalCount})
          </button>
          <button
            type="button"
            className={`pill-tab ${sourceFilter === "youtube" ? "active" : ""}`}
            onClick={() => setSourceFilter("youtube")}
          >
            YouTube Music ({ytmTracks.length})
          </button>
          {spotifyConnected && (
            <button
              type="button"
              className={`pill-tab ${sourceFilter === "spotify_api" ? "active" : ""}`}
              onClick={() => setSourceFilter("spotify_api")}
            >
              Spotify ({spTracks.length})
            </button>
          )}
          <button
            type="button"
            className={`pill-tab ${sourceFilter === "local" ? "active" : ""}`}
            onClick={() => setSourceFilter("local")}
          >
            Local ({localHits.length})
          </button>
        </div>
      )}

      {error && (
        <div className="glass-panel" style={{ color: "#fca5a5", marginBottom: 16 }}>
          {error}
        </div>
      )}

      {loading && (
        <div style={{ color: "var(--ink-secondary)", fontSize: 13.5, padding: "8px 4px" }}>
          Buscando en tus fuentes...
        </div>
      )}

      {combinedTracks.length > 0 && (
        <div style={{ marginBottom: 28 }}>
          <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Canciones</h3>
          <div className="track-list">
            {combinedTracks.map((tr, idx) => (
              <div
                key={`${tr.source}-${tr.id}-${idx}`}
                className="track-row"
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
                    <Music2 size={18} color="var(--ink-muted)" />
                  )}
                </div>
                <div className="track-main">
                  <div className="track-name" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {tr.title}
                    </span>
                    <span
                      className="kbd-hint"
                      style={{
                        fontSize: 9.5,
                        color:
                          tr.source === "youtube"
                            ? "#ff8078"
                            : tr.source === "spotify_api"
                              ? "#4ade80"
                              : "#60a5fa",
                      }}
                    >
                      {tr.source === "youtube" ? "YTM" : tr.source === "spotify_api" ? "Spotify" : "Local"}
                    </span>
                  </div>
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
                    onClick={() => onPlayTrack(tr, undefined, combinedTracks.slice(idx + 1))}
                  >
                    <Play size={15} fill="currentColor" />
                  </button>
                  {(tr.source === "spotify_api" || tr.source === "youtube") && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Añadir a la cola"
                      onClick={() => onAddToQueue(tr)}
                    >
                      <ListPlus size={16} />
                    </button>
                  )}
                  {tr.source === "youtube" && onStartRadio && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Iniciar Radio"
                      onClick={() => onStartRadio(tr)}
                    >
                      <Radio size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {playlists.length > 0 && (sourceFilter === "all" || sourceFilter === "spotify_api") && (
        <div>
          <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Playlists de Spotify</h3>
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
