import { PHYS } from '../utils/Constants.js';
import { clamp } from '../utils/Helpers.js';
import { saveSettings } from '../utils/Storage.js';
import { brakeCue } from './Assist.js';
import { Camera } from './Camera.js';
import { Effects } from './Effects.js';
import { Renderer3D } from './Renderer3D.js';

/** The frame loop: reads input, advances the race, drives effects, sound and the 3D view. */
export class GameEngine {
  constructor(canvas, app) {
    this.app = app;
    this.track = app.track;
    this.canvas = canvas;
    // If WebGL is unavailable the game cannot draw; main.js tells the player.
    this.failed = false;
    try {
      this.renderer = new Renderer3D(canvas, this.track);
    } catch (err) {
      console.error('WebGL is not available', err);
      this.renderer = null;
      this.failed = true;
    }
    this.camera = new Camera();
    this.effects = new Effects();
    this.mode = 'attract'; // attract (menu background) | race
    this.attractS = 0;
    this.time = 0;
    this.last = 0;
    this.onFrame = null;
    this.wasBoosting = false;
    this.view = { camera: this.camera, cars: [], effects: this.effects, lights: null, time: 0 };

    this.applySettings();
    const resize = () => this.renderer?.resize();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 200));

    app.race.on('start', () => {
      this.effects.clear();
      this.camera._init = false;
      this.renderer?.resetCamera();
      this.wasBoosting = false;
    });
    app.race.on('impact', (strength) => {
      const me = app.race.me;
      if (!me) return;
      this.camera.addShake(clamp(strength / 45, 1.5, 9));
      this.effects.sparks(me.car.x, me.car.y, strength);
      app.audio.play('crash', clamp(strength / 400, 0.25, 1));
    });
  }

  applySettings() {
    const q = this.app.settings.quality;
    this.renderer?.setQuality(q);
    this.effects.setQuality(q);
  }

  /** 'chase' (behind the car) or 'cockpit'. */
  setCameraMode(mode) {
    const s = this.app.settings;
    s.camera = mode === 'cockpit' ? 'cockpit' : 'chase';
    saveSettings(s);
    this.renderer?.resetCamera();
  }

  start() {
    const loop = (ts) => {
      this._frame(ts);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    // requestAnimationFrame stops in a hidden tab. Keep the race and the network ticking
    // so the other players do not see this car freeze or drop out.
    setInterval(() => {
      if (!document.hidden) return;
      this.app.room?.update();
      if (this.app.race.active) this.app.race.update();
    }, 200);
  }

  _frame(ts) {
    const dt = clamp((ts - this.last) / 1000 || 0, 0, 0.1);
    this.last = ts;
    this.time += dt;
    this.app.input.pollPad();
    const { app, view, camera, renderer } = this;
    if (!renderer) return;
    if (renderer.trackVersion !== this.track.version) {
      renderer.setTrack(this.track);
      this.effects.clear();
      this.attractS = 0;
    }
    let fly = null;
    const race = app.race;
    app.room?.update();

    view.cars.length = 0;
    view.lights = null;

    if (this.mode === 'race' && race.me) {
      if (race.active) {
        Object.assign(race.input, app.input.read(dt, race.me.car.speed));
        race.sensitivity = app.settings.sensitivity;
        race.assist = app.settings.assist;
        race.update();
      }
      const me = race.me;
      if (!me) return;
      for (const e of race.entries.values()) {
        if (e.dnf) continue;
        if (race.phase !== 'ended') this.effects.car(e.car, dt);
        view.cars.push({ car: e.car, isMe: e.isMe, connected: e.connected, label: e.car.name });
      }
      const car = me.car;
      camera.follow(car, dt, renderer.vw, renderer.vh);

      const rt = race.raceTime();
      if (race.phase === 'countdown') {
        const c = Math.ceil(-rt / 1000);
        view.lights = { red: c <= 3 ? 4 - c : 0, green: false };
      } else if (rt < 2500) {
        view.lights = { red: 0, green: true };
      }

      const speedN = car.speed / PHYS.VTOP;

      if (race.phase === 'racing') {
        if (car.boosting && !this.wasBoosting) app.audio.play('boost');
        this.wasBoosting = car.boosting;
        const skid = car.skidding ? clamp(Math.abs(car.vl) / 180, 0.3, 1) : 0;
        app.audio.updateEngine(speedN, car.throttle, car.boosting, skid, car.braking);
        this._surroundings(race, car, speedN);
      } else {
        // On the grid the driver can rev the engine while waiting for the lights.
        const revving = race.phase === 'countdown' ? app.input.state.throttle : 0;
        app.audio.updateEngine(race.phase === 'countdown' ? 0 : speedN, revving, false, 0, false);
        this._surroundings(race, car, race.phase === 'countdown' ? 0 : speedN);
      }
    } else {
      // Menu background: a slow flight around the circuit.
      this.attractS += 150 * dt;
      fly = this.track.pointAt(this.attractS);
    }

    this.effects.update(dt);
    view.time = this.time;
    // The menu background is always a sunny day; a race shows its own conditions.
    const weather = fly ? 'day' : race.weather;
    this.effects.wet = weather === 'rain';
    if (fly) renderer.render(view, { mode: 'fly', dt, fly, weather });
    else {
      // Braking marker for the player: not with the full assist (it brakes by itself).
      const cueOn = app.settings.brakeMarker === 'on' && app.settings.assist !== 'full' && race.phase === 'racing' && !race.me.finished;
      const cue = cueOn ? brakeCue(race.me.car, this.track) : null;
      renderer.render(view, { mode: app.settings.camera, dt, focus: race.me.car, weather, cue });
    }
    if (this.onFrame) this.onFrame(dt);
  }

  /** Feeds the sounds around the player's car: kerbs, grass, wind and the nearest engines. */
  _surroundings(race, car, speedN) {
    const t = this.track;
    if (this._kerbFor !== t.version) {
      // Kerbs line every corner, slightly beyond each end.
      this._kerbFor = t.version;
      this._kerbs = new Uint8Array(t.n);
      for (const r of t.cornerRanges) for (let k = r.start - 5; k <= r.end + 5; k++) this._kerbs[((k % t.n) + t.n) % t.n] = 1;
    }
    const near = car.near;
    const kerb = !!near && this._kerbs[near.idx] === 1 && near.dist > t.half - 3 && near.dist < t.half + 16;
    const right = { x: -Math.sin(car.angle), y: Math.cos(car.angle) };
    const others = [];
    for (const e of race.entries.values()) {
      if (e.isMe || e.dnf) continue;
      const o = e.car;
      const dx = o.x - car.x;
      const dy = o.y - car.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d > 650) continue;
      const approach = -((o.vx - car.vx) * dx + (o.vy - car.vy) * dy) / d;
      others.push({ d, pan: (dx * right.x + dy * right.y) / Math.max(60, d), approach, speedN: o.speed / PHYS.VTOP });
    }
    others.sort((a, b) => a.d - b.d);
    this.app.audio.updateSurroundings(speedN, kerb, car.offTrack, others.slice(0, 2), race.weather === 'rain');
  }
}
