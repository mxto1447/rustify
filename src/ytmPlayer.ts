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
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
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
  private player: YTPlayerInstance | null = null;
  private ready = false;
  private initPromise: Promise<YTPlayerInstance> | null = null;
  private activeVideoId: string | null = null;
  private playerState = -1;
  private volumePercent = 80;
  private playbackRate = 1;
  private endedCb: (() => void) | null = null;
  private stateCb: (() => void) | null = null;
  private errorCb: ((code: number) => void) | null = null;
  private suppressEnded = false;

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

  private ensurePlayer(): Promise<YTPlayerInstance> {
    if (this.player && this.ready) {
      return Promise.resolve(this.player);
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.ensureApiScript()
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
              host.style.width = "1px";
              host.style.height = "1px";
              host.style.opacity = "0";
              host.style.pointerEvents = "none";
              document.body.appendChild(host);
            }

            const mount = document.createElement("div");
            host.innerHTML = "";
            host.appendChild(mount);

            const readyTimeout = window.setTimeout(() => {
              this.initPromise = null;
              reject(new Error("El reproductor de YouTube no respondió a tiempo."));
            }, 15000);

            this.player = new window.YT!.Player(mount, {
              width: "1",
              height: "1",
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
                  this.ready = true;
                  try {
                    this.player?.setVolume(this.volumePercent);
                    this.player?.setPlaybackRate(this.playbackRate);
                  } catch {
                    // ignore
                  }
                  if (this.player) resolve(this.player);
                },
                onStateChange: (ev) => {
                  this.playerState = ev.data;
                  if (ev.data === YT_ENDED && !this.suppressEnded) {
                    this.endedCb?.();
                  }
                  this.stateCb?.();
                },
                onError: (ev) => {
                  this.playerState = YT_PAUSED;
                  this.errorCb?.(ev.data);
                  this.stateCb?.();
                },
              },
            });
          })
      )
      .catch((err) => {
        this.initPromise = null;
        throw err;
      });

    return this.initPromise;
  }

  async playVideo(videoId: string): Promise<void> {
    const cleanId = videoId.trim();
    if (!cleanId) throw new Error("video_id de YouTube vacío.");
    this.suppressEnded = true;
    const player = await this.ensurePlayer();
    this.activeVideoId = cleanId;
    this.playerState = YT_BUFFERING;
    player.setVolume(this.volumePercent);
    player.setPlaybackRate(this.playbackRate);
    player.loadVideoById(cleanId);
    player.playVideo();
    window.setTimeout(() => {
      this.suppressEnded = false;
    }, 350);
    this.stateCb?.();
  }

  togglePlay() {
    if (!this.player || !this.ready || !this.activeVideoId) return;
    if (this.isPlaying()) {
      this.player.pauseVideo();
    } else {
      this.player.playVideo();
    }
  }

  pause() {
    this.activeVideoId = null;
    if (!this.player || !this.ready) return;
    try {
      this.player.pauseVideo();
    } catch {
      // ignore
    }
    this.playerState = YT_PAUSED;
  }

  stop() {
    this.activeVideoId = null;
    if (!this.player || !this.ready) return;
    try {
      this.suppressEnded = true;
      this.player.stopVideo();
    } catch {
      // ignore
    } finally {
      window.setTimeout(() => {
        this.suppressEnded = false;
      }, 200);
    }
    this.playerState = -1;
  }

  seek(ms: number) {
    if (!this.player || !this.ready || !this.activeVideoId) return;
    const sec = Math.max(0, ms / 1000);
    this.player.seekTo(sec, true);
  }

  setVolume(percent: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    this.volumePercent = clamped;
    if (this.player && this.ready) {
      try {
        this.player.setVolume(clamped);
      } catch {
        // ignore
      }
    }
  }

  setPlaybackRate(rate: number) {
    const clamped = Math.max(0.5, Math.min(2.0, rate));
    this.playbackRate = clamped;
    if (this.player && this.ready) {
      try {
        this.player.setPlaybackRate(clamped);
      } catch {
        // ignore
      }
    }
  }

  isActive(): boolean {
    return this.activeVideoId !== null;
  }

  isPlaying(): boolean {
    if (!this.player || !this.ready || !this.activeVideoId) return false;
    const st = this.player.getPlayerState?.() ?? this.playerState;
    return st === YT_PLAYING || st === YT_BUFFERING;
  }

  getProgressMs(): number {
    if (!this.player || !this.ready || !this.activeVideoId) return 0;
    const sec = this.player.getCurrentTime?.() ?? 0;
    return Number.isFinite(sec) && sec > 0 ? Math.floor(sec * 1000) : 0;
  }

  getDurationMs(): number {
    if (!this.player || !this.ready || !this.activeVideoId) return 0;
    const sec = this.player.getDuration?.() ?? 0;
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
