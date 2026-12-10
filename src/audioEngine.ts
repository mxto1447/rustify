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
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private eqEnabled = false;
  private bands = new Array(10).fill(0);

  constructor() {
    this.audio = new Audio();
    this.audio.crossOrigin = "anonymous";
    this.audio.preload = "metadata";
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

    prev.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
  }

  async playUrl(url: string) {
    this.ensureContext();
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
    this.audio.src = url;
    await this.audio.play();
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
    this.audio.pause();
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
    this.audio.onended = cb;
  }

  /**
   * Returns 36 normalized bar amplitudes [0..1].
   * Uses real Web Audio FFT when playing local audio, or soft harmonic animation when mirroring Spotify desktop.
   */
  sampleSpectrum(barCount: number, isExternalPlaying: boolean, nowSec: number): number[] {
    if (this.analyser && this.freqData && this.isPlaying()) {
      this.analyser.getByteFrequencyData(this.freqData);
      const out: number[] = [];
      const bins = this.freqData.length;
      for (let i = 0; i < barCount; i++) {
        const idx = Math.min(bins - 1, Math.floor((i / barCount) * (bins * 0.78)));
        out.push(this.freqData[idx] / 255);
      }
      return out;
    }

    const out: number[] = [];
    for (let i = 0; i < barCount; i++) {
      if (!isExternalPlaying) {
        out.push(0.06);
        continue;
      }
      const norm = i / barCount;
      const envelope = Math.sin(norm * Math.PI);
      const wave1 = Math.sin(nowSec * 3.1 + i * 0.42) * 0.5 + 0.5;
      const wave2 = Math.cos(nowSec * 5.2 - i * 0.27) * 0.5 + 0.5;
      const pulse = Math.sin(nowSec * 1.9 + i * 0.14) * 0.5 + 0.5;
      const val = (0.14 + (wave1 * 0.45 + wave2 * 0.35 + pulse * 0.2) * 0.72) * (0.35 + envelope * 0.65);
      out.push(Math.min(0.95, Math.max(0.08, val)));
    }
    return out;
  }
}

export const audioEngine = new LocalAudioEngine();
