import { clamp } from '../utils/Helpers.js';

/**
 * All sound is synthesised with the Web Audio API, so there are no audio files to load.
 * Nothing plays until unlock() is called from a user gesture (browser autoplay rules).
 */
export class AudioManager {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.muted = false;
    this.engineOn = false;
    this.musicOn = false;
    this._musicTimer = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.sfx = ctx.createGain();
    this.music = ctx.createGain();
    this.sfx.connect(this.master);
    this.music.connect(this.master);
    this.master.connect(ctx.destination);

    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this._buildEngine();
    this.applySettings();
    if (this._wantMusic) this.startMusic();
  }

  applySettings() {
    if (!this.ctx) return;
    const s = this.settings;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : clamp(s.volume, 0, 1), t, 0.03);
    this.sfx.gain.setTargetAtTime(s.sfx ? 1 : 0, t, 0.03);
    this.music.gain.setTargetAtTime(clamp(s.music, 0, 1) * 0.5, t, 0.03);
  }

  setMuted(m) {
    this.muted = m;
    this.applySettings();
  }

  // --- engine and tyres (continuous) --------------------------------------

  _buildEngine() {
    const ctx = this.ctx;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 600;
    this.engFilter.Q.value = 2;
    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'square';
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    this.osc1.connect(this.engFilter);
    this.osc2.connect(g2).connect(this.engFilter);
    this.engFilter.connect(this.engGain).connect(this.sfx);
    this.osc1.start();
    this.osc2.start();

    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    const skidSrc = ctx.createBufferSource();
    skidSrc.buffer = this.noise;
    skidSrc.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 3.5;
    skidSrc.connect(bp).connect(this.skidGain).connect(this.sfx);
    skidSrc.start();
  }

  setEngine(on) {
    this.engineOn = on;
    if (!on && this.ctx) {
      const t = this.ctx.currentTime;
      this.engGain.gain.setTargetAtTime(0, t, 0.08);
      this.skidGain.gain.setTargetAtTime(0, t, 0.05);
    }
  }

  /** speed 0..1 of top speed, throttle 0..1, skid 0..1 */
  updateEngine(speed, throttle, boosting, skid, braking) {
    if (!this.ctx || !this.engineOn) return;
    const t = this.ctx.currentTime;
    // Seven fake gears: revs climb through each gear, then drop on the upshift.
    const g = clamp(speed, 0, 1.25) * 7;
    const gear = Math.min(6, Math.floor(g));
    const frac = g - gear;
    const rpm = 0.34 + 0.66 * (gear === 0 ? frac : 0.35 + 0.65 * frac);
    const f = 48 + rpm * 190 + (boosting ? 26 : 0);
    this.osc1.frequency.setTargetAtTime(f, t, 0.035);
    this.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.035);
    this.engFilter.frequency.setTargetAtTime(380 + throttle * 1500 + rpm * 700, t, 0.05);
    this.engGain.gain.setTargetAtTime(0.05 + throttle * 0.1 + (boosting ? 0.04 : 0), t, 0.06);
    const squeal = Math.max(skid, braking ? 0.35 * speed : 0);
    this.skidGain.gain.setTargetAtTime(clamp(squeal, 0, 1) * 0.16, t, 0.05);
  }

  // --- one-shots ----------------------------------------------------------

  _tone(freq, dur, type = 'sine', gain = 0.2, when = 0, slideTo = null, dest = null) {
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest || this.sfx);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  _noiseBurst(dur, freq, q, gain, when = 0, type = 'bandpass', dest = null) {
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest || this.sfx);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  play(name, strength = 1) {
    if (!this.ctx) return;
    switch (name) {
      case 'click':
        this._tone(660, 0.06, 'triangle', 0.08);
        break;
      case 'light': // each red light of the start sequence
        this._tone(440, 0.22, 'square', 0.14);
        break;
      case 'go':
        this._tone(880, 0.6, 'square', 0.16);
        this._tone(1320, 0.6, 'sine', 0.08);
        break;
      case 'crash': {
        const s = clamp(strength, 0.2, 1);
        this._noiseBurst(0.28, 900, 0.8, 0.5 * s, 0, 'lowpass');
        this._tone(110, 0.2, 'sine', 0.4 * s, 0, 40);
        break;
      }
      case 'boost':
        this._noiseBurst(0.7, 1400, 1.2, 0.22);
        this._tone(180, 0.6, 'sawtooth', 0.09, 0, 720);
        break;
      case 'lap':
        this._tone(784, 0.1, 'triangle', 0.14);
        this._tone(1175, 0.16, 'triangle', 0.14, 0.1);
        break;
      case 'finish':
        [523, 659, 784, 1047].forEach((f, i) => this._tone(f, 0.22, 'triangle', 0.16, i * 0.11));
        break;
      case 'victory':
        [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this._tone(f, i === 6 ? 0.7 : 0.2, 'square', 0.11, i * 0.15));
        [262, 330, 392].forEach((f) => this._tone(f, 1.2, 'sawtooth', 0.05, 0.9));
        break;
      default:
    }
  }

  // --- music --------------------------------------------------------------

  startMusic() {
    this._wantMusic = true;
    if (!this.ctx || this.musicOn) return;
    this.musicOn = true;
    const ctx = this.ctx;
    const bpm = 126;
    const step = 60 / bpm / 4; // sixteenth notes
    let next = ctx.currentTime + 0.1;
    let i = 0;
    // A driving minor-key loop: bass on the off-beats, a simple arpeggio on top.
    const roots = [55, 55, 43.65, 49];
    const arp = [0, 7, 12, 7, 15, 12, 7, 12];
    const schedule = () => {
      if (!this.musicOn) return;
      while (next < ctx.currentTime + 0.25) {
        const bar = Math.floor(i / 16) % 4;
        const pos = i % 16;
        const root = roots[bar];
        const when = next - ctx.currentTime;
        if (pos % 4 === 0) this._noiseBurst(0.12, 90, 1, 0.5, when, 'lowpass', this.music);
        if (pos % 4 === 2) this._noiseBurst(0.04, 7000, 1, 0.12, when, 'highpass', this.music);
        if (pos % 2 === 0) this._tone(root * 2, step * 1.6, 'sawtooth', 0.11, when, null, this.music);
        if (pos % 2 === 1 || bar === 3) {
          const semi = arp[(i >> 1) % arp.length];
          this._tone(root * 8 * 2 ** (semi / 12), step * 0.9, 'square', 0.035, when, null, this.music);
        }
        next += step;
        i++;
      }
    };
    schedule();
    this._musicTimer = setInterval(schedule, 80);
  }

  stopMusic() {
    this._wantMusic = false;
    this.musicOn = false;
    clearInterval(this._musicTimer);
  }
}
