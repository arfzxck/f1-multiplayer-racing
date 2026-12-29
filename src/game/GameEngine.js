import { PHYS } from '../utils/Constants.js';
import { clamp } from '../utils/Helpers.js';
import { saveSettings } from '../utils/Storage.js';
import { brakeCue } from './Assist.js';
import { Camera } from './Camera.js';
import { Effects } from './Effects.js';
import { Renderer3D } from './Renderer3D.js';
import { ReplayPlayer } from './Replay.js';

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
    this.mode = 'attract'; // attract (menu background) | race | replay
    this.replay = null;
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

  /** Play a clip from ReplayRecorder.clip(). Returns false if there is nothing to show. */
  startReplay(clip) {
    if (!clip || !this.renderer) return false;
    this.replay = { player: new ReplayPlayer(clip), t: clip.from, speed: 1, cam: 'tv', tv: null, hold: 0, back: this.mode };
    this.mode = 'replay';
    this.effects.clear();
    this.renderer.resetCamera();
    this.app.audio.setEngine(true); // the replay has the sound of my car
    return true;
  }

  stopReplay() {
    if (!this.replay) return;
    this.app.audio.setEngine(false);
    this.mode = this.replay.back === 'replay' ? 'race' : this.replay.back;
    this.replay = null;
    this.renderer?.resetCamera();
  }

  /** One frame of a replay: move the replay cars, pick the camera, draw. */
  _replayFrame(dt) {
    const r = this.replay;
    const p = r.player;
    const t = this.track;
    if (r.hold > 0) r.hold -= dt; // a short pause at the end before it starts again
    else {
      r.t += dt * 1000 * r.speed;
      if (r.t >= p.clip.to) {
        r.t = p.clip.to;
        r.hold = 1.2;
      }
    }
    if (r.hold <= 0 && r.t >= p.clip.to) {
      r.t = p.clip.from;
      r.tv = null;
    }
    p.seek(r.t);
    const view = this.view;
    view.cars.length = 0;
    view.lights = null;
    for (const c of p.cars) if (!c.gone) view.cars.push({ car: c.car, isMe: c.info.isMe, connected: true, label: c.car.name });
    const me = p.me;
    me.hint = t.nearest(me.x, me.y, me.hint, me.near).idx;
    // TV cameras: stand beside the road ahead of the car and follow it past.
    if (r.cam === 'tv') {
      let ds = r.tv ? r.tv.s - me.near.s : -Infinity;
      if (ds > t.length / 2) ds -= t.length;
      if (ds < -t.length / 2) ds += t.length;
      if (!r.tv || ds < -220 || ds > 900) {
        const s = me.near.s + 420 + Math.min(300, me.speed * 0.5);
        const q = t.pointAt(s);
        const side = (Math.floor(s / 700) % 2) * 2 - 1;
        // Inside the barrier, so the catch fence is not in the way.
        const off = side * Math.max(t.half + 8, t.limitIdx(q.idx, side) - 14);
        r.tv = { s: q.idx === undefined ? s : t.cum[q.idx], x: q.x - q.ty * off, y: q.y + q.tx * off, h: 26 + t.hgt[q.idx] };
      }
    }
    view.time = this.time;
    this.effects.update(dt);
    const weather = this.app.race.sky;
    this.effects.wet = weather === 'rain';
    this.renderer.render(view, { mode: r.cam === 'tv' ? 'tv' : 'chase', dt, focus: me, weather, tv: r.tv });
    // My car's engine: louder and higher with speed; off the throttle when it was braking.
    const held = r.hold > 0;
    this.app.audio.updateEngine(held ? 0 : clamp(me.speed / PHYS.VTOP, 0, 1.3), held || me.braking ? 0 : 1, me.boosting && !held, 0, me.braking && !held);
    this.onReplay?.(r);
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
    if (this.mode === 'replay' && this.replay) {
      if (renderer.trackVersion !== this.track.version) renderer.setTrack(this.track);
      this._replayFrame(dt);
      if (this.onFrame) this.onFrame(dt);
      return;
    }
    if (renderer.trackVersion !== this.track.version) {
      renderer.setTrack(this.track);
      this.effects.clear();
      this.attractS = 0;
    }
    let fly = null;
    const race = app.race;
    app.room?.update();
    if (app.room && !race.active) race.update(); // between races: asks to rejoin a race just after joining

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
      this._ghost(race, me, rt, view);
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
    const weather = fly ? 'day' : race.sky;
    this.effects.wet = weather === 'rain';
    if (fly) renderer.render(view, { mode: 'fly', dt, fly, weather });
    else {
      // Braking marker for the player: not with the full assist (it brakes by itself).
      const cueOn = app.settings.brakeMarker === 'on' && app.settings.assist !== 'full' && race.phase === 'racing' && !race.me.finished;
      const cue = cueOn ? brakeCue(race.me.car, this.track) : null;
      const rainK = race.weather === 'changing' ? clamp(0.3 + race.wetness, 0, 1) : 1;
      renderer.render(view, { mode: app.settings.camera, dt, focus: race.me.car, weather, cue, rainK });
    }
    if (this.onFrame) this.onFrame(dt);
  }

  /**
   * Practice with a ghost: from each of my line crossings it drives my best lap here again,
   * see-through, and race.ghostDelta is my time against it at the same point of the lap.
   */
  _ghost(race, me, rt, view) {
    const gh = race.ghost;
    const ct = me.tracker.crossTimes;
    race.ghostDelta = null;
    if (!gh || race.phase !== 'racing' || me.finished || !ct.length || race.paused) {
      if (gh && race.paused && this._ghostCar) view.cars.push(this._ghostCar);
      return;
    }
    const into = Math.min(rt, race.simT) - ct[ct.length - 1];
    this._ghostCar = null;
    if (gh.at(into)) {
      this._ghostCar = { car: gh.car, isMe: false, connected: false, label: gh.car.name };
      view.cars.push(this._ghostCar);
    }
    // My distance into the lap (the line is at s = 0).
    const L = this.track.length;
    let d = me.car.near.s;
    if (d > L * 0.75 && into < 8000) d -= L;
    if (into < gh.lapMs + 2000) race.ghostDelta = into - gh.timeAt(d);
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
    this.app.audio.updateSurroundings(speedN, kerb, car.offTrack, others.slice(0, 2), race.sky === 'rain');
  }
}
