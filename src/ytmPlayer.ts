interface YTPlayerInstance {
  loadVideoById(videoId: string): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(volume: number): void;
  getVolume(): number;
  setPlaybackRate(rate: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
}

interface YTNamespace {
  Player: new (
    elementId: string | HTMLElement,
    options: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_ENDED = 0;
const YT_PLAYING = 1;
const YT_PAUSED = 2;
const YT_BUFFERING = 3;

class YouTubeMusicPlayer {
  private mediaPort = 0;
  private iframe: HTMLIFrameElement | null = null;
  private iframeReady = false;
  private iframeInitPromise: Promise<void> | null = null;
  private messageListenerBound = false;

  private directPlayer: YTPlayerInstance | null = null;
  private directReady = false;
  private directInitPromise: Promise<YTPlayerInstance> | null = null;

  private activeVideoId: string | null = null;
  private errorEmittedForId: string | null = null;
  private playerState = -1;
  private currentTimeMs = 0;
  private durationMs = 0;
  private volumePercent = 80;
  private playbackRate = 1;
  private endedCb: (() => void) | null = null;
  private stateCb: (() => void) | null = null;
  private errorCb: ((code: number) => void) | null = null;
  private suppressEnded = false;

  setMediaPort(port: number) {
    if (port > 0 && port !== this.mediaPort) {
      this.mediaPort = port;
    }
  }

  private handleEventPayload(data: {
    type?: string;
    event?: string;
    state?: number;
    currentTime?: number;
    duration?: number;
    code?: number;
  }) {
    if (!data || data.type !== "ytm-evt") return;

    if (data.event === "ready") {
      this.iframeReady = true;
      this.sendIframeCmd({ action: "volume", value: this.volumePercent });
      this.sendIframeCmd({ action: "rate", value: this.playbackRate });
      return;
    }

    if (data.event === "time" || data.event === "state") {
      if (typeof data.currentTime === "number" && Number.isFinite(data.currentTime)) {
        this.currentTimeMs = Math.max(0, Math.floor(data.currentTime * 1000));
      }
      if (typeof data.duration === "number" && Number.isFinite(data.duration) && data.duration > 0) {
        this.durationMs = Math.floor(data.duration * 1000);
      }
      if (typeof data.state === "number") {
        this.playerState = data.state;
        if (data.event === "state" && data.state === YT_ENDED && !this.suppressEnded) {
          this.endedCb?.();
        }
      }
      if (data.event === "state") {
        this.stateCb?.();
      }
      return;
    }

    if (data.event === "error") {
      this.emitErrorOnce(typeof data.code === "number" ? data.code : 150);
    }
  }

  private emitErrorOnce(code: number) {
    if (!this.activeVideoId || this.errorEmittedForId === this.activeVideoId) {
      return;
    }
    this.errorEmittedForId = this.activeVideoId;
    this.playerState = YT_PAUSED;
    this.errorCb?.(code);
    this.stateCb?.();
  }

  private sendIframeCmd(payload: Record<string, unknown>) {
    try {
      this.iframe?.contentWindow?.postMessage({ type: "ytm-cmd", ...payload }, "*");
    } catch {
      // ignore
    }
  }

  private ensureIframe(): Promise<void> {
    if (this.iframe && this.iframeReady) {
      return Promise.resolve();
    }
    if (this.iframeInitPromise) {
      return this.iframeInitPromise;
    }

    if (!this.messageListenerBound) {
      this.messageListenerBound = true;
      window.addEventListener("message", (ev) => {
        if (
          this.mediaPort > 0 &&
          ev.origin &&
          ev.origin !== `http://127.0.0.1:${this.mediaPort}`
        ) {
          return;
        }
        this.handleEventPayload(ev.data);
      });
    }

    this.iframeInitPromise = new Promise<void>((resolve, reject) => {
      let host = document.getElementById("rustify-ytm-iframe-host");
      if (!host) {
        host = document.createElement("div");
        host.id = "rustify-ytm-iframe-host";
        host.style.position = "fixed";
        host.style.left = "-9999px";
        host.style.top = "-9999px";
        host.style.width = "320px";
        host.style.height = "180px";
        host.style.opacity = "0";
        host.style.pointerEvents = "none";
        document.body.appendChild(host);
      }

      const iframe = document.createElement("iframe");
      iframe.src = `http://127.0.0.1:${this.mediaPort}/ytm-embed`;
      iframe.width = "320";
      iframe.height = "180";
      iframe.allow = "autoplay; encrypted-media";
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.style.border = "0";

      const readyTimer = window.setTimeout(() => {
        this.iframeInitPromise = null;
        reject(new Error("El reproductor de YouTube no respondió a tiempo."));
      }, 15000);

      const onMsgReady = (ev: MessageEvent) => {
        if (
          ev.origin === `http://127.0.0.1:${this.mediaPort}` &&
          ev.data?.type === "ytm-evt" &&
          ev.data?.event === "ready"
        ) {
          window.clearTimeout(readyTimer);
          window.removeEventListener("message", onMsgReady);
          this.iframeReady = true;
          resolve();
        }
      };
      window.addEventListener("message", onMsgReady);

      host.innerHTML = "";
      host.appendChild(iframe);
      this.iframe = iframe;
    }).catch((err) => {
      this.iframeInitPromise = null;
      throw err;
    });

    return this.iframeInitPromise;
  }

  private ensureApiScript(): Promise<void> {
    if (window.YT?.Player) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://www.youtube.com/iframe_api"]'
      );
      const prevReady = window.onYouTubeIframeAPIReady;
      const timer = window.setTimeout(() => {
        reject(new Error("Tiempo de espera agotado al cargar el reproductor de YouTube."));
      }, 15000);

      window.onYouTubeIframeAPIReady = () => {
        window.clearTimeout(timer);
        prevReady?.();
        resolve();
      };

      if (!existing) {
        const script = document.createElement("script");
        script.src = "https://www.youtube.com/iframe_api";
        script.async = true;
        script.onerror = () => {
          window.clearTimeout(timer);
          reject(new Error("No se pudo cargar la API de reproducción de YouTube."));
        };
        document.head.appendChild(script);
      }
    });
  }

  private ensureDirectPlayer(): Promise<YTPlayerInstance> {
    if (this.directPlayer && this.directReady) {
      return Promise.resolve(this.directPlayer);
    }
    if (this.directInitPromise) {
      return this.directInitPromise;
    }

    this.directInitPromise = this.ensureApiScript()
      .then(
        () =>
          new Promise<YTPlayerInstance>((resolve, reject) => {
            let host = document.getElementById("rustify-ytm-iframe-host");
            if (!host) {
              host = document.createElement("div");
              host.id = "rustify-ytm-iframe-host";
              host.style.position = "fixed";
              host.style.left = "-9999px";
              host.style.top = "-9999px";
              host.style.width = "320px";
              host.style.height = "180px";
              host.style.opacity = "0";
              host.style.pointerEvents = "none";
              document.body.appendChild(host);
            }

            const mount = document.createElement("div");
            host.innerHTML = "";
            host.appendChild(mount);

            const readyTimeout = window.setTimeout(() => {
              this.directInitPromise = null;
              reject(new Error("El reproductor de YouTube no respondió a tiempo."));
            }, 15000);

            this.directPlayer = new window.YT!.Player(mount, {
              width: "320",
              height: "180",
              playerVars: {
                autoplay: 1,
                controls: 0,
                disablekb: 1,
                enablejsapi: 1,
                fs: 0,
                iv_load_policy: 3,
                modestbranding: 1,
                playsinline: 1,
                rel: 0,
                origin: window.location.origin,
              },
              events: {
                onReady: () => {
                  window.clearTimeout(readyTimeout);
                  this.directReady = true;
                  try {
                    this.directPlayer?.setVolume(this.volumePercent);
                    this.directPlayer?.setPlaybackRate(this.playbackRate);
                  } catch {
                    // ignore
                  }
                  if (this.directPlayer) resolve(this.directPlayer);
                },
                onStateChange: (ev) => {
                  this.playerState = ev.data;
                  if (ev.data === YT_ENDED && !this.suppressEnded) {
                    this.endedCb?.();
                  }
                  this.stateCb?.();
                },
                onError: (ev) => {
                  this.emitErrorOnce(ev.data);
                },
              },
            });
          })
      )
      .catch((err) => {
        this.directInitPromise = null;
        throw err;
      });

    return this.directInitPromise;
  }

  async playVideo(videoId: string): Promise<void> {
    const cleanId = videoId.trim();
    if (!cleanId) throw new Error("video_id de YouTube vacío.");
    this.suppressEnded = true;
    this.activeVideoId = cleanId;
    this.errorEmittedForId = null;
    this.currentTimeMs = 0;
    this.durationMs = 0;
    this.playerState = YT_BUFFERING;

    if (this.mediaPort > 0) {
      await this.ensureIframe();
      this.sendIframeCmd({ action: "volume", value: this.volumePercent });
      this.sendIframeCmd({ action: "rate", value: this.playbackRate });
      this.sendIframeCmd({ action: "load", videoId: cleanId });
    } else {
      const player = await this.ensureDirectPlayer();
      player.setVolume(this.volumePercent);
      player.setPlaybackRate(this.playbackRate);
      player.loadVideoById(cleanId);
      player.playVideo();
    }

    window.setTimeout(() => {
      this.suppressEnded = false;
    }, 350);
    this.stateCb?.();
  }

  togglePlay() {
    if (!this.activeVideoId) return;
    if (this.mediaPort > 0 && this.iframeReady) {
      this.sendIframeCmd({ action: this.isPlaying() ? "pause" : "play" });
      return;
    }
    if (!this.directPlayer || !this.directReady) return;
    if (this.isPlaying()) {
      this.directPlayer.pauseVideo();
    } else {
      this.directPlayer.playVideo();
    }
  }

  pause() {
    this.activeVideoId = null;
    if (this.mediaPort > 0 && this.iframeReady) {
      this.sendIframeCmd({ action: "pause" });
    }
    if (this.directPlayer && this.directReady) {
      try {
        this.directPlayer.pauseVideo();
      } catch {
        // ignore
      }
    }
    this.playerState = YT_PAUSED;
  }

  stop() {
    this.activeVideoId = null;
    this.suppressEnded = true;
    if (this.mediaPort > 0 && this.iframeReady) {
      this.sendIframeCmd({ action: "stop" });
    }
    if (this.directPlayer && this.directReady) {
      try {
        this.directPlayer.stopVideo();
      } catch {
        // ignore
      }
    }
    window.setTimeout(() => {
      this.suppressEnded = false;
    }, 200);
    this.playerState = -1;
  }

  seek(ms: number) {
    if (!this.activeVideoId) return;
    const sec = Math.max(0, ms / 1000);
    this.currentTimeMs = Math.max(0, Math.floor(ms));
    if (this.mediaPort > 0 && this.iframeReady) {
      this.sendIframeCmd({ action: "seek", seconds: sec });
      return;
    }
    if (this.directPlayer && this.directReady) {
      this.directPlayer.seekTo(sec, true);
    }
  }

  setVolume(percent: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    this.volumePercent = clamped;
    if (this.mediaPort > 0 && this.iframeReady) {
      this.sendIframeCmd({ action: "volume", value: clamped });
    }
    if (this.directPlayer && this.directReady) {
      try {
        this.directPlayer.setVolume(clamped);
      } catch {
        // ignore
      }
    }
  }

  setPlaybackRate(rate: number) {
    const clamped = Math.max(0.5, Math.min(2.0, rate));
    this.playbackRate = clamped;
    if (this.mediaPort > 0 && this.iframeReady) {
      this.sendIframeCmd({ action: "rate", value: clamped });
    }
    if (this.directPlayer && this.directReady) {
      try {
        this.directPlayer.setPlaybackRate(clamped);
      } catch {
        // ignore
      }
    }
  }

  isActive(): boolean {
    return this.activeVideoId !== null;
  }

  isPlaying(): boolean {
    if (!this.activeVideoId) return false;
    if (this.mediaPort > 0 && this.iframeReady) {
      return this.playerState === YT_PLAYING || this.playerState === YT_BUFFERING;
    }
    if (!this.directPlayer || !this.directReady) return false;
    const st = this.directPlayer.getPlayerState?.() ?? this.playerState;
    return st === YT_PLAYING || st === YT_BUFFERING;
  }

  getProgressMs(): number {
    if (!this.activeVideoId) return 0;
    if (this.mediaPort > 0 && this.iframeReady) {
      return this.currentTimeMs;
    }
    if (!this.directPlayer || !this.directReady) return 0;
    const sec = this.directPlayer.getCurrentTime?.() ?? 0;
    return Number.isFinite(sec) && sec > 0 ? Math.floor(sec * 1000) : 0;
  }

  getDurationMs(): number {
    if (!this.activeVideoId) return 0;
    if (this.mediaPort > 0 && this.iframeReady) {
      return this.durationMs;
    }
    if (!this.directPlayer || !this.directReady) return 0;
    const sec = this.directPlayer.getDuration?.() ?? 0;
    return Number.isFinite(sec) && sec > 0 ? Math.floor(sec * 1000) : 0;
  }

  onEnded(cb: () => void) {
    this.endedCb = cb;
  }

  onStateChange(cb: (() => void) | null) {
    this.stateCb = cb;
  }

  onError(cb: ((code: number) => void) | null) {
    this.errorCb = cb;
  }
}

export const ytmPlayer = new YouTubeMusicPlayer();
