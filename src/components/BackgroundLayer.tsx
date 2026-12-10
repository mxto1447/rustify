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

/**
 * Renders a static image once onto a tiny low-res canvas with one-shot blur,
 * eliminating continuous full-screen CSS Gaussian blur shaders on the GPU (0% idle GPU).
 */
const StaticBlurredImage: React.FC<{
  src: string;
  blurPx: number;
  alt?: string;
}> = React.memo(({ src, blurPx, alt = "" }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [fallbackImg, setFallbackImg] = useState(false);

  useEffect(() => {
    setFallbackImg(false);
    if (!src || blurPx <= 0) return;

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = blurPx >= 10 ? 256 : 384;
      const h = blurPx >= 10 ? 144 : 216;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) {
        setFallbackImg(true);
        return;
      }
      const scale = Math.max(w / Math.max(1, img.naturalWidth), h / Math.max(1, img.naturalHeight));
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      const dx = (w - dw) * 0.5;
      const dy = (h - dh) * 0.5;
      const scaledBlur = Math.max(1, (blurPx * w) / 1280);
      ctx.filter = `blur(${scaledBlur.toFixed(1)}px)`;
      const pad = Math.ceil(scaledBlur * 2);
      ctx.drawImage(img, dx - pad, dy - pad, dw + pad * 2, dh + pad * 2);
      ctx.filter = "none";
    };
    img.onerror = () => {
      if (!cancelled) setFallbackImg(true);
    };
    img.src = src;

    return () => {
      cancelled = true;
    };
  }, [src, blurPx]);

  if (blurPx <= 0 || fallbackImg) {
    return <img className="bg-image" src={src} decoding="async" alt={alt} />;
  }

  return <canvas ref={canvasRef} className="bg-image" aria-hidden="true" />;
});

/**
 * Plays background video without triggering 100% 3D GPU load:
 * when blur > 0, composites onto a tiny 224x126 canvas at 15 FPS instead of
 * running a full-screen 4K Gaussian blur shader at 60-240 Hz VSync.
 */
const LowGpuVideoBackground: React.FC<{
  src: string;
  blurPx: number;
  paused: boolean;
}> = React.memo(({ src, blurPx, paused }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (paused) {
      if (!vid.paused) vid.pause();
    } else if (vid.paused) {
      void vid.play().catch(() => {});
    }
  }, [paused, src]);

  useEffect(() => {
    if (paused || blurPx <= 0) return;
    const vid = videoRef.current;
    const canvas = canvasRef.current;
    if (!vid || !canvas) return;

    const w = 224;
    const h = 126;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const scaledBlur = Math.max(1, (blurPx * w) / 1280);
    const pad = Math.ceil(scaledBlur * 2);

    const drawTick = () => {
      if (vid.paused || vid.ended || vid.readyState < 2) return;
      ctx.filter = `blur(${scaledBlur.toFixed(1)}px)`;
      ctx.drawImage(vid, -pad, -pad, w + pad * 2, h + pad * 2);
    };

    drawTick();
    const id = window.setInterval(drawTick, 66); // 15 FPS cap on tiny 224x126 surface
    return () => window.clearInterval(id);
  }, [src, blurPx, paused]);

  if (blurPx <= 0) {
    return (
      <div className="bg-media-wrap">
        <video
          ref={videoRef}
          key={src}
          className="bg-video"
          src={src}
          preload="metadata"
          autoPlay={!paused}
          loop
          muted
          playsInline
          disablePictureInPicture
        />
      </div>
    );
  }

  return (
    <div className="bg-media-wrap">
      <video
        ref={videoRef}
        key={src}
        src={src}
        preload="metadata"
        autoPlay={!paused}
        loop
        muted
        playsInline
        disablePictureInPicture
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          opacity: 0,
          pointerEvents: "none",
        }}
      />
      <canvas ref={canvasRef} className="bg-image" aria-hidden="true" />
    </div>
  );
});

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
    !paused &&
    mediaPort > 0 &&
    settings.mode === "sync_wallpaper_engine" &&
    settings.prefer_live_capture_for_scenes &&
    weStatus?.running &&
    resolvedWallpaper?.wallpaper_type === "scene";

  // Low-frequency ETag-aware live capture (pre-blurred in Rust -> 0% CSS GPU shader load)
  useEffect(() => {
    if (!shouldPollLiveScene) {
      if (paused) {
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
          if (!cancelled && blob.size > 500) {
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
          if (consecutiveBlank >= 3) {
            setLiveSrc(null);
          }
        }
      } catch {
        consecutiveBlank += 1;
      }

      if (!cancelled) {
        // Gentle cadence prevents PrintWindow from stressing DWM/3D GPU
        const delay =
          consecutiveBlank >= 3
            ? 4500
            : consecutiveStatic >= 3
              ? 2800
              : 1400;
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

  const renderMedia = () => {
    if (settings.mode === "ambient_glass" || !mediaPort) {
      return <div className="bg-ambient-mesh" />;
    }

    if (settings.mode === "custom_file" && settings.custom_file_path) {
      const url = mediaFileUrl(mediaPort, settings.custom_file_path);
      if (settings.custom_file_kind === "video") {
        return (
          <LowGpuVideoBackground
            src={url}
            blurPx={settings.blur_px}
            paused={paused}
          />
        );
      }
      return (
        <div className="bg-media-wrap">
          <StaticBlurredImage src={url} blurPx={settings.blur_px} />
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
        <LowGpuVideoBackground
          src={videoUrl}
          blurPx={settings.blur_px}
          paused={paused}
        />
      );
    }

    // Native Web Wallpaper (HTML/JS/Canvas) — unmounted when unfocused/hidden
    if (resolvedWallpaper.wallpaper_type === "web") {
      if (paused) {
        return <div className="bg-ambient-mesh" />;
      }
      const iframeUrl = webWallpaperUrl(mediaPort, resolvedWallpaper);
      return (
        <div className="bg-media-wrap">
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

    // Scene Wallpaper: pre-blurred Rust live capture or one-shot blurred preview (0% CSS GPU filter)
    const previewPath = resolvedWallpaper.preview_path ?? resolvedWallpaper.animated_preview_path;
    const previewUrl = mediaFileUrl(mediaPort, previewPath);

    return (
      <div className="bg-media-wrap">
        {liveSrc ? (
          <img
            className="bg-image"
            src={liveSrc}
            decoding="async"
            alt="Wallpaper Engine Live"
          />
        ) : previewUrl ? (
          <StaticBlurredImage
            src={previewUrl}
            blurPx={settings.blur_px}
            alt={resolvedWallpaper.title}
          />
        ) : (
          <div className="bg-ambient-mesh" />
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
