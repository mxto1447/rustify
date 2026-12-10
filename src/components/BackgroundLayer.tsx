import React, { useEffect, useRef, useState } from "react";
import { liveWallpaperFrameUrl, mediaFileUrl, webWallpaperUrl } from "../api";
import type { WallpaperEngineStatus, WallpaperItem, WallpaperSettings } from "../types";

interface Props {
  mediaPort: number;
  settings: WallpaperSettings;
  weStatus: WallpaperEngineStatus | null;
  wallpapers: WallpaperItem[];
}

export const BackgroundLayer: React.FC<Props> = ({
  mediaPort,
  settings,
  weStatus,
  wallpapers,
}) => {
  const [liveSrc, setLiveSrc] = useState<string | null>(null);
  const activeUrlRef = useRef<string | null>(null);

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

  const shouldPollLiveScene =
    mediaPort > 0 &&
    settings.mode === "sync_wallpaper_engine" &&
    settings.prefer_live_capture_for_scenes &&
    weStatus?.running &&
    resolvedWallpaper?.wallpaper_type === "scene";

  // Smooth double-buffered live capture for Wallpaper Engine 3D/2D Scene wallpapers
  useEffect(() => {
    if (!shouldPollLiveScene) {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
      setLiveSrc(null);
      return;
    }

    let cancelled = false;
    let consecutiveBlank = 0;
    let timer: number | null = null;

    const tick = async () => {
      if (cancelled) return;
      try {
        const resp = await fetch(liveWallpaperFrameUrl(mediaPort, Date.now()), {
          cache: "no-store",
        });
        if (!cancelled && resp.status === 200) {
          const blob = await resp.blob();
          if (!cancelled && blob.size > 1000) {
            consecutiveBlank = 0;
            const url = URL.createObjectURL(blob);
            if (activeUrlRef.current) {
              URL.revokeObjectURL(activeUrlRef.current);
            }
            activeUrlRef.current = url;
            setLiveSrc(url);
          }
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
        // 12 FPS when live capturing cleanly; slow probe (2.5s) if WE is paused
        const delay = consecutiveBlank >= 4 ? 2500 : 85;
        timer = window.setTimeout(tick, delay);
      }
    };

    tick();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, [shouldPollLiveScene, mediaPort]);

  const blurStyle: React.CSSProperties = {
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
              key={url}
              className="bg-video"
              src={url}
              autoPlay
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
          <img className="bg-image" src={url} alt="" />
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
            key={videoUrl}
            className="bg-video"
            src={videoUrl}
            autoPlay
            loop
            muted
            playsInline
          />
        </div>
      );
    }

    // Native Web Wallpaper (HTML/JS/Canvas)
    if (resolvedWallpaper.wallpaper_type === "web") {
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
          <img className="bg-image" src={previewUrl} alt={resolvedWallpaper.title} />
        ) : (
          <div className="bg-ambient-mesh" />
        )}
        {liveSrc && (
          <img
            className="bg-image"
            src={liveSrc}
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
