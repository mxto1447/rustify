import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Disc3,
  Globe,
  Loader2,
  Music2,
  Play,
  Radio,
  Search,
  Server,
} from "lucide-react";
import { api, formatMs } from "../api";
import type {
  AlbumSummary,
  AppSettings,
  PlaylistSummary,
  RadioStation,
  TrackInfo,
} from "../types";

interface Props {
  settings: AppSettings;
  activeTrackId: string | null;
  onPlayTrack: (track: TrackInfo, contextUri?: string, upcoming?: TrackInfo[]) => void;
  onPlayRadioStation: (station: RadioStation) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onShowToast: (msg: string) => void;
}

const RADIO_TAGS = ["lofi", "synthwave", "jazz", "rock", "electronic", "chill", "pop", "latin", "classical"];

export const ProvidersView: React.FC<Props> = ({
  settings,
  activeTrackId,
  onPlayTrack,
  onPlayRadioStation,
  onUpdateSettings,
  onShowToast,
}) => {
  const [providerTab, setProviderTab] = useState<"deezer" | "radio" | "subsonic" | "jellyfin">("deezer");

  // Deezer state
  const [dzQuery, setDzQuery] = useState("");
  const [dzTracks, setDzTracks] = useState<TrackInfo[]>([]);
  const [dzLoading, setDzLoading] = useState(false);

  // Radio state
  const [radioQuery, setRadioQuery] = useState("");
  const [radioTag, setRadioTag] = useState<string | null>(null);
  const [stations, setStations] = useState<RadioStation[]>([]);
  const [radioLoading, setRadioLoading] = useState(false);

  // Subsonic state
  const [subUrl, setSubUrl] = useState(settings.subsonic_url || "");
  const [subUser, setSubUser] = useState(settings.subsonic_user || "");
  const [subPass, setSubPass] = useState(settings.subsonic_password || "");
  const [subConnectedInfo, setSubConnectedInfo] = useState<string | null>(
    settings.subsonic_url && settings.subsonic_user ? "Configurado" : null
  );
  const [subQuery, setSubQuery] = useState("");
  const [subAlbums, setSubAlbums] = useState<AlbumSummary[]>([]);
  const [subPlaylists, setSubPlaylists] = useState<PlaylistSummary[]>([]);
  const [subTracks, setSubTracks] = useState<TrackInfo[]>([]);
  const [subHeading, setSubHeading] = useState<string | null>(null);
  const [subLoading, setSubLoading] = useState(false);

  // Jellyfin state
  const [jfUrl, setJfUrl] = useState(settings.jellyfin_url || "");
  const [jfUser, setJfUser] = useState("");
  const [jfPass, setJfPass] = useState("");
  const [jfConnectedInfo, setJfConnectedInfo] = useState<string | null>(
    settings.jellyfin_url && settings.jellyfin_api_key ? "Configurado" : null
  );
  const [jfQuery, setJfQuery] = useState("");
  const [jfAlbums, setJfAlbums] = useState<AlbumSummary[]>([]);
  const [jfTracks, setJfTracks] = useState<TrackInfo[]>([]);
  const [jfHeading, setJfHeading] = useState<string | null>(null);
  const [jfLoading, setJfLoading] = useState(false);

  useEffect(() => {
    if (providerTab === "deezer" && dzTracks.length === 0) {
      setDzLoading(true);
      void api
        .deezerCharts()
        .then(setDzTracks)
        .catch(() => {})
        .finally(() => setDzLoading(false));
    }
    if (providerTab === "radio" && stations.length === 0) {
      setRadioLoading(true);
      void api
        .radioSearch("", null)
        .then(setStations)
        .catch(() => {})
        .finally(() => setRadioLoading(false));
    }
    if (providerTab === "subsonic" && settings.subsonic_url && settings.subsonic_user && subAlbums.length === 0) {
      void loadSubsonicHome();
    }
    if (providerTab === "jellyfin" && settings.jellyfin_url && settings.jellyfin_api_key && jfAlbums.length === 0) {
      void loadJellyfinHome();
    }
  }, [providerTab]);

  const searchDeezer = async (e: React.FormEvent) => {
    e.preventDefault();
    setDzLoading(true);
    try {
      setDzTracks(await api.deezerSearch(dzQuery));
    } catch (err) {
      showToastSafe(err);
    } finally {
      setDzLoading(false);
    }
  };

  const searchRadio = async (q: string, tag: string | null) => {
    setRadioLoading(true);
    try {
      setStations(await api.radioSearch(q, tag));
    } catch (err) {
      showToastSafe(err);
    } finally {
      setRadioLoading(false);
    }
  };

  const showToastSafe = (err: unknown) => onShowToast(String(err));

  const loadSubsonicHome = async () => {
    setSubLoading(true);
    try {
      const [albs, pls] = await Promise.all([
        api.subsonicGetAlbums("newest"),
        api.subsonicGetPlaylists().catch(() => []),
      ]);
      setSubAlbums(albs);
      setSubPlaylists(pls);
    } catch (err) {
      showToastSafe(err);
    } finally {
      setSubLoading(false);
    }
  };

  const connectSubsonic = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubLoading(true);
    try {
      const info = await api.subsonicPing(subUrl, subUser, subPass);
      setSubConnectedInfo(info);
      onUpdateSettings({
        subsonic_url: subUrl.trim(),
        subsonic_user: subUser.trim(),
        subsonic_password: subPass,
      });
      onShowToast(`Conectado a ${info}`);
      await loadSubsonicHome();
    } catch (err) {
      showToastSafe(err);
    } finally {
      setSubLoading(false);
    }
  };

  const loadJellyfinHome = async () => {
    setJfLoading(true);
    try {
      setJfAlbums(await api.jellyfinGetAlbums());
    } catch (err) {
      showToastSafe(err);
    } finally {
      setJfLoading(false);
    }
  };

  const connectJellyfin = async (e: React.FormEvent) => {
    e.preventDefault();
    setJfLoading(true);
    try {
      const [uid, name] = await api.jellyfinLogin(jfUrl, jfUser, jfPass);
      setJfConnectedInfo(`Jellyfin · ${name}`);
      onUpdateSettings({
        jellyfin_url: jfUrl.trim(),
        jellyfin_user_id: uid,
      });
      onShowToast(`Conectado a Jellyfin como ${name}`);
      await loadJellyfinHome();
    } catch (err) {
      showToastSafe(err);
    } finally {
      setJfLoading(false);
    }
  };

  return (
    <div>
      <div className="view-header">
        <div>
          <div className="view-eyebrow">Sonora Multi-Proveedor</div>
          <h2 className="view-title">Servidores, Deezer y Radio en vivo</h2>
          <p className="view-subtitle">
            Conecta tu servidor Subsonic / Navidrome o Jellyfin, explora Deezer al instante o escucha +30,000 emisoras de radio en vivo con EQ y visualizador.
          </p>
        </div>
      </div>

      <div className="settings-tabs" style={{ marginBottom: 18 }}>
        <button
          type="button"
          className={`pill-tab ${providerTab === "deezer" ? "active" : ""}`}
          onClick={() => setProviderTab("deezer")}
        >
          <Disc3 size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Deezer
        </button>
        <button
          type="button"
          className={`pill-tab ${providerTab === "radio" ? "active" : ""}`}
          onClick={() => setProviderTab("radio")}
        >
          <Radio size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Radio en vivo
        </button>
        <button
          type="button"
          className={`pill-tab ${providerTab === "subsonic" ? "active" : ""}`}
          onClick={() => setProviderTab("subsonic")}
        >
          <Server size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Subsonic / Navidrome
        </button>
        <button
          type="button"
          className={`pill-tab ${providerTab === "jellyfin" ? "active" : ""}`}
          onClick={() => setProviderTab("jellyfin")}
        >
          <Globe size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
          Jellyfin
        </button>
      </div>

      {/* DEEZER */}
      {providerTab === "deezer" && (
        <div>
          <form onSubmit={(e) => void searchDeezer(e)} style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            <input
              type="text"
              className="text-input"
              placeholder="Buscar canciones, artistas o álbumes en Deezer…"
              value={dzQuery}
              onChange={(e) => setDzQuery(e.target.value)}
            />
            <button type="submit" className="glass-btn primary" disabled={dzLoading}>
              {dzLoading ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
              Buscar
            </button>
          </form>

          <div className="section-title">
            {dzQuery.trim() ? `Resultados Deezer (${dzTracks.length})` : "Top Charts Globales · Deezer"}
          </div>
          {dzLoading && dzTracks.length === 0 ? (
            <div className="empty-state">Cargando catálogo de Deezer…</div>
          ) : (
            <div className="track-list">
              {dzTracks.map((tr, idx) => (
                <div
                  key={tr.id}
                  className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                  onClick={() => onPlayTrack(tr, "deezer:list", dzTracks.slice(idx + 1))}
                >
                  <div className="track-idx">{idx + 1}</div>
                  <div className="track-thumb">
                    {tr.cover_url ? <img src={tr.cover_url} loading="lazy" alt="" /> : <Music2 size={14} />}
                  </div>
                  <div className="track-meta">
                    <div className="track-title">{tr.title}</div>
                    <div className="track-sub">{tr.artist} · {tr.album}</div>
                  </div>
                  <div className="track-dur">{formatMs(tr.duration_ms)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* LIVE RADIO */}
      {providerTab === "radio" && (
        <div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setRadioTag(null);
              void searchRadio(radioQuery, null);
            }}
            style={{ display: "flex", gap: 8, marginBottom: 12 }}
          >
            <input
              type="text"
              className="text-input"
              placeholder="Buscar emisora de radio (ej: Lofi Girl, BBC, Jazz, Rock…)"
              value={radioQuery}
              onChange={(e) => setRadioQuery(e.target.value)}
            />
            <button type="submit" className="glass-btn primary" disabled={radioLoading}>
              {radioLoading ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
              Buscar
            </button>
          </form>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
            {RADIO_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`pill-tab ${radioTag === tag ? "active" : ""}`}
                onClick={() => {
                  setRadioTag(tag);
                  setRadioQuery("");
                  void searchRadio("", tag);
                }}
              >
                #{tag}
              </button>
            ))}
          </div>

          {radioLoading && stations.length === 0 ? (
            <div className="empty-state">Cargando emisoras de radio en vivo…</div>
          ) : (
            <div className="track-list">
              {stations.map((st, idx) => (
                <div
                  key={st.id}
                  className={`track-row ${activeTrackId === st.id ? "playing" : ""}`}
                  onClick={() => onPlayRadioStation(st)}
                >
                  <div className="track-idx">{idx + 1}</div>
                  <div className="track-thumb">
                    {st.favicon ? <img src={st.favicon} loading="lazy" alt="" /> : <Radio size={15} />}
                  </div>
                  <div className="track-meta">
                    <div className="track-title">{st.name}</div>
                    <div className="track-sub">
                      {[st.country, st.tags.split(",").slice(0, 3).join(" · ")].filter(Boolean).join(" — ")}
                    </div>
                  </div>
                  <div className="track-dur" style={{ fontSize: 11 }}>
                    {st.codec} {st.bitrate ? `${st.bitrate}k` : "LIVE"}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUBSONIC / NAVIDROME */}
      {providerTab === "subsonic" && (
        <div>
          <form onSubmit={(e) => void connectSubsonic(e)} className="glass-panel" style={{ marginBottom: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>Servidor Subsonic / OpenSubsonic / Navidrome</div>
              {subConnectedInfo && (
                <span style={{ fontSize: 12, color: "#3be477", display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <CheckCircle2 size={13} />
                  {subConnectedInfo}
                </span>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 8 }}>
              <input
                type="text"
                className="text-input"
                placeholder="https://music.tudominio.com o http://192.168.1.10:4533"
                value={subUrl}
                onChange={(e) => setSubUrl(e.target.value)}
              />
              <input
                type="text"
                className="text-input"
                placeholder="Usuario"
                value={subUser}
                onChange={(e) => setSubUser(e.target.value)}
              />
              <input
                type="password"
                className="text-input"
                placeholder="Contraseña"
                value={subPass}
                onChange={(e) => setSubPass(e.target.value)}
              />
              <button type="submit" className="glass-btn primary" disabled={subLoading}>
                {subLoading ? <Loader2 size={14} className="spin" /> : <Server size={14} />}
                Conectar
              </button>
            </div>
          </form>

          {subConnectedInfo && (
            <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!subQuery.trim()) return;
                  setSubLoading(true);
                  try {
                    const res = await api.subsonicSearch(subQuery);
                    setSubTracks(res);
                    setSubHeading(`Búsqueda: "${subQuery}"`);
                  } catch (err) {
                    showToastSafe(err);
                  } finally {
                    setSubLoading(false);
                  }
                }}
                style={{ display: "flex", gap: 8, marginBottom: 16 }}
              >
                <input
                  type="text"
                  className="text-input"
                  placeholder="Buscar canciones en tu servidor Navidrome / Subsonic…"
                  value={subQuery}
                  onChange={(e) => setSubQuery(e.target.value)}
                />
                <button type="submit" className="glass-btn primary">
                  <Search size={14} />
                  Buscar
                </button>
              </form>

              {subTracks.length > 0 && (
                <div style={{ marginBottom: 18 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                    <button
                      type="button"
                      className="glass-btn"
                      onClick={() => {
                        setSubTracks([]);
                        setSubHeading(null);
                      }}
                    >
                      <ArrowLeft size={13} />
                      Volver
                    </button>
                    <span className="section-title" style={{ margin: 0 }}>{subHeading}</span>
                  </div>
                  <div className="track-list">
                    {subTracks.map((tr, idx) => (
                      <div
                        key={tr.id}
                        className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                        onClick={() => onPlayTrack(tr, "subsonic:list", subTracks.slice(idx + 1))}
                      >
                        <div className="track-idx">{idx + 1}</div>
                        <div className="track-thumb">
                          {tr.cover_url ? <img src={tr.cover_url} loading="lazy" alt="" /> : <Music2 size={14} />}
                        </div>
                        <div className="track-meta">
                          <div className="track-title">{tr.title}</div>
                          <div className="track-sub">{tr.artist} · {tr.album}</div>
                        </div>
                        <div className="track-dur">{formatMs(tr.duration_ms)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {subTracks.length === 0 && subAlbums.length > 0 && (
                <>
                  <div className="section-title">Álbumes recientes en Subsonic</div>
                  <div className="card-grid" style={{ marginBottom: 20 }}>
                    {subAlbums.map((alb) => (
                      <div
                        key={alb.id}
                        className="media-card"
                        onClick={async () => {
                          setSubLoading(true);
                          try {
                            setSubTracks(await api.subsonicGetAlbumTracks(alb.id));
                            setSubHeading(`${alb.name} — ${alb.artist}`);
                          } catch (err) {
                            showToastSafe(err);
                          } finally {
                            setSubLoading(false);
                          }
                        }}
                      >
                        <div className="media-card-art">
                          {alb.cover_url ? <img src={alb.cover_url} loading="lazy" alt="" /> : <Disc3 size={28} />}
                          <div className="card-play-badge"><Play size={16} fill="currentColor" /></div>
                        </div>
                        <div className="media-card-title">{alb.name}</div>
                        <div className="media-card-sub">{alb.artist}</div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {subTracks.length === 0 && subPlaylists.length > 0 && (
                <>
                  <div className="section-title">Playlists en Subsonic</div>
                  <div className="card-grid">
                    {subPlaylists.map((pl) => (
                      <div
                        key={pl.id}
                        className="media-card"
                        onClick={async () => {
                          setSubLoading(true);
                          try {
                            setSubTracks(await api.subsonicGetPlaylistTracks(pl.id));
                            setSubHeading(`Playlist: ${pl.name}`);
                          } catch (err) {
                            showToastSafe(err);
                          } finally {
                            setSubLoading(false);
                          }
                        }}
                      >
                        <div className="media-card-art">
                          {pl.cover_url ? <img src={pl.cover_url} loading="lazy" alt="" /> : <Music2 size={28} />}
                          <div className="card-play-badge"><Play size={16} fill="currentColor" /></div>
                        </div>
                        <div className="media-card-title">{pl.name}</div>
                        <div className="media-card-sub">{pl.track_count} canciones</div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* JELLYFIN */}
      {providerTab === "jellyfin" && (
        <div>
          <form onSubmit={(e) => void connectJellyfin(e)} className="glass-panel" style={{ marginBottom: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>Servidor Jellyfin Music</div>
              {jfConnectedInfo && (
                <span style={{ fontSize: 12, color: "#3be477", display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <CheckCircle2 size={13} />
                  {jfConnectedInfo}
                </span>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 8 }}>
              <input
                type="text"
                className="text-input"
                placeholder="http://192.168.1.10:8096"
                value={jfUrl}
                onChange={(e) => setJfUrl(e.target.value)}
              />
              <input
                type="text"
                className="text-input"
                placeholder="Usuario"
                value={jfUser}
                onChange={(e) => setJfUser(e.target.value)}
              />
              <input
                type="password"
                className="text-input"
                placeholder="Contraseña"
                value={jfPass}
                onChange={(e) => setJfPass(e.target.value)}
              />
              <button type="submit" className="glass-btn primary" disabled={jfLoading}>
                {jfLoading ? <Loader2 size={14} className="spin" /> : <Globe size={14} />}
                Conectar
              </button>
            </div>
          </form>

          {jfConnectedInfo && (
            <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!jfQuery.trim()) return;
                  setJfLoading(true);
                  try {
                    const res = await api.jellyfinSearch(jfQuery);
                    setJfTracks(res);
                    setJfHeading(`Búsqueda Jellyfin: "${jfQuery}"`);
                  } catch (err) {
                    showToastSafe(err);
                  } finally {
                    setJfLoading(false);
                  }
                }}
                style={{ display: "flex", gap: 8, marginBottom: 16 }}
              >
                <input
                  type="text"
                  className="text-input"
                  placeholder="Buscar música en tu servidor Jellyfin…"
                  value={jfQuery}
                  onChange={(e) => setJfQuery(e.target.value)}
                />
                <button type="submit" className="glass-btn primary">
                  <Search size={14} />
                  Buscar
                </button>
              </form>

              {jfTracks.length > 0 ? (
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                    <button
                      type="button"
                      className="glass-btn"
                      onClick={() => {
                        setJfTracks([]);
                        setJfHeading(null);
                      }}
                    >
                      <ArrowLeft size={13} />
                      Volver
                    </button>
                    <span className="section-title" style={{ margin: 0 }}>{jfHeading}</span>
                  </div>
                  <div className="track-list">
                    {jfTracks.map((tr, idx) => (
                      <div
                        key={tr.id}
                        className={`track-row ${activeTrackId === tr.id ? "playing" : ""}`}
                        onClick={() => onPlayTrack(tr, "jellyfin:list", jfTracks.slice(idx + 1))}
                      >
                        <div className="track-idx">{idx + 1}</div>
                        <div className="track-thumb">
                          {tr.cover_url ? <img src={tr.cover_url} loading="lazy" alt="" /> : <Music2 size={14} />}
                        </div>
                        <div className="track-meta">
                          <div className="track-title">{tr.title}</div>
                          <div className="track-sub">{tr.artist} · {tr.album}</div>
                        </div>
                        <div className="track-dur">{formatMs(tr.duration_ms)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                jfAlbums.length > 0 && (
                  <>
                    <div className="section-title">Álbumes en Jellyfin</div>
                    <div className="card-grid">
                      {jfAlbums.map((alb) => (
                        <div
                          key={alb.id}
                          className="media-card"
                          onClick={async () => {
                            setJfLoading(true);
                            try {
                              setJfTracks(await api.jellyfinGetAlbumTracks(alb.id));
                              setJfHeading(`${alb.name} — ${alb.artist}`);
                            } catch (err) {
                              showToastSafe(err);
                            } finally {
                              setJfLoading(false);
                            }
                          }}
                        >
                          <div className="media-card-art">
                            {alb.cover_url ? <img src={alb.cover_url} loading="lazy" alt="" /> : <Disc3 size={28} />}
                            <div className="card-play-badge"><Play size={16} fill="currentColor" /></div>
                          </div>
                          <div className="media-card-title">{alb.name}</div>
                          <div className="media-card-sub">{alb.artist}</div>
                        </div>
                      ))}
                    </div>
                  </>
                )
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
