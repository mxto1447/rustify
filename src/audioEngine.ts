export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Bass Boost": [6, 5, 4, 2, 0, 0, 0, 1, 2, 2],
  "Warm Glass": [3, 2.5, 1.5, 0.5, -0.5, 0, 1, 2, 2.5, 1.5],
  "Vocal Clarity": [-2, -1, 0, 2, 3.5, 4, 3, 1.5, 0, -1],
  "Electronic": [5, 4, 1.5, 0, -1.5, 1, 2.5, 4, 5, 4],
  "Late Night": [-3, -1, 1, 2, 1.5, 1, 0.5, -1, -2, -3],
};

class LocalAudioEngine {
  private audio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private preamp: GainNode | null = null;
  private preampDb = 0;
  private playbackRate = 1;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private spectrumBuf = new Float32Array(64);
  private eqEnabled = false;
  private bands = new Array(10).fill(0);
  private stateListener: (() => void) | null = null;
  private playSeq = 0;

  constructor() {
    this.audio = new Audio();
    this.audio.crossOrigin = "anonymous";
    this.audio.preload = "metadata";
    this.audio.addEventListener("play", () => {
      this.stateListener?.();
    });
    this.audio.addEventListener("pause", () => {
      if (this.ctx && this.ctx.state === "running") {
        void this.ctx.suspend().catch(() => {});
      }
      this.stateListener?.();
    });
    this.audio.addEventListener("loadedmetadata", () => {
      this.stateListener?.();
    });
  }

  private ensureContext() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();
    this.source = this.ctx.createMediaElementSource(this.audio);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.82;
    this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

    let prev: AudioNode = this.source;
    this.filters = EQ_FREQUENCIES.map((freq, idx) => {
      const filter = this.ctx!.createBiquadFilter();
      filter.type =
        idx === 0 ? "lowshelf" : idx === EQ_FREQUENCIES.length - 1 ? "highshelf" : "peaking";
      filter.frequency.value = freq;
      filter.Q.value = 1.2;
      filter.gain.value = this.eqEnabled ? this.bands[idx] : 0;
      prev.connect(filter);
      prev = filter;
      return filter;
    });

    this.preamp = this.ctx.createGain();
    this.preamp.gain.value = Math.pow(10, this.preampDb / 20);
    prev.connect(this.preamp);
    this.preamp.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
  }

  async playUrl(url: string) {
    const seq = ++this.playSeq;
    this.ensureContext();
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
    this.audio.pause();
    this.audio.src = url;
    this.audio.playbackRate = this.playbackRate;
    this.audio.load();
    try {
      await this.audio.play();
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError" && seq !== this.playSeq) {
        return;
      }
      throw err;
    }
  }

  async togglePlay() {
    this.ensureContext();
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
    if (this.audio.paused) {
      await this.audio.play();
    } else {
      this.audio.pause();
    }
  }

  pause() {
    this.playSeq += 1;
    if (!this.audio.paused) {
      this.audio.pause();
    }
    if (this.ctx && this.ctx.state === "running") {
      void this.ctx.suspend().catch(() => {});
    }
  }

  seek(ms: number) {
    if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
      this.audio.currentTime = Math.max(0, Math.min(this.audio.duration, ms / 1000));
    }
  }

  setVolume(percent: number) {
    this.audio.volume = Math.max(0, Math.min(1, percent / 100));
  }

  setEq(enabled: boolean, bands: number[]) {
    this.eqEnabled = enabled;
    this.bands = [...bands];
    this.filters.forEach((f, idx) => {
      f.gain.value = enabled ? (bands[idx] ?? 0) : 0;
    });
  }

  setPreampDb(db: number) {
    this.preampDb = Math.max(-12, Math.min(6, db));
    if (this.preamp) {
      this.preamp.gain.value = Math.pow(10, this.preampDb / 20);
    }
  }

  getPreampDb(): number {
    return this.preampDb;
  }

  setPlaybackRate(rate: number) {
    this.playbackRate = Math.max(0.5, Math.min(2.0, rate));
    this.audio.playbackRate = this.playbackRate;
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  isPlaying(): boolean {
    return !this.audio.paused && !this.audio.ended && !!this.audio.src;
  }

  getProgressMs(): number {
    return Math.floor((this.audio.currentTime || 0) * 1000);
  }

  getDurationMs(): number {
    return Number.isFinite(this.audio.duration) ? Math.floor(this.audio.duration * 1000) : 0;
  }

  onEnded(cb: () => void) {
    this.audio.onended = () => {
      if (this.ctx && this.ctx.state === "running") {
        void this.ctx.suspend().catch(() => {});
      }
      cb();
    };
  }

  onStateChange(cb: (() => void) | null) {
    this.stateListener = cb;
  }

  /**
   * Zero-allocation spectrum sampler writing into a reusable Float32Array.
   */
  sampleSpectrumInto(barCount: number, isExternalPlaying: boolean, nowSec: number): Float32Array {
    if (this.spectrumBuf.length < barCount) {
      this.spectrumBuf = new Float32Array(barCount);
    }
    const out = this.spectrumBuf;

    if (this.analyser && this.freqData && this.isPlaying()) {
      this.analyser.getByteFrequencyData(this.freqData);
      const bins = this.freqData.length;
      for (let i = 0; i < barCount; i++) {
        const idx = Math.min(bins - 1, Math.floor((i / barCount) * (bins * 0.78)));
        out[i] = this.freqData[idx] / 255;
      }
      return out;
    }

    if (!isExternalPlaying) {
      for (let i = 0; i < barCount; i++) {
        out[i] = 0.06;
      }
      return out;
    }

    for (let i = 0; i < barCount; i++) {
      const norm = i / barCount;
      const envelope = Math.sin(norm * Math.PI);
      const wave1 = Math.sin(nowSec * 3.1 + i * 0.42) * 0.5 + 0.5;
      const wave2 = Math.cos(nowSec * 5.2 - i * 0.27) * 0.5 + 0.5;
      const pulse = Math.sin(nowSec * 1.9 + i * 0.14) * 0.5 + 0.5;
      const val = (0.14 + (wave1 * 0.45 + wave2 * 0.35 + pulse * 0.2) * 0.72) * (0.35 + envelope * 0.65);
      out[i] = Math.min(0.95, Math.max(0.08, val));
    }
    return out;
  }

  /**
   * Returns normalized bar amplitudes [0..1].
   */
  sampleSpectrum(barCount: number, isExternalPlaying: boolean, nowSec: number): number[] {
    const view = this.sampleSpectrumInto(barCount, isExternalPlaying, nowSec);
    return Array.from(view.subarray(0, barCount));
  }
}

export const audioEngine = new LocalAudioEngine();
