import React, { useEffect, useRef, useState } from "react";
import { liveWallpaperFrameUrl, mediaFileUrl, webWallpaperUrl } from "../api";
import type { WallpaperEngineStatus, WallpaperItem, WallpaperSettings } from "../types";

interface Props {
  mediaPort: number;
  settings: WallpaperSettings;
  weStatus: WallpaperEngineStatus | null;
  wallpapers: WallpaperItem[];
  paused?: boolean;
}

const BackgroundLayerInner: React.FC<Props> = ({
  mediaPort,
  settings,
  weStatus,
  wallpapers,
  paused = false,
}) => {
  const [liveSrc, setLiveSrc] = useState<string | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const lastEtagRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Determine which WallpaperItem is currently active for the background
  const resolvedWallpaper: WallpaperItem | null = (() => {
    if (settings.mode === "sync_wallpaper_engine") {
      const mon = weStatus?.active_monitors?.[settings.monitor_index];
      return mon?.wallpaper ?? weStatus?.active_wallpaper ?? null;
    }
    if (settings.mode === "independent_wallpaper") {
      if (settings.selected_wallpaper_id) {
        return (
          wallpapers.find((w) => w.id === settings.selected_wallpaper_id) ??
          weStatus?.active_wallpaper ??
          null
        );
      }
      return weStatus?.active_wallpaper ?? null;
    }
    return null;
  })();

  // Pause HTML5 background video decoding completely when window is hidden or occluded
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (paused) {
      if (!vid.paused) vid.pause();
    } else if (vid.paused) {
      void vid.play().catch(() => {});
    }
  }, [paused, settings.mode, settings.custom_file_path, resolvedWallpaper?.id]);

  const shouldPollLiveScene =
    !paused &&
    mediaPort > 0 &&
    settings.mode === "sync_wallpaper_engine" &&
    settings.prefer_live_capture_for_scenes &&
    weStatus?.running &&
    resolvedWallpaper?.wallpaper_type === "scene";

  // Adaptive ETag-aware live capture for Wallpaper Engine 3D/2D Scene wallpapers
  useEffect(() => {
    if (!shouldPollLiveScene) {
      if (paused) {
        // Keep last frame still while hidden, zero polling
        return;
      }
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
      lastEtagRef.current = null;
      setLiveSrc(null);
      return;
    }

    let cancelled = false;
    let consecutiveBlank = 0;
    let consecutiveStatic = 0;
    let timer: number | null = null;

    const tick = async () => {
      if (cancelled) return;
      try {
        const resp = await fetch(
          liveWallpaperFrameUrl(
            mediaPort,
            Date.now(),
            settings.blur_px,
            lastEtagRef.current
          ),
          {
            cache: "no-store",
          }
        );
        if (!cancelled && resp.status === 200) {
          const etag = resp.headers.get("etag");
          if (etag) lastEtagRef.current = etag;
          const blob = await resp.blob();
          if (!cancelled && blob.size > 1000) {
            consecutiveBlank = 0;
            consecutiveStatic = 0;
            const url = URL.createObjectURL(blob);
            if (activeUrlRef.current) {
              URL.revokeObjectURL(activeUrlRef.current);
            }
            activeUrlRef.current = url;
            setLiveSrc(url);
          }
        } else if (resp.status === 304) {
          consecutiveBlank = 0;
          consecutiveStatic = Math.min(10, consecutiveStatic + 1);
        } else if (resp.status === 204) {
          consecutiveBlank += 1;
          if (consecutiveBlank >= 4) {
            setLiveSrc(null);
          }
        }
      } catch {
        consecutiveBlank += 1;
      }

      if (!cancelled) {
        const delay =
          consecutiveBlank >= 4
            ? 3000
            : consecutiveStatic >= 4
              ? 1200
              : settings.blur_px >= 8
                ? 250
                : 165;
        timer = window.setTimeout(tick, delay);
      }
    };

    void tick();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [shouldPollLiveScene, paused, mediaPort, settings.blur_px]);

  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);

  // 4x optical downsampling when blurred cuts GPU Gaussian blur pixels & VRAM by 16x
  const subsampled = settings.blur_px >= 6;
  const blurStyle: React.CSSProperties = subsampled
    ? {
        width: "26%",
        height: "26%",
        inset: 0,
        transform: "scale(4)",
        transformOrigin: "top left",
        filter: `blur(${Math.max(1.5, settings.blur_px / 4).toFixed(1)}px)`,
      }
    : {
        filter: settings.blur_px > 0 ? `blur(${settings.blur_px}px)` : "none",
      };

  const renderMedia = () => {
    if (settings.mode === "ambient_glass" || !mediaPort) {
      return <div className="bg-ambient-mesh" />;
    }

    if (settings.mode === "custom_file" && settings.custom_file_path) {
      const url = mediaFileUrl(mediaPort, settings.custom_file_path);
      if (settings.custom_file_kind === "video") {
        return (
          <div className="bg-media-wrap" style={blurStyle}>
            <video
              ref={videoRef}
              key={url}
              className="bg-video"
              src={url}
              autoPlay={!paused}
              loop
              muted
              playsInline
            />
          </div>
        );
      }
      return (
        <div
          className={`bg-media-wrap ${settings.subtle_motion ? "motion-active" : ""}`}
          style={blurStyle}
        >
          <img className="bg-image" src={url} decoding="async" alt="" />
        </div>
      );
    }

    if (!resolvedWallpaper) {
      return <div className="bg-ambient-mesh" />;
    }

    // Native Video Wallpaper (MP4 / WebM)
    if (resolvedWallpaper.wallpaper_type === "video" && resolvedWallpaper.file_path) {
      const videoUrl = mediaFileUrl(mediaPort, resolvedWallpaper.file_path);
      return (
        <div className="bg-media-wrap" style={blurStyle}>
          <video
            ref={videoRef}
            key={videoUrl}
            className="bg-video"
            src={videoUrl}
            autoPlay={!paused}
            loop
            muted
            playsInline
          />
        </div>
      );
    }

    // Native Web Wallpaper (HTML/JS/Canvas) — unmounted when hidden to drop iframe CPU/RAM to 0
    if (resolvedWallpaper.wallpaper_type === "web") {
      if (paused) {
        return <div className="bg-ambient-mesh" />;
      }
      const iframeUrl = webWallpaperUrl(mediaPort, resolvedWallpaper);
      return (
        <div className="bg-media-wrap" style={blurStyle}>
          <iframe
            key={iframeUrl}
            className="bg-iframe"
            src={iframeUrl}
            title={resolvedWallpaper.title}
            sandbox="allow-scripts allow-same-origin"
          />
        </div>
      );
    }

    // Scene Wallpaper: Live WorkerW capture when active & available, backed seamlessly by animated GIF / high-res preview
    const previewPath =
      resolvedWallpaper.animated_preview_path ?? resolvedWallpaper.preview_path;
    const previewUrl = mediaFileUrl(mediaPort, previewPath);

    return (
      <div
        className={`bg-media-wrap ${!liveSrc && settings.subtle_motion ? "motion-active" : ""}`}
        style={blurStyle}
      >
        {previewUrl ? (
          <img className="bg-image" src={previewUrl} decoding="async" alt={resolvedWallpaper.title} />
        ) : (
          <div className="bg-ambient-mesh" />
        )}
        {liveSrc && (
          <img
            className="bg-image"
            src={liveSrc}
            decoding="async"
            alt="Wallpaper Engine Live"
            style={{ position: "absolute", inset: 0 }}
          />
        )}
      </div>
    );
  };

  return (
    <div className="bg-stage" aria-hidden="true">
      {renderMedia()}
      {settings.ambient_tint > 0 && settings.mode !== "ambient_glass" && (
        <div
          className="bg-ambient-wash"
          style={{ opacity: settings.ambient_tint }}
        />
      )}
      <div
        className="bg-dim-layer"
        style={{ opacity: settings.dim_opacity }}
      />
      <div className="bg-scrim" />
    </div>
  );
};

export const BackgroundLayer = React.memo(BackgroundLayerInner);
