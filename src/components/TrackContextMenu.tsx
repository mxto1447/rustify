import React, { useEffect } from "react";
import {
  Copy,
  Disc3,
  Download,
  FolderPlus,
  Heart,
  ListEnd,
  ListPlus,
  Play,
  Radio,
  User,
} from "lucide-react";
import type { TrackInfo } from "../types";

export interface TrackContextMenuState {
  track: TrackInfo;
  x: number;
  y: number;
}

interface Props {
  menu: TrackContextMenuState | null;
  spotifyConnected: boolean;
  ytmFavoriteIds: Set<string>;
  onClose: () => void;
  onPlayNow: (track: TrackInfo) => void;
  onPlayNext: (track: TrackInfo) => void;
  onAddToQueue: (track: TrackInfo) => void;
  onStartRadio: (track: TrackInfo) => void;
  onToggleYtmFavorite: (track: TrackInfo) => void;
  onAddToYtmPlaylist: (track: TrackInfo) => void;
  onOpenArtist: (id: string, source: "spotify_api" | "youtube") => void;
  onOpenAlbum: (id: string, source: "spotify_api" | "youtube") => void;
  onCopyInfo: (track: TrackInfo) => void;
  onDownload?: (track: TrackInfo) => void;
}

export const TrackContextMenu: React.FC<Props> = ({
  menu,
  spotifyConnected,
  ytmFavoriteIds,
  onClose,
  onPlayNow,
  onPlayNext,
  onAddToQueue,
  onStartRadio,
  onToggleYtmFavorite,
  onAddToYtmPlaylist,
  onOpenArtist,
  onOpenAlbum,
  onCopyInfo,
  onDownload,
}) => {
  useEffect(() => {
    if (!menu) return;
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const { track, x, y } = menu;
  const left = Math.max(10, Math.min(x, window.innerWidth - 252));
  const top = Math.max(10, Math.min(y, window.innerHeight - 430));
  const src: "spotify_api" | "youtube" = track.source === "youtube" ? "youtube" : "spotify_api";
  const isYtm = track.source === "youtube";
  const isYtmFav = isYtm && ytmFavoriteIds.has(track.id);
  const queueable =
    track.source !== "radio" &&
    track.source !== "smtc" &&
    (track.source !== "spotify_api" || spotifyConnected || track.uri.startsWith("spotify:track:"));

  return (
    <div
      className="track-ctx-menu"
      style={{ left, top }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="track-ctx-header">
        <div className="track-ctx-title">{track.title}</div>
        <div className="track-ctx-sub">{track.artist || track.album || track.source}</div>
      </div>

      <button
        type="button"
        className="track-ctx-item"
        onClick={() => {
          onPlayNow(track);
          onClose();
        }}
      >
        <Play size={14} fill="currentColor" />
        Reproducir ahora
      </button>

      {queueable && (
        <button
          type="button"
          className="track-ctx-item"
          onClick={() => {
            onPlayNext(track);
            onClose();
          }}
        >
          <ListEnd size={14} />
          Reproducir siguiente
        </button>
      )}

      {queueable && (
        <button
          type="button"
          className="track-ctx-item"
          onClick={() => {
            onAddToQueue(track);
            onClose();
          }}
        >
          <ListPlus size={14} />
          Añadir a la cola
        </button>
      )}

      {queueable && (
        <button
          type="button"
          className="track-ctx-item"
          onClick={() => {
            onStartRadio(track);
            onClose();
          }}
        >
          <Radio size={14} />
          Iniciar Radio
        </button>
      )}

      {isYtm && (
        <>
          <button
            type="button"
            className="track-ctx-item"
            onClick={() => {
              onToggleYtmFavorite(track);
              onClose();
            }}
          >
            <Heart size={14} fill={isYtmFav ? "var(--accent)" : "none"} color={isYtmFav ? "var(--accent)" : "currentColor"} />
            {isYtmFav ? "Quitar de Favoritos YTM" : "Guardar en Favoritos YTM"}
          </button>
          <button
            type="button"
            className="track-ctx-item"
            onClick={() => {
              onAddToYtmPlaylist(track);
              onClose();
            }}
          >
            <FolderPlus size={14} />
            Guardar en playlist YTM
          </button>
          {onDownload && (
            <button
              type="button"
              className="track-ctx-item"
              onClick={() => {
                onDownload(track);
                onClose();
              }}
            >
              <Download size={14} />
              Descargar sin conexión
            </button>
          )}
        </>
      )}

      {track.artist_id && (isYtm || track.source === "spotify_api") && (
        <button
          type="button"
          className="track-ctx-item"
          onClick={() => {
            onOpenArtist(track.artist_id!, src);
            onClose();
          }}
        >
          <User size={14} />
          Ir al Artista
        </button>
      )}

      {track.album_id && (isYtm || track.source === "spotify_api") && (
        <button
          type="button"
          className="track-ctx-item"
          onClick={() => {
            onOpenAlbum(track.album_id!, src);
            onClose();
          }}
        >
          <Disc3 size={14} />
          Ir al Álbum
        </button>
      )}

      <button
        type="button"
        className="track-ctx-item"
        onClick={() => {
          onCopyInfo(track);
          onClose();
        }}
      >
        <Copy size={14} />
        Copiar título y artista
      </button>
    </div>
  );
};
