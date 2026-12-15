export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Bass Boost": [6, 5, 4, 2, 0, 0, 0, 1, 2, 2],
  "Warm Glass": [3, 2.5, 1.5, 0.5, -0.5, 0, 1, 2, 2.5, 1.5],
  "Vocal Clarity": [-2, -1, 0, 2, 3.5, 4, 3, 1.5, 0, -1],
  Electronic: [5, 4, 1.5, 0, -1.5, 1, 2.5, 4, 5, 4],
  "Late Night": [-3, -1, 1, 2, 1.5, 1, 0.5, -1, -2, -3],
};

class LocalAudioEngine {
  private decks: [HTMLAudioElement, HTMLAudioElement];
  private activeDeck: 0 | 1 = 0;
  private ctx: AudioContext | null = null;
  private deckSources: [MediaElementAudioSourceNode | null, MediaElementAudioSourceNode | null] = [
    null,
    null,
  ];
  private deckGains: [GainNode | null, GainNode | null] = [null, null];
  private mixBus: GainNode | null = null;
  private bassFilter: BiquadFilterNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private compressor: DynamicsCompressorNode | null = null;
  private makeupGain: GainNode | null = null;
  private preamp: GainNode | null = null;
  private panner: StereoPannerNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private spectrumBuf = new Float32Array(64);

  private eqEnabled = false;
  private bands = new Array(10).fill(0);
  private preampDb = 0;
  private bassBoostDb = 0;
  private stereoPan = 0;
  private normalizeEnabled = false;
  private crossfadeSecs = 0;
  private playbackRate = 1;
  private volumeNorm = 0.8;

  private loopA: number | null = null;
  private loopB: number | null = null;
  private loopTimer: number | null = null;

  private stateListener: (() => void) | null = null;
  private endedListener: (() => void) | null = null;
  private nearEndListener: (() => void) | null = null;
  private nearEndTriggeredDeckUrl = "";
  private fadePauseTimer: number | null = null;
  private playSeq = 0;

  constructor() {
    this.decks = [this.createDeck(0), this.createDeck(1)];
  }

  private createDeck(index: 0 | 1): HTMLAudioElement {
    const el = new Audio();
    el.crossOrigin = "anonymous";
    el.preload = "metadata";
    el.volume = this.volumeNorm;

    el.addEventListener("play", () => {
      if (index === this.activeDeck) this.stateListener?.();
    });
    el.addEventListener("pause", () => {
      if (index === this.activeDeck) {
        const other = index === 0 ? 1 : 0;
        if (this.ctx && this.ctx.state === "running" && this.decks[other].paused) {
          void this.ctx.suspend().catch(() => {});
        }
        this.stateListener?.();
      }
    });
    el.addEventListener("loadedmetadata", () => {
      if (index === this.activeDeck) this.stateListener?.();
    });
    el.addEventListener("timeupdate", () => {
      if (index !== this.activeDeck) return;
      this.checkLoopBoundary();
      this.checkNearEnd();
    });
    el.addEventListener("ended", () => {
      if (index !== this.activeDeck) return;
      const other = index === 0 ? 1 : 0;
      if (this.ctx && this.ctx.state === "running" && this.decks[other].paused) {
        void this.ctx.suspend().catch(() => {});
      }
      this.endedListener?.();
    });
    return el;
  }

  private get audio(): HTMLAudioElement {
    return this.decks[this.activeDeck];
  }

  private ensureContext() {
    if (this.ctx) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();
    this.mixBus = this.ctx.createGain();
    this.mixBus.gain.value = 1;

    for (const idx of [0, 1] as const) {
      const src = this.ctx.createMediaElementSource(this.decks[idx]);
      const gain = this.ctx.createGain();
      gain.gain.value = idx === this.activeDeck ? 1 : 0;
      src.connect(gain);
      gain.connect(this.mixBus);
      this.deckSources[idx] = src;
      this.deckGains[idx] = gain;
    }

    this.bassFilter = this.ctx.createBiquadFilter();
    this.bassFilter.type = "lowshelf";
    this.bassFilter.frequency.value = 85;
    this.bassFilter.gain.value = this.bassBoostDb;
    this.mixBus.connect(this.bassFilter);

    let prev: AudioNode = this.bassFilter;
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

    this.compressor = this.ctx.createDynamicsCompressor();
    this.makeupGain = this.ctx.createGain();
    this.applyNormalizationParams();
    prev.connect(this.compressor);
    this.compressor.connect(this.makeupGain);

    this.preamp = this.ctx.createGain();
    this.preamp.gain.value = Math.pow(10, this.preampDb / 20);
    this.makeupGain.connect(this.preamp);

    this.panner = this.ctx.createStereoPanner();
    this.panner.pan.value = this.stereoPan;
    this.preamp.connect(this.panner);

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.82;
    this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.panner.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
  }

  private applyNormalizationParams() {
    if (!this.compressor || !this.makeupGain) return;
    if (this.normalizeEnabled) {
      this.compressor.threshold.value = -18;
      this.compressor.knee.value = 24;
      this.compressor.ratio.value = 4.5;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.25;
      this.makeupGain.gain.value = Math.pow(10, 2.5 / 20);
    } else {
      this.compressor.threshold.value = 0;
      this.compressor.knee.value = 0;
      this.compressor.ratio.value = 1;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.25;
      this.makeupGain.gain.value = 1;
    }
  }

  private checkLoopBoundary() {
    if (this.loopA === null || this.loopB === null || this.loopB <= this.loopA) return;
    const curMs = this.getProgressMs();
    if (curMs >= this.loopB) {
      this.seek(this.loopA);
    }
  }

  private checkNearEnd() {
    if (this.crossfadeSecs < 0.4 || !this.nearEndListener) return;
    const el = this.audio;
    if (!el.src || el.paused) return;
    const durMs = this.getDurationMs();
    const curMs = this.getProgressMs();
    if (durMs <= (this.crossfadeSecs + 2) * 1000) return;
    const remainingMs = durMs - curMs;
    if (remainingMs <= this.crossfadeSecs * 1000 && this.nearEndTriggeredDeckUrl !== el.src) {
      this.nearEndTriggeredDeckUrl = el.src;
      this.nearEndListener();
    }
  }

  async playUrl(url: string) {
    const seq = ++this.playSeq;
    this.ensureContext();
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume();
    }

    this.clearLoopSegment();
    this.nearEndTriggeredDeckUrl = "";

    const shouldCrossfade =
      this.crossfadeSecs >= 0.5 &&
      this.isPlaying() &&
      Boolean(this.audio.src) &&
      this.audio.src !== url;

    if (this.fadePauseTimer !== null) {
      window.clearTimeout(this.fadePauseTimer);
      this.fadePauseTimer = null;
    }

    if (shouldCrossfade && this.ctx && this.deckGains[0] && this.deckGains[1]) {
      const outgoingIdx = this.activeDeck;
      const incomingIdx: 0 | 1 = outgoingIdx === 0 ? 1 : 0;
      const outgoingEl = this.decks[outgoingIdx];
      const incomingEl = this.decks[incomingIdx];
      const outGain = this.deckGains[outgoingIdx]!;
      const inGain = this.deckGains[incomingIdx]!;

      this.activeDeck = incomingIdx;
      const now = this.ctx.currentTime;
      const dur = this.crossfadeSecs;

      outGain.gain.cancelScheduledValues(now);
      outGain.gain.setValueAtTime(outGain.gain.value || 1, now);
      outGain.gain.linearRampToValueAtTime(0, now + dur);

      inGain.gain.cancelScheduledValues(now);
      inGain.gain.setValueAtTime(0.001, now);
      inGain.gain.linearRampToValueAtTime(1, now + dur);

      incomingEl.pause();
      incomingEl.src = url;
      incomingEl.volume = this.volumeNorm;
      incomingEl.playbackRate = this.playbackRate;
      incomingEl.load();

      this.fadePauseTimer = window.setTimeout(() => {
        if (this.activeDeck !== outgoingIdx) {
          outgoingEl.pause();
        }
      }, Math.round(dur * 1000) + 120);

      try {
        await incomingEl.play();
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" && seq !== this.playSeq) {
          return;
        }
        throw err;
      }
      return;
    }

    // Standard immediate playback
    const otherIdx: 0 | 1 = this.activeDeck === 0 ? 1 : 0;
    this.decks[otherIdx].pause();
    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.deckGains[this.activeDeck]?.gain.cancelScheduledValues(now);
      this.deckGains[this.activeDeck]?.gain.setValueAtTime(1, now);
      this.deckGains[otherIdx]?.gain.cancelScheduledValues(now);
      this.deckGains[otherIdx]?.gain.setValueAtTime(0, now);
    }

    this.audio.pause();
    this.audio.src = url;
    this.audio.volume = this.volumeNorm;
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
    for (const el of this.decks) {
      if (!el.paused) el.pause();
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
    this.volumeNorm = Math.max(0, Math.min(1, percent / 100));
    this.decks[0].volume = this.volumeNorm;
    this.decks[1].volume = this.volumeNorm;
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

  setBassBoostDb(db: number) {
    this.bassBoostDb = Math.max(0, Math.min(12, db));
    if (this.bassFilter) {
      this.bassFilter.gain.value = this.bassBoostDb;
    }
  }

  getBassBoostDb(): number {
    return this.bassBoostDb;
  }

  setStereoPan(pan: number) {
    this.stereoPan = Math.max(-1, Math.min(1, pan));
    if (this.panner) {
      this.panner.pan.value = this.stereoPan;
    }
  }

  getStereoPan(): number {
    return this.stereoPan;
  }

  setNormalizeVolume(enabled: boolean) {
    this.normalizeEnabled = enabled;
    this.applyNormalizationParams();
  }

  getNormalizeVolume(): boolean {
    return this.normalizeEnabled;
  }

  setCrossfadeSecs(sec: number) {
    this.crossfadeSecs = Math.max(0, Math.min(12, sec));
  }

  getCrossfadeSecs(): number {
    return this.crossfadeSecs;
  }

  setLoopSegment(aMs: number | null, bMs: number | null) {
    this.loopA = aMs;
    this.loopB = bMs;
    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (aMs !== null && bMs !== null && bMs > aMs) {
      this.loopTimer = window.setInterval(() => this.checkLoopBoundary(), 120);
    }
    this.stateListener?.();
  }

  getLoopSegment(): { aMs: number | null; bMs: number | null } {
    return { aMs: this.loopA, bMs: this.loopB };
  }

  clearLoopSegment() {
    this.setLoopSegment(null, null);
  }

  setPlaybackRate(rate: number) {
    this.playbackRate = Math.max(0.5, Math.min(2.0, rate));
    this.decks[0].playbackRate = this.playbackRate;
    this.decks[1].playbackRate = this.playbackRate;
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
    this.endedListener = cb;
  }

  onNearEnd(cb: (() => void) | null) {
    this.nearEndListener = cb;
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
      const val =
        (0.14 + (wave1 * 0.45 + wave2 * 0.35 + pulse * 0.2) * 0.72) *
        (0.35 + envelope * 0.65);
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
