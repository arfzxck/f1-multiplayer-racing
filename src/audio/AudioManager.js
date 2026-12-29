import { clamp } from '../utils/Helpers.js';

const IDLE_RPM = 4200;
const MAX_RPM = 12500;
const SHIFT_UP = 12300;
const SHIFT_DOWN = 8200;
// Road speed (as a fraction of top speed) reached at maximum revs in each of the eight gears.
const GEAR_TOP = [0.2, 0.27, 0.36, 0.47, 0.6, 0.75, 0.92, 1.3];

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
  //
  // The engine is modelled on a high-revving turbo V6: the pitch follows engine speed
  // through eight gears (rising in each gear, dropping on the upshift), the tone is a
  // harmonically rich wave pushed through distortion and two exhaust resonances, and
  // a turbo whine, shift cuts and lift-off crackle sit on top.

  _buildEngine() {
    const ctx = this.ctx;
    const out = (this.engGain = ctx.createGain());
    out.gain.value = 0;

    // Harmonic recipe for the main voice: strong low orders, a long bright tail.
    const N = 24;
    const real = new Float32Array(N + 1);
    const imag = new Float32Array(N + 1);
    const amps = [0, 1, 0.85, 0.95, 0.5, 0.62, 0.4, 0.3, 0.34, 0.2, 0.24, 0.15, 0.18];
    for (let i = 1; i <= N; i++) imag[i] = i < amps.length ? amps[i] : 0.9 / i;
    const wave = ctx.createPeriodicWave(real, imag);

    const voice = (type, gain) => {
      const o = ctx.createOscillator();
      if (type === 'wave') o.setPeriodicWave(wave);
      else o.type = type;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g);
      o.start();
      return { o, g };
    };
    this.vMain = voice('wave', 0.55);
    this.vSub = voice('sawtooth', 0.4); // half engine order: the growl underneath
    this.vTop = voice('sawtooth', 0.16); // slightly detuned octave: the scream on top
    this.vTop.o.detune.value = 9;

    // Distortion adds the rasp of an open exhaust.
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 511.5 - 1) * 2.6;
      curve[i] = Math.tanh(x);
    }
    shaper.curve = curve;
    shaper.oversample = '2x';
    const drive = (this.engDrive = ctx.createGain());
    drive.gain.value = 0.5;
    for (const v of [this.vMain, this.vSub, this.vTop]) v.g.connect(drive);

    const peak = (freq, q, gainDb) => {
      const f = ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = freq;
      f.Q.value = q;
      f.gain.value = gainDb;
      return f;
    };
    this.res1 = peak(1150, 1.3, 9);
    this.res2 = peak(3100, 1.6, 8);
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 1200;
    this.engFilter.Q.value = 0.8;
    // A fast gain stage used for the ignition cut on gear shifts.
    this.shiftGain = ctx.createGain();
    drive.connect(shaper).connect(this.res1).connect(this.res2).connect(this.engFilter).connect(this.shiftGain).connect(out).connect(this.sfx);

    // Turbo / hybrid whine
    this.turbo = ctx.createOscillator();
    this.turbo.type = 'sine';
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turbo.connect(this.turboGain).connect(out);
    this.turbo.start();

    // Tyre squeal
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

    this.gear = 0;
    this.rpm = IDLE_RPM;
    this._lastEngineT = ctx.currentTime;
    this._wasOnThrottle = false;
    this._buildSurroundings(wave, curve);
  }

  // --- around the car: other engines, wind, kerbs, grass ---------------------

  _buildSurroundings(wave, curve) {
    const ctx = this.ctx;
    const loop = (filterType, freq, q) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.sfx);
      src.start(0, Math.random());
      return { f, g };
    };
    // Wind: a hiss that opens up with speed
    this.wind = loop('bandpass', 700, 0.6);
    // Rain: a soft, steady hiss on the bodywork, and the tyres swishing through water at speed
    this.rain = loop('highpass', 2400, 0.4);
    this.swish = loop('bandpass', 1100, 0.8);
    // Grass and gravel: a dull, bumpy roar
    this.grass = loop('lowpass', 260, 0.9);
    // Kerbs: a low rumble chopped by the passing stripes
    this.kerb = loop('lowpass', 150, 1.2);
    this.kerbChop = ctx.createOscillator();
    this.kerbChop.type = 'square';
    this.kerbChop.frequency.value = 20;
    this.kerbDepth = ctx.createGain();
    this.kerbDepth.gain.value = 0;
    this.kerbChop.connect(this.kerbDepth).connect(this.kerb.g.gain);
    this.kerbChop.start();

    // Two other engines: the nearest cars, panned left and right, with a Doppler drop as they pass
    const shaper = ctx.createWaveShaper();
    shaper.curve = curve;
    this.others = [0, 1].map(() => {
      const o = ctx.createOscillator();
      o.setPeriodicWave(wave);
      const sub = ctx.createOscillator();
      sub.type = 'sawtooth';
      const subG = ctx.createGain();
      subG.gain.value = 0.5;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2400;
      const g = ctx.createGain();
      g.gain.value = 0;
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      o.connect(lp);
      sub.connect(subG).connect(lp);
      const ws = ctx.createWaveShaper();
      ws.curve = curve;
      lp.connect(ws).connect(g);
      if (pan) g.connect(pan).connect(this.sfx);
      else g.connect(this.sfx);
      o.start();
      sub.start();
      return { o, sub, lp, g, pan };
    });
  }

  /**
   * speedN: own speed as a fraction of top speed. kerb / grass: whether the car is on them.
   * others: the nearest other cars, each { d: distance, pan: -1 left .. 1 right,
   * approach: closing speed (world units per second, negative when moving apart), speedN }.
   */
  updateSurroundings(speedN, kerb, grass, others, wet = false) {
    if (!this.ctx || !this.engineOn) return;
    const t = this.ctx.currentTime;
    const v = clamp(speedN, 0, 1.3);
    this.rain.g.gain.setTargetAtTime(wet ? 0.05 : 0, t, 0.3);
    this.swish.g.gain.setTargetAtTime(wet ? 0.09 * Math.min(1, v * 1.6) : 0, t, 0.1);
    this.wind.g.gain.setTargetAtTime(0.11 * v * v, t, 0.1);
    this.wind.f.frequency.setTargetAtTime(500 + v * 1300, t, 0.1);
    this.grass.g.gain.setTargetAtTime(grass ? 0.25 * Math.min(1, v * 2.5) : 0, t, 0.05);
    const k = kerb && v > 0.08 ? 0.22 * Math.min(1, v * 2) : 0;
    this.kerb.g.gain.setTargetAtTime(k * 0.5, t, 0.03);
    this.kerbDepth.gain.setTargetAtTime(k * 0.5, t, 0.03);
    // A stripe every 30 units of road
    this.kerbChop.frequency.setTargetAtTime(Math.max(4, (v * 610) / 30), t, 0.05);

    const C = 2900; // speed of sound in world units per second
    this.others.forEach((voice, i) => {
      const c = others[i];
      if (!c) {
        voice.g.gain.setTargetAtTime(0, t, 0.1);
        return;
      }
      const sp = clamp(c.speedN, 0, 1.3);
      let gear = 0;
      while (gear < GEAR_TOP.length - 1 && sp > GEAR_TOP[gear] * 0.97) gear++;
      const rpm = clamp(Math.max((MAX_RPM * sp) / GEAR_TOP[gear], sp > 0.02 ? 7600 : IDLE_RPM), IDLE_RPM, MAX_RPM);
      const doppler = C / (C - clamp(c.approach, -900, 900));
      const f = (rpm / 60) * 3 * doppler;
      voice.o.frequency.setTargetAtTime(f, t, 0.04);
      voice.sub.frequency.setTargetAtTime(f / 2, t, 0.04);
      const near = clamp(1 - c.d / 650, 0, 1);
      voice.g.gain.setTargetAtTime(0.06 * near * near * (0.4 + sp), t, 0.06);
      voice.lp.frequency.setTargetAtTime(900 + near * 3200, t, 0.08);
      if (voice.pan) voice.pan.pan.setTargetAtTime(clamp(c.pan, -0.9, 0.9), t, 0.05);
    });
  }

  setEngine(on) {
    this.engineOn = on;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (on) {
      this.gear = 0;
      this.rpm = IDLE_RPM;
    } else {
      this.engGain.gain.setTargetAtTime(0, t, 0.08);
      this.skidGain.gain.setTargetAtTime(0, t, 0.05);
      this.turboGain.gain.setTargetAtTime(0, t, 0.05);
      for (const n of [this.wind.g, this.grass.g, this.kerb.g, this.kerbDepth, this.rain.g, this.swish.g]) n.gain.setTargetAtTime(0, t, 0.05);
      for (const v of this.others) v.g.gain.setTargetAtTime(0, t, 0.08);
    }
  }

  /** speed as a fraction of normal top speed (boost goes above 1), throttle 0..1, skid 0..1 */
  updateEngine(speed, throttle, boosting, skid, braking) {
    if (!this.ctx || !this.engineOn) return;
    const t = this.ctx.currentTime;
    const dt = Math.min(0.1, Math.max(0, t - this._lastEngineT));
    this._lastEngineT = t;
    speed = clamp(speed, 0, 1.3);

    // Gearbox: revs are tied to road speed in the current gear.
    let rpm = (MAX_RPM * speed) / GEAR_TOP[this.gear];
    let shifted = 0;
    if (rpm > SHIFT_UP && this.gear < GEAR_TOP.length - 1) {
      this.gear++;
      shifted = 1;
    } else if (rpm < SHIFT_DOWN && this.gear > 0) {
      this.gear--;
      shifted = -1;
    }
    rpm = (MAX_RPM * speed) / GEAR_TOP[this.gear];
    // Pulling away, the clutch slips and the revs sit high; standing still, it idles.
    const floor = this.gear === 0 && throttle > 0.1 ? 7600 : IDLE_RPM;
    rpm = clamp(Math.max(rpm, floor), IDLE_RPM, MAX_RPM + 300);
    // Revs cannot jump instantly, except across a gear change.
    const follow = shifted ? 1 : 1 - Math.exp(-14 * dt);
    this.rpm += (rpm - this.rpm) * follow;
    const rpmN = clamp((this.rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM), 0, 1);

    // Six cylinders, four-stroke: three firings per revolution.
    const f = (this.rpm / 60) * 3 * (boosting ? 1.03 : 1);
    const tc = shifted ? 0.012 : 0.03;
    this.vMain.o.frequency.setTargetAtTime(f, t, tc);
    this.vSub.o.frequency.setTargetAtTime(f / 2, t, tc);
    this.vTop.o.frequency.setTargetAtTime(f * 2, t, tc);

    // On the throttle the exhaust opens up: brighter, harder and louder.
    const load = clamp(throttle, 0, 1);
    this.engDrive.gain.setTargetAtTime(0.28 + load * 0.5 + (boosting ? 0.15 : 0), t, 0.04);
    this.engFilter.frequency.setTargetAtTime(900 + load * 5200 + rpmN * 2600, t, 0.05);
    this.res1.frequency.setTargetAtTime(900 + rpmN * 500, t, 0.08);
    this.engGain.gain.setTargetAtTime(0.05 + load * 0.1 + rpmN * 0.035 + (boosting ? 0.03 : 0), t, 0.05);

    if (shifted) {
      // Upshift: a very short ignition cut. Downshift: a throttle blip.
      const g = this.shiftGain.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(shifted > 0 ? 0.3 : 1.35, t);
      g.linearRampToValueAtTime(1, t + (shifted > 0 ? 0.07 : 0.12));
    }

    this.turbo.frequency.setTargetAtTime(2600 + rpmN * 6200, t, 0.08);
    this.turboGain.gain.setTargetAtTime(load * rpmN * 0.016 + (boosting ? 0.012 : 0), t, 0.12);

    // Lifting off at high revs: pops and crackle from the exhaust.
    if (load < 0.05 && rpmN > 0.45) {
      const rate = this._wasOnThrottle ? 1 : 7 * dt;
      if (Math.random() < rate) this._noiseBurst(0.035 + Math.random() * 0.03, 900 + Math.random() * 1600, 0.8, 0.2 + Math.random() * 0.2, Math.random() * 0.05, 'bandpass');
    }
    this._wasOnThrottle = load > 0.5;

    const squeal = Math.max(skid, braking ? 0.3 * Math.min(speed, 1) : 0);
    this.skidGain.gain.setTargetAtTime(clamp(squeal, 0, 1) * 0.14, t, 0.05);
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
