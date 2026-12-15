import React, { useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ArrowRightLeft, CheckCircle2, FileAudio, FolderInput, Loader2, X } from "lucide-react";
import { api, isTauriRuntime } from "../api";
import type { PlaylistSummary, TrackInfo } from "../types";

interface Props {
  open: boolean;
  spotifyConnected: boolean;
  spotifyPlaylists: PlaylistSummary[];
  localTracks: TrackInfo[];
  onClose: () => void;
  onCreateYtmPlaylist: (name: string, description: string, tracks: TrackInfo[]) => Promise<void>;
  onShowToast: (msg: string) => void;
}

export const PlaylistImportModal: React.FC<Props> = ({
  open,
  spotifyConnected,
  spotifyPlaylists,
  localTracks,
  onClose,
  onCreateYtmPlaylist,
  onShowToast,
}) => {
  const [tab, setTab] = useState<"spotify" | "m3u">(spotifyConnected ? "spotify" : "m3u");
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>("");
  const [m3uPath, setM3uPath] = useState("");
  const [targetName, setTargetName] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [matchedTracks, setMatchedTracks] = useState<TrackInfo[]>([]);
  const [failedCount, setFailedCount] = useState(0);
  const cancelRef = useRef(false);

  if (!open) return null;

  const resolveInYtm = async (queries: { query: string; fallback?: TrackInfo }[], name: string) => {
    cancelRef.current = false;
    setBusy(true);
    setMatchedTracks([]);
    setFailedCount(0);
    setTargetName(name);
    setProgress({ done: 0, total: queries.length });

    const resolved: TrackInfo[] = [];
    let misses = 0;

    for (let i = 0; i < queries.length; i++) {
      if (cancelRef.current) break;
      const item = queries[i];
      if (item.fallback) {
        resolved.push(item.fallback);
      } else {
        try {
          const res = await api.ytmSearch(item.query);
          if (res.tracks.length > 0) {
            resolved.push(res.tracks[0]);
          } else {
            misses += 1;
          }
        } catch {
          misses += 1;
        }
      }
      setProgress({ done: i + 1, total: queries.length });
      setMatchedTracks([...resolved]);
      setFailedCount(misses);
    }
    setBusy(false);
  };

  const handleConvertSpotify = async () => {
    const pl = spotifyPlaylists.find((p) => p.id === selectedPlaylistId);
    if (!pl) return;
    try {
      setBusy(true);
      const tracks = await api.spotifyGetPlaylistTracks(pl.id);
      const queries = tracks.map((t) => ({
        query: `${t.artist} ${t.title}`.trim(),
      }));
      await resolveInYtm(queries, `${pl.name} (YTM)`);
    } catch (e) {
      setBusy(false);
      onShowToast(String(e));
    }
  };

  const handlePickM3u = async () => {
    if (!isTauriRuntime()) return;
    try {
      const picked = await openDialog({
        multiple: false,
        title: "Seleccionar playlist .M3U / .M3U8",
        filters: [{ name: "Playlists M3U", extensions: ["m3u", "m3u8"] }],
      });
      if (typeof picked !== "string" || !picked) return;
      setM3uPath(picked);
      const entries = await api.parseM3uFile(picked);
      const baseName = picked.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") || "Playlist M3U";
      const queries = entries.map((entry) => {
        const lowerRaw = entry.raw_path.toLowerCase();
        const localHit = localTracks.find(
          (lt) =>
            lt.local_path?.toLowerCase() === lowerRaw ||
            (entry.title && lt.title.toLowerCase() === entry.title.toLowerCase())
        );
        return {
          query: `${entry.artist} ${entry.title}`.trim(),
          fallback: localHit,
        };
      });
      await resolveInYtm(queries, baseName);
    } catch (e) {
      setBusy(false);
      onShowToast(String(e));
    }
  };

  const handleSave = async () => {
    if (!targetName.trim() || matchedTracks.length === 0) return;
    await onCreateYtmPlaylist(
      targetName.trim(),
      `Importada en Rustify v2 (${matchedTracks.length} pistas)`,
      matchedTracks
    );
    onClose();
  };

  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="ytm-modal" style={{ width: "min(560px, calc(100vw - 32px))" }} onClick={(e) => e.stopPropagation()}>
        <div className="ytm-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="ytm-modal-icon">
              <ArrowRightLeft size={17} />
            </div>
            <div>
              <h3 style={{ fontFamily: "var(--font-display)", fontSize: 17, fontWeight: 700 }}>
                Importar y Convertir Playlists
              </h3>
              <p style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                Convierte playlists de Spotify a YouTube Music o importa archivos .M3U / .M3U8.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              cancelRef.current = true;
              onClose();
            }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="pill-tabs" style={{ marginBottom: 4 }}>
          <button
            type="button"
            className={`pill-tab ${tab === "spotify" ? "active" : ""}`}
            onClick={() => setTab("spotify")}
          >
            Spotify → YouTube Music
          </button>
          <button
            type="button"
            className={`pill-tab ${tab === "m3u" ? "active" : ""}`}
            onClick={() => setTab("m3u")}
          >
            Importar archivo .M3U
          </button>
        </div>

        {tab === "spotify" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {!spotifyConnected ? (
              <div className="glass-panel" style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
                Conecta tu cuenta de Spotify en Ajustes para leer tus playlists y convertirlas a YouTube Music.
              </div>
            ) : (
              <div style={{ display: "flex", gap: 8 }}>
                <select
                  className="text-input"
                  value={selectedPlaylistId}
                  onChange={(e) => setSelectedPlaylistId(e.target.value)}
                  style={{ flex: 1 }}
                >
                  <option value="">Selecciona una playlist de Spotify...</option>
                  {spotifyPlaylists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name} ({pl.track_count} temas)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="glass-btn primary"
                  disabled={!selectedPlaylistId || busy}
                  onClick={() => void handleConvertSpotify()}
                >
                  {busy ? <Loader2 size={14} className="spin" /> : <ArrowRightLeft size={14} />}
                  Convertir
                </button>
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              className="glass-btn primary"
              disabled={busy}
              onClick={() => void handlePickM3u()}
            >
              <FolderInput size={14} />
              Elegir archivo .M3U / .M3U8
            </button>
            <span style={{ fontSize: 12, color: "var(--ink-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
              {m3uPath || "Ningún archivo seleccionado"}
            </span>
          </div>
        )}

        {(busy || progress.total > 0) && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--ink-secondary)" }}>
              <span>
                {busy ? "Resolviendo pistas..." : "Resolución completada"} ({progress.done}/{progress.total})
              </span>
              <span>
                {matchedTracks.length} encontradas{failedCount > 0 ? ` · ${failedCount} sin match` : ""}
              </span>
            </div>
            <div className="import-progress-bar">
              <div className="import-progress-fill" style={{ width: `${pct}%` }} />
            </div>
            {busy && (
              <button
                type="button"
                className="glass-btn"
                style={{ alignSelf: "flex-end", padding: "4px 10px", fontSize: 11.5 }}
                onClick={() => {
                  cancelRef.current = true;
                }}
              >
                Detener
              </button>
            )}
          </div>
        )}

        {matchedTracks.length > 0 && (
          <>
            <input
              type="text"
              className="text-input"
              value={targetName}
              onChange={(e) => setTargetName(e.target.value)}
              placeholder="Nombre de la nueva playlist..."
            />
            <div className="ytm-modal-list" style={{ maxHeight: 190 }}>
              {matchedTracks.map((tr, i) => (
                <div key={`${tr.id}-${i}`} className="ytm-modal-row">
                  <FileAudio size={14} color="var(--accent)" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {tr.title}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--ink-secondary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {tr.artist} · {tr.source}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="glass-btn primary"
              style={{ justifyContent: "center" }}
              disabled={busy || !targetName.trim()}
              onClick={() => void handleSave()}
            >
              <CheckCircle2 size={14} />
              Guardar en Playlists YTM ({matchedTracks.length} pistas)
            </button>
          </>
        )}
      </div>
    </div>
  );
};
