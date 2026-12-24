import { PHYS } from '../utils/Constants.js';
import { clamp, smoothstep } from '../utils/Helpers.js';
import { saveSettings } from '../utils/Storage.js';
import { Camera } from './Camera.js';
import { Effects } from './Effects.js';
import { Renderer } from './Renderer.js';

/** The frame loop: reads input, advances the race, drives camera, effects, sound and drawing. */
export class GameEngine {
  constructor(canvas, app) {
    this.app = app;
    this.track = app.track;
    this.canvas = canvas;
    this.canvas3d = document.getElementById('game3d');
    this.renderer = new Renderer(canvas, this.track);
    this.renderer3d = null; // created the first time a 3D camera is chosen
    this.showing3d = false;
    this.camera = new Camera();
    this.effects = new Effects();
    this.mode = 'attract'; // attract (menu background) | race
    this.attractS = 0;
    this.time = 0;
    this.last = 0;
    this.onFrame = null;
    this.wasBoosting = false;
    this.view = { camera: this.camera, cars: [], effects: this.effects, lights: null, time: 0, speedFx: { amount: 0, angle: 0, boost: false } };

    this.applySettings();
    const resize = () => {
      this.renderer.resize();
      this.renderer3d?.resize();
    };
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 200));
    if (app.settings.camera !== 'top') this.setCameraMode(app.settings.camera);

    app.race.on('start', () => {
      this.effects.clear();
      this.camera._init = false;
      this.renderer3d?.resetCamera();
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
    this.renderer.setQuality(q);
    this.renderer3d?.setQuality(q);
    this.effects.setQuality(q);
  }

  /**
   * 'top' is the 2D view; 'chase' and 'cockpit' use the 3D renderer, which is only
   * downloaded when first needed. Returns false if 3D is not available on this device.
   */
  async setCameraMode(mode) {
    const s = this.app.settings;
    if (mode !== 'top' && !this.renderer3d) {
      try {
        const { Renderer3D } = await import('./Renderer3D.js');
        if (!this.renderer3d) {
          this.renderer3d = new Renderer3D(this.canvas3d, this.track);
          this.renderer3d.setQuality(s.quality);
        }
      } catch (err) {
        console.warn('3D view unavailable', err);
        s.camera = 'top';
        saveSettings(s);
        return false;
      }
    }
    s.camera = mode;
    saveSettings(s);
    this.renderer3d?.resetCamera();
    return true;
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
    const { app, view, camera, renderer } = this;
    const race = app.race;
    app.room?.update();

    view.cars.length = 0;
    view.lights = null;
    view.speedFx.amount = 0;

    if (this.mode === 'race' && race.me) {
      if (race.active) {
        Object.assign(race.input, app.input.read());
        race.sensitivity = app.settings.sensitivity;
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
      view.speedFx.amount = car.boosting ? 1 : smoothstep(0.74, 1, speedN);
      view.speedFx.angle = Math.atan2(car.vy, car.vx);
      view.speedFx.boost = car.boosting;

      if (race.phase === 'racing') {
        if (car.boosting && !this.wasBoosting) app.audio.play('boost');
        this.wasBoosting = car.boosting;
        const skid = car.skidding ? clamp(Math.abs(car.vl) / 180, 0.3, 1) : 0;
        app.audio.updateEngine(speedN, car.throttle, car.boosting, skid, car.braking);
      } else {
        // On the grid the driver can rev the engine while waiting for the lights.
        const revving = race.phase === 'countdown' ? app.input.state.throttle : 0;
        app.audio.updateEngine(race.phase === 'countdown' ? 0 : speedN, revving, false, 0, false);
      }
    } else {
      // Menu background: a slow camera pass around the circuit.
      this.attractS += 170 * dt;
      const p = this.track.pointAt(this.attractS);
      const z = camera.baseZoom(renderer.vw, renderer.vh) * 0.82;
      if (!camera._init) camera.snap(p.x, p.y, renderer.vw, renderer.vh);
      camera.moveTo(p.x, p.y, z, dt);
    }

    this.effects.update(dt);
    view.time = this.time;
    const mode = app.settings.camera;
    const use3d = this.mode === 'race' && mode !== 'top' && !!this.renderer3d && !!race.me;
    if (use3d !== this.showing3d) {
      this.showing3d = use3d;
      this.canvas3d.classList.toggle('hidden', !use3d);
      this.canvas.classList.toggle('hidden', use3d);
    }
    if (use3d) this.renderer3d.render(view, { mode, dt, focus: race.me.car });
    else renderer.render(view);
    if (this.onFrame) this.onFrame(dt);
  }
}
