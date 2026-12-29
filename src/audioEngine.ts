import type { ParametricBand, SponsorBlockSegment } from "./types";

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
  private parametricEntry: GainNode | null = null;
  private parametricNodes: BiquadFilterNode[] = [];
  private compressor: DynamicsCompressorNode | null = null;
  private makeupGain: GainNode | null = null;
  private preamp: GainNode | null = null;
  private panner: StereoPannerNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private spectrumBuf = new Float32Array(64);

  private eqEnabled = false;
  private bands = new Array(10).fill(0);
  private parametricEnabled = false;
  private parametricBands: ParametricBand[] = [];
  private outputDeviceId = "";
  private preampDb = 0;
  private bassBoostDb = 0;
  private stereoPan = 0;
  private normalizeEnabled = false;
  private crossfadeSecs = 0;
  private playbackRate = 1;
  private preservePitch = true;
  private skipSilence = false;
  private silenceAccumTicks = 0;
  private timeBuf: Uint8Array<ArrayBuffer> | null = null;
  private sponsorSegments: SponsorBlockSegment[] = [];
  private skippedSponsorKeys = new Set<string>();
  private sponsorSkipListener: ((seg: SponsorBlockSegment) => void) | null = null;
  private volumeNorm = 0.8;

  private loopA: number | null = null;
  private loopB: number | null = null;
  private loopTimer: number | null = null;

  private stateListener: (() => void) | null = null;
  private endedListener: (() => void) | null = null;
  private nearEndListener: (() => void) | null = null;
  private nearEndTriggeredDeckUrl = "";
  private fadePauseTimer: number | null = null;
  private idleSuspendTimer: number | null = null;
  private buffering = false;
  private preloadedUrl = "";
  private playSeq = 0;

  constructor() {
    this.decks = [this.createDeck(0), this.createDeck(1)];
  }

  private cancelIdleSuspend() {
    if (this.idleSuspendTimer !== null) {
      window.clearTimeout(this.idleSuspendTimer);
      this.idleSuspendTimer = null;
    }
  }

  private scheduleIdleSuspend() {
    this.cancelIdleSuspend();
    this.idleSuspendTimer = window.setTimeout(() => {
      this.idleSuspendTimer = null;
      if (
        !this.buffering &&
        this.ctx &&
        this.ctx.state === "running" &&
        this.decks[0].paused &&
        this.decks[1].paused
      ) {
        void this.ctx.suspend().catch(() => {});
      }
    }, 5000);
  }

  private ensureContextRunning() {
    this.cancelIdleSuspend();
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
  }

  private createDeck(index: 0 | 1): HTMLAudioElement {
    const el = new Audio();
    el.crossOrigin = "anonymous";
    el.preload = "auto";
    el.volume = this.volumeNorm;

    el.addEventListener("loadstart", () => {
      if (index === this.activeDeck && el.src) {
        this.buffering = true;
        this.stateListener?.();
      }
    });
    el.addEventListener("waiting", () => {
      if (index === this.activeDeck) {
        this.buffering = true;
        this.stateListener?.();
      }
    });
    el.addEventListener("canplay", () => {
      if (index === this.activeDeck && this.buffering) {
        this.buffering = false;
        this.stateListener?.();
      }
    });
    el.addEventListener("playing", () => {
      if (index === this.activeDeck) {
        this.ensureContextRunning();
        this.buffering = false;
        this.stateListener?.();
      }
    });
    el.addEventListener("play", () => {
      if (index === this.activeDeck) {
        this.ensureContextRunning();
        this.stateListener?.();
      }
    });
    el.addEventListener("pause", () => {
      if (index === this.activeDeck) {
        if (!this.buffering) {
          this.scheduleIdleSuspend();
        }
        this.stateListener?.();
      }
    });
    el.addEventListener("error", () => {
      if (index === this.activeDeck) {
        this.buffering = false;
        this.stateListener?.();
      }
    });
    el.addEventListener("loadedmetadata", () => {
      if (index === this.activeDeck) this.stateListener?.();
    });
    el.addEventListener("timeupdate", () => {
      if (index !== this.activeDeck) return;
      this.checkLoopBoundary();
      this.checkSponsorBlock();
      this.checkTrailingSilence();
      this.checkNearEnd();
    });
    el.addEventListener("ended", () => {
      if (index !== this.activeDeck) return;
      this.buffering = false;
      this.scheduleIdleSuspend();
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

    this.parametricEntry = this.ctx.createGain();
    this.parametricEntry.gain.value = 1;
    prev.connect(this.parametricEntry);

    this.compressor = this.ctx.createDynamicsCompressor();
    this.makeupGain = this.ctx.createGain();
    this.applyNormalizationParams();
    this.rebuildParametricChain();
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

  /**
   * Warm the standby deck with the upcoming track URL for near-instant gapless transitions.
   */
  preloadUrl(url: string) {
    if (!url || this.preloadedUrl === url) return;
    if (this.fadePauseTimer !== null) return;
    const otherIdx: 0 | 1 = this.activeDeck === 0 ? 1 : 0;
    const standby = this.decks[otherIdx];
    if (!standby.paused || standby.src === url) {
      this.preloadedUrl = url;
      return;
    }
    this.preloadedUrl = url;
    standby.src = url;
    standby.preload = "auto";
    standby.load();
  }

  isBuffering(): boolean {
    return this.buffering;
  }

  async playUrl(url: string) {
    const seq = ++this.playSeq;
    this.cancelIdleSuspend();
    this.ensureContext();
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }

    this.clearLoopSegment();
    this.nearEndTriggeredDeckUrl = "";
    this.buffering = true;
    this.stateListener?.();

    const shouldCrossfade =
      this.crossfadeSecs >= 0.5 &&
      this.isPlaying() &&
      Boolean(this.audio.src) &&
      this.audio.src !== url;

    if (this.fadePauseTimer !== null) {
      window.clearTimeout(this.fadePauseTimer);
      this.fadePauseTimer = null;
    }

    const otherIdx: 0 | 1 = this.activeDeck === 0 ? 1 : 0;
    const standbyEl = this.decks[otherIdx];
    const standbyHasPreloaded =
      Boolean(url) &&
      this.preloadedUrl === url &&
      standbyEl.src.endsWith(url) &&
      standbyEl.readyState >= 2;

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

      if (!standbyHasPreloaded) {
        incomingEl.pause();
        incomingEl.src = url;
        incomingEl.load();
      } else {
        this.preloadedUrl = "";
        incomingEl.currentTime = 0;
      }
      incomingEl.volume = this.volumeNorm;
      incomingEl.playbackRate = this.playbackRate;

      this.fadePauseTimer = window.setTimeout(() => {
        if (this.activeDeck !== outgoingIdx) {
          outgoingEl.pause();
        }
      }, Math.round(dur * 1000) + 120);

      try {
        this.ensureContextRunning();
        await incomingEl.play();
        if (seq === this.playSeq) {
          this.buffering = false;
          this.stateListener?.();
        }
      } catch (err) {
        if (seq === this.playSeq) {
          this.buffering = false;
          this.stateListener?.();
        }
        if ((err as { name?: string })?.name === "AbortError" && seq !== this.playSeq) {
          return;
        }
        throw err;
      }
      return;
    }

    // Fast gapless deck swap if standby already preloaded this exact URL
    if (standbyHasPreloaded) {
      const prevIdx = this.activeDeck;
      const prevEl = this.decks[prevIdx];
      this.activeDeck = otherIdx;
      this.preloadedUrl = "";

      if (this.ctx) {
        const now = this.ctx.currentTime;
        this.deckGains[otherIdx]?.gain.cancelScheduledValues(now);
        this.deckGains[otherIdx]?.gain.setValueAtTime(1, now);
        this.deckGains[prevIdx]?.gain.cancelScheduledValues(now);
        this.deckGains[prevIdx]?.gain.setValueAtTime(0, now);
      }

      prevEl.pause();
      standbyEl.currentTime = 0;
      standbyEl.volume = this.volumeNorm;
      standbyEl.playbackRate = this.playbackRate;
      try {
        this.ensureContextRunning();
        await standbyEl.play();
        if (seq === this.playSeq) {
          this.buffering = false;
          this.stateListener?.();
        }
      } catch (err) {
        if (seq === this.playSeq) {
          this.buffering = false;
          this.stateListener?.();
        }
        if ((err as { name?: string })?.name === "AbortError" && seq !== this.playSeq) {
          return;
        }
        throw err;
      }
      return;
    }

    // Standard immediate playback on active deck
    standbyEl.pause();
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
      this.ensureContextRunning();
      if (this.ctx && this.ctx.state === "suspended") {
        await this.ctx.resume().catch(() => {});
      }
      await this.audio.play();
      if (seq === this.playSeq) {
        this.buffering = false;
        this.stateListener?.();
      }
    } catch (err) {
      if (seq === this.playSeq) {
        this.buffering = false;
        this.stateListener?.();
      }
      if ((err as { name?: string })?.name === "AbortError" && seq !== this.playSeq) {
        return;
      }
      throw err;
    }
  }

  async togglePlay() {
    this.cancelIdleSuspend();
    this.ensureContext();
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }
    if (this.audio.paused) {
      await this.audio.play();
    } else {
      this.audio.pause();
    }
  }

  pause() {
    this.playSeq += 1;
    this.buffering = false;
    for (const el of this.decks) {
      if (!el.paused) el.pause();
    }
    this.scheduleIdleSuspend();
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

  private rebuildParametricChain() {
    if (!this.ctx || !this.parametricEntry || !this.compressor) return;
    try {
      this.parametricEntry.disconnect();
    } catch {
      // ignore
    }
    for (const node of this.parametricNodes) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.parametricNodes = [];

    let prev: AudioNode = this.parametricEntry;
    if (this.parametricEnabled) {
      for (const band of this.parametricBands) {
        if (!band.enabled) continue;
        const node = this.ctx.createBiquadFilter();
        node.type = band.filter_type || "peaking";
        node.frequency.value = Math.max(20, Math.min(20000, band.frequency || 1000));
        node.Q.value = Math.max(0.2, Math.min(18, band.q || 1.2));
        node.gain.value = Math.max(-15, Math.min(15, band.gain || 0));
        prev.connect(node);
        prev = node;
        this.parametricNodes.push(node);
      }
    }
    prev.connect(this.compressor);
  }

  setParametricEq(enabled: boolean, bands: ParametricBand[]) {
    this.parametricEnabled = enabled;
    this.parametricBands = bands.map((b) => ({ ...b }));
    this.rebuildParametricChain();
  }

  async setOutputDevice(sinkId: string): Promise<boolean> {
    this.outputDeviceId = sinkId;
    let ok = true;
    for (const deck of this.decks) {
      const target = deck as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof target.setSinkId === "function") {
        try {
          await target.setSinkId(sinkId);
        } catch {
          ok = false;
        }
      }
    }
    return ok;
  }

  getOutputDeviceId(): string {
    return this.outputDeviceId;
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
    this.applyPreservePitch();
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  private applyPreservePitch() {
    for (const deck of this.decks) {
      const target = deck as HTMLAudioElement & {
        preservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
        mozPreservesPitch?: boolean;
      };
      target.preservesPitch = this.preservePitch;
      target.webkitPreservesPitch = this.preservePitch;
      target.mozPreservesPitch = this.preservePitch;
    }
  }

  setPreservePitch(preserve: boolean) {
    this.preservePitch = preserve;
    this.applyPreservePitch();
  }

  getPreservePitch(): boolean {
    return this.preservePitch;
  }

  setSkipSilence(enabled: boolean) {
    this.skipSilence = enabled;
    this.silenceAccumTicks = 0;
  }

  setSponsorBlockSegments(
    segments: SponsorBlockSegment[],
    onSkip?: ((seg: SponsorBlockSegment) => void) | null
  ) {
    this.sponsorSegments = [...segments];
    this.skippedSponsorKeys.clear();
    if (onSkip !== undefined) {
      this.sponsorSkipListener = onSkip;
    }
  }

  private checkSponsorBlock() {
    if (!this.sponsorSegments.length || this.audio.paused) return;
    const t = this.audio.currentTime;
    const dur = this.audio.duration;
    if (!Number.isFinite(t) || !Number.isFinite(dur) || dur <= 0) return;

    for (const seg of this.sponsorSegments) {
      const key = `${seg.start_secs.toFixed(1)}-${seg.end_secs.toFixed(1)}`;
      if (this.skippedSponsorKeys.has(key)) continue;
      if (t >= seg.start_secs && t < seg.end_secs - 0.35) {
        this.skippedSponsorKeys.add(key);
        if (seg.end_secs >= dur - 0.75) {
          this.audio.currentTime = Math.max(0, dur - 0.15);
        } else {
          this.audio.currentTime = seg.end_secs;
        }
        this.sponsorSkipListener?.(seg);
        this.stateListener?.();
        return;
      }
    }
  }

  private checkTrailingSilence() {
    if (!this.skipSilence || this.audio.paused || !this.analyser) {
      this.silenceAccumTicks = 0;
      return;
    }
    const dur = this.audio.duration;
    const cur = this.audio.currentTime;
    if (!Number.isFinite(dur) || dur < 20) return;
    const remaining = dur - cur;
    if (remaining > 10 || remaining <= 0.4) {
      this.silenceAccumTicks = 0;
      return;
    }
    if (!this.timeBuf || this.timeBuf.length !== this.analyser.fftSize) {
      this.timeBuf = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    }
    this.analyser.getByteTimeDomainData(this.timeBuf);
    let sumSq = 0;
    for (let i = 0; i < this.timeBuf.length; i++) {
      const v = (this.timeBuf[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.timeBuf.length);
    if (rms < 0.008) {
      this.silenceAccumTicks += 1;
      if (this.silenceAccumTicks >= 5) {
        this.silenceAccumTicks = 0;
        if (this.audio.src !== this.nearEndTriggeredDeckUrl) {
          this.nearEndTriggeredDeckUrl = this.audio.src;
          if (this.nearEndListener) {
            this.nearEndListener();
          } else {
            this.audio.currentTime = Math.max(0, dur - 0.05);
          }
        }
      }
    } else {
      this.silenceAccumTicks = 0;
    }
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
