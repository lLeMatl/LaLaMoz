// Procedural WebAudio engine: zero external audio files (100% offline-safe).
// Warm desert wind + time-of-day soundscape (oasis birds by day, desert crickets at night,
// gentle campfire crackle) + optional modal medieval desert oud/pad ambience + master limiter.
export class Sfx {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  compressor: DynamicsCompressorNode | null = null;
  wind: GainNode | null = null;
  windFilter: BiquadFilterNode | null = null;
  pad: GainNode | null = null;
  vol = 0.6;
  music = true;
  private dayLevel = 0.85;
  private hasFire = true;
  private ducked = false;
  last = new Map<string, number>();
  private melodyTimer: number | null = null;
  private bioTimer: number | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private onVis: (() => void) | null = null;

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && (typeof document === 'undefined' || !document.hidden)) {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new C();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.vol;

      // Soft dynamics compressor keeps overlapping combat, horn & fire bursts warm and clip-free
      if (typeof this.ctx.createDynamicsCompressor === 'function') {
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        comp.attack.value = 0.006;
        comp.release.value = 0.16;
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
        this.compressor = comp;
      } else {
        this.master.connect(this.ctx.destination);
      }

      // Seamless cross-faded desert breeze noise buffer (eliminates loop-seam clicks!)
      const sr = this.ctx.sampleRate;
      const len = sr * 4;
      const fade = Math.floor(sr * 0.4);
      const raw = new Float32Array(len + fade);
      let b = 0;
      for (let i = 0; i < raw.length; i++) {
        b = (b + (Math.random() * 2 - 1) * 0.04) * 0.986;
        raw[i] = b * 2.8;
      }
      const buf = this.ctx.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        if (i < fade) {
          const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fade); // Hann equal-power-ish seam fold
          d[i] = raw[i] * w + raw[len + i] * (1 - w);
        } else {
          d[i] = raw[i];
        }
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = 390; f.Q.value = 0.65;
      this.windFilter = f;
      this.wind = this.ctx.createGain();
      this.wind.gain.value = this.music ? 0.16 : 0;
      src.connect(f); f.connect(this.wind); this.wind.connect(this.master);
      src.start();

      const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain();
      lfo.frequency.value = 0.07; lg.gain.value = 140;
      lfo.connect(lg); lg.connect(f.frequency); lfo.start();

      // Subtle Phrygian dominant (Hijaz desert) plucked drone ambience
      this.pad = this.ctx.createGain();
      this.pad.gain.value = this.music ? 0.05 : 0;
      const pf = this.ctx.createBiquadFilter();
      pf.type = 'lowpass'; pf.frequency.value = 680;
      this.pad.connect(pf); pf.connect(this.master);
      const drone = this.ctx.createOscillator();
      drone.type = 'triangle'; drone.frequency.value = 110; // A2
      const dg = this.ctx.createGain(); dg.gain.value = 0.35;
      drone.connect(dg); dg.connect(this.pad); drone.start();

      this.sources = [src, lfo, drone];

      // Auto-suspend when tab goes to background so mobile batteries & ears are respected
      if (typeof document !== 'undefined') {
        this.onVis = () => {
          if (!this.ctx) return;
          if (document.hidden) {
            if (this.ctx.state === 'running') void this.ctx.suspend().catch(() => {});
          } else if (this.ctx.state === 'suspended') {
            void this.ctx.resume().catch(() => {});
          }
        };
        document.addEventListener('visibilitychange', this.onVis);
      }

      // Occasional soft oud-like desert notes (Hijaz scale on A: A Bb C# D E F G)
      const scale = [220, 233.08, 277.18, 293.66, 329.63, 349.23, 392, 440];
      const pluck = () => {
        if (!this.ctx || !this.pad || !this.music || this.vol <= 0 || this.ctx.state !== 'running') return;
        const now = this.ctx.currentTime;
        const note = scale[Math.floor(Math.random() * scale.length)];
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(note, now);
        o.frequency.exponentialRampToValueAtTime(note * 0.996, now + 1.8);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.32, now + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
        o.connect(g); g.connect(this.pad);
        o.start(now); o.stop(now + 2.3);
      };
      this.melodyTimer = window.setInterval(() => {
        if (Math.random() < (this.ducked ? 0.32 : 0.65)) pluck();
      }, 2600);

      // Living time-of-day nature layer: oasis birds at daytime, desert crickets at night, hearth crackle
      this.bioTimer = window.setInterval(() => {
        if (!this.ctx || !this.master || !this.music || this.vol <= 0 || this.ctx.state !== 'running') return;
        const duck = this.ducked ? 0.38 : 1;
        if (this.dayLevel > 0.55 && Math.random() < 0.28) {
          this.playOasisBird(duck * Math.min(1, (this.dayLevel - 0.45) * 1.6));
        } else if (this.dayLevel < 0.38 && Math.random() < 0.42) {
          this.playCricket(duck * Math.min(1, (0.45 - this.dayLevel) * 2.0));
        }
        if (this.hasFire && Math.random() < (this.dayLevel < 0.45 ? 0.48 : 0.22)) {
          const crackleGain = (0.014 + Math.random() * 0.012) * duck * (this.dayLevel < 0.45 ? 1.3 : 0.75);
          this.noise(0.024 + Math.random() * 0.018, crackleGain, 2100 + Math.random() * 1900, 3.2);
        }
      }, 1700);

      this.syncAmbienceGains(0.08);
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  private playOasisBird(strength: number) {
    const base = 1850 + Math.random() * 750;
    const g = 0.014 * strength;
    this.tone(base, 0.09, 'sine', g, 320, 0);
    if (Math.random() < 0.7) this.tone(base * 1.12, 0.11, 'sine', g * 0.85, -240, 0.14);
  }

  private playCricket(strength: number) {
    const f = 3950 + Math.random() * 320;
    const g = 0.0095 * strength;
    const pulses = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < pulses; i++) {
      this.tone(f, 0.032, 'sine', g, 0, i * 0.055);
    }
  }

  private syncAmbienceGains(tau = 0.8) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const duck = this.ducked ? 0.42 : 1;
    const day = this.dayLevel;
    const windGain = this.music ? (0.095 + day * 0.07) * duck : 0;
    const padGain = this.music ? (0.042 + (1 - day) * 0.018) * duck : 0;
    if (this.wind) this.wind.gain.setTargetAtTime(windGain, now, tau);
    if (this.pad) this.pad.gain.setTargetAtTime(padGain, now, tau);
    if (this.windFilter) this.windFilter.frequency.setTargetAtTime(240 + day * 210, now, Math.max(0.25, tau));
  }

  /** Smoothly adapt desert breeze, oud warmth, birds, crickets & fire crackle to time of day & UI state. */
  setAmbience(dayLevel: number, hasFire = true, ducked = false) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(dayLevel) ? dayLevel : 0.8));
    if (
      Math.abs(clamped - this.dayLevel) < 0.025 &&
      hasFire === this.hasFire &&
      ducked === this.ducked
    ) return;
    this.dayLevel = clamped;
    this.hasFire = hasFire;
    this.ducked = ducked;
    this.syncAmbienceGains(ducked ? 0.25 : 1.1);
  }

  dispose() {
    if (this.melodyTimer !== null) { clearInterval(this.melodyTimer); this.melodyTimer = null; }
    if (this.bioTimer !== null) { clearInterval(this.bioTimer); this.bioTimer = null; }
    if (this.onVis && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVis);
      this.onVis = null;
    }
    for (const s of this.sources) {
      try { s.stop(); } catch { /* already stopped */ }
      try { s.disconnect(); } catch { /* ignore */ }
    }
    this.sources.length = 0;
    try { this.windFilter?.disconnect(); } catch { /* ignore */ }
    try { this.wind?.disconnect(); } catch { /* ignore */ }
    try { this.pad?.disconnect(); } catch { /* ignore */ }
    try { this.master?.disconnect(); } catch { /* ignore */ }
    try { this.compressor?.disconnect(); } catch { /* ignore */ }
    if (this.ctx) {
      const c = this.ctx;
      this.ctx = null;
      void c.close().catch(() => {});
    }
    this.master = null;
    this.compressor = null;
    this.wind = null;
    this.windFilter = null;
    this.pad = null;
    this.last.clear();
  }

  setVolume(v: number) {
    this.vol = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.45));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.vol, this.ctx.currentTime, 0.025);
    }
  }
  setMusic(on: boolean) {
    this.music = !!on;
    this.syncAmbienceGains(0.06);
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slide = 0, delay = 0) {
    const c = this.ctx, m = this.master;
    if (!c || !m || c.state !== 'running') return;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t0 + dur);
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(m);
    o.start(t0); o.stop(t0 + dur);
  }

  private noise(dur: number, gain: number, freq: number, q = 1) {
    const c = this.ctx, m = this.master;
    if (!c || !m || c.state !== 'running') return;
    const n = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = buf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; g.gain.value = gain;
    s.connect(f); f.connect(g); g.connect(m); s.start();
  }

  play(name: string, near = 1) {
    if (!this.ctx || this.ctx.state !== 'running' || this.vol <= 0) return;
    const now = this.ctx.currentTime, lastT = this.last.get(name) || 0;
    const gap = name === 'hit' ? 0.07 : name === 'shot' ? 0.09 : name === 'fire' ? 0.14 : 0.03;
    if (now - lastT < gap) return;
    this.last.set(name, now);
    const g = 0.2 * near;
    switch (name) {
      case 'click': this.tone(680, 0.05, 'triangle', 0.11, -120); break;
      case 'select': this.tone(740, 0.06, 'sine', 0.075, 110); this.tone(988, 0.09, 'sine', 0.055, 0, 0.035); break;
      case 'splash': this.noise(0.24, g * 1.05, 1350, 0.9); this.tone(310, 0.09, 'sine', g * 0.18, -140); break;
      case 'order': this.tone(520, 0.07, 'triangle', 0.1, 140); break;
      case 'place': this.noise(0.18, 0.34, 170); this.tone(125, 0.15, 'sine', 0.24, -60); break;
      case 'build': this.tone(587, 0.1, 'triangle', 0.09); this.tone(880, 0.16, 'triangle', 0.08, 0, 0.06); break;
      case 'coin': this.tone(1318, 0.07, 'sine', 0.11); this.tone(1760, 0.14, 'sine', 0.09, 0, 0.05); break;
      case 'hit': this.noise(0.08, g * 1.5, 2200, 2); this.tone(240 + Math.random() * 80, 0.06, 'square', g * 0.25, -110); break;
      case 'shot': this.noise(0.11, g * 0.65, 3400); this.tone(360, 0.05, 'triangle', g * 0.15, -180); break;
      case 'fire': this.noise(0.42, g * 1.5, 650, 0.7); this.tone(150, 0.22, 'sawtooth', g * 0.28, -70); break;
      case 'trap': this.noise(0.12, g * 1.6, 1500); this.tone(420, 0.09, 'sawtooth', g * 0.3, -260); break;
      case 'stone': this.tone(95, 0.24, 'sawtooth', g * 0.9, -48); break;
      case 'boom': this.noise(0.55, g * 2.1, 130, 0.8); this.tone(64, 0.48, 'sine', g * 1.4, -32); break;
      case 'die': this.tone(250, 0.19, 'sawtooth', g * 0.35, -160); break;
      case 'destroy': this.noise(0.95, 0.48, 105, 0.7); this.tone(52, 0.75, 'sine', 0.36, -24); break;
      case 'horn':
        this.tone(185, 0.95, 'sawtooth', 0.18);
        this.tone(277, 0.95, 'sawtooth', 0.11, 0, 0.05);
        this.tone(370, 0.8, 'triangle', 0.07, 0, 0.15);
        break;
      case 'warn': this.tone(290, 0.14, 'square', 0.09, -40); break;
      case 'good': this.tone(523, 0.12, 'triangle', 0.1); this.tone(659, 0.12, 'triangle', 0.09, 0, 0.07); this.tone(784, 0.22, 'triangle', 0.1, 0, 0.14); break;
      case 'victory':
        [392, 494, 587, 784].forEach((f, i) => this.tone(f, 0.55, 'triangle', 0.14, 0, i * 0.13));
        break;
      case 'defeat':
        [293, 261, 233, 196].forEach((f, i) => this.tone(f, 0.6, 'sawtooth', 0.11, -8, i * 0.18));
        break;
    }
  }
}
export const sfx = new Sfx();
