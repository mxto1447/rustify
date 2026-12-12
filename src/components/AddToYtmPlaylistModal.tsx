import React, { useState } from "react";
import { Check, FolderPlus, ListMusic, Music2, Plus, X } from "lucide-react";
import type { TrackInfo, YtmPlaylist } from "../types";

interface Props {
  open: boolean;
  tracks: TrackInfo[];
  playlists: YtmPlaylist[];
  onClose: () => void;
  onAddTrackToPlaylist: (playlistId: string, track: TrackInfo) => Promise<void>;
  onCreatePlaylistWithTracks: (
    name: string,
    description: string,
    tracks: TrackInfo[]
  ) => Promise<void>;
}

export const AddToYtmPlaylistModal: React.FC<Props> = ({
  open,
  tracks,
  playlists,
  onClose,
  onAddTrackToPlaylist,
  onCreatePlaylistWithTracks,
}) => {
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!open || tracks.length === 0) return null;

  const isBatch = tracks.length > 1;
  const primary = tracks[0];

  const handleAddToExisting = async (pl: YtmPlaylist) => {
    setBusyId(pl.id);
    try {
      for (const tr of tracks) {
        await onAddTrackToPlaylist(pl.id, tr);
      }
      if (isBatch) onClose();
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    setBusyId("__new__");
    try {
      await onCreatePlaylistWithTracks(clean, newDesc.trim(), tracks);
      setNewName("");
      setNewDesc("");
      onClose();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="glass-modal ytm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ytm-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="ytm-modal-icon">
              <FolderPlus size={18} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>
                {isBatch
                  ? `Guardar ${tracks.length} canciones en playlist`
                  : "Añadir a playlist de YouTube Music"}
              </h3>
              <p style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginTop: 2 }}>
                {isBatch
                  ? `Incluye "${primary.title}" y la cola actual`
                  : `${primary.title} · ${primary.artist}`}
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Cerrar">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={(e) => void handleCreate(e)} className="ytm-modal-create">
          <input
            type="text"
            className="text-input"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nueva playlist (ej. Night Drive YTM)..."
            autoFocus
          />
          <input
            type="text"
            className="text-input"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Descripción opcional..."
          />
          <button
            type="submit"
            className="glass-btn primary"
            disabled={!newName.trim() || busyId === "__new__"}
          >
            <Plus size={14} />
            Crear y guardar
          </button>
        </form>

        <div className="nav-section-label" style={{ paddingLeft: 0, marginTop: 6 }}>
          Tus playlists de YouTube Music ({playlists.length})
        </div>

        <div className="ytm-modal-list">
          {playlists.length === 0 ? (
            <div className="ytm-modal-empty">
              <ListMusic size={22} color="var(--ink-muted)" />
              <span>Aún no tienes playlists de YouTube Music. Crea una arriba en 1 segundo.</span>
            </div>
          ) : (
            playlists.map((pl) => {
              const alreadyIn =
                !isBatch && pl.tracks.some((t) => t.id === primary.id);
              return (
                <button
                  key={pl.id}
                  type="button"
                  className={`ytm-modal-row ${alreadyIn ? "added" : ""}`}
                  disabled={busyId === pl.id}
                  onClick={() => void handleAddToExisting(pl)}
                >
                  <div className="ytm-modal-thumb">
                    {pl.cover_url ? (
                      <img src={pl.cover_url} alt="" />
                    ) : (
                      <Music2 size={15} color="var(--ink-muted)" />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                    <div className="track-name" style={{ fontSize: 13.5 }}>
                      {pl.name}
                    </div>
                    <div className="track-sub">{pl.tracks.length} canciones</div>
                  </div>
                  <span className="ytm-modal-status">
                    {alreadyIn ? (
                      <>
                        <Check size={14} /> Añadida
                      </>
                    ) : (
                      <>
                        <Plus size={14} /> Añadir
                      </>
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
