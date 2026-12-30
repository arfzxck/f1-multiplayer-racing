import { toLocal } from '../utils/Viewport.js';
import { KeySteer } from './Steering.js';
import { DEFAULT_KEYS, keyMap } from './Keys.js';

// Sliding the finger this far up the screen while holding the gas turns boost on.
const BOOST_ON = 26;
const BOOST_OFF = 12;

const DRIVING = new Set(['up', 'down', 'left', 'right', 'handbrake', 'boost']);

// Standard gamepad layout (Xbox names; PlayStation: cross, circle, square, triangle).
const PAD = { A: 0, B: 1, X: 2, Y: 3, LT: 6, RT: 7, BACK: 8, START: 9, LEFT: 14, RIGHT: 15, UP: 12, DOWN: 13 };
const STICK_DEAD = 0.12;
const TRIGGER_DEAD = 0.06;

/** Left stick: a dead zone, then finer control near the middle. */
export function stickCurve(x) {
  const a = Math.abs(x);
  if (a < STICK_DEAD) return 0;
  return Math.sign(x) * Math.pow(Math.min(1, (a - STICK_DEAD) / (1 - STICK_DEAD)), 1.6);
}

/** Keyboard, on-screen and gamepad controls merged into one driving input. */
export class Input {
  constructor() {
    this.keys = { up: false, down: false, left: false, right: false, handbrake: false, boost: false };
    this.touch = { up: false, down: false, left: false, right: false, handbrake: false, boost: false };
    this.enabled = false;
    this.state = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, quick: false };
    this.keySteer = new KeySteer();
    this.map = keyMap(DEFAULT_KEYS);
    this.capture = null; // (code) => void while Settings waits for a new key
    this.padPrev = [];
    this.pad = null; // id of the gamepad last used
    this.onPadButton = null; // (name) => void, for the buttons that are not driving controls

    window.addEventListener('keydown', (e) => this._key(e, true));
    window.addEventListener('keyup', (e) => this._key(e, false));
    window.addEventListener('blur', () => this.releaseAll());
    window.addEventListener('gamepadconnected', (e) => this.onPadConnect?.(e.gamepad.id, true));
    window.addEventListener('gamepaddisconnected', (e) => this.onPadConnect?.(e.gamepad.id, false));
    document.addEventListener('visibilitychange', () => document.hidden && this.releaseAll());
  }

  /** Use these key bindings (Keys.js). */
  setKeys(keys) {
    this.map = keyMap(keys);
    this.releaseAll();
  }

  /** The action a key does ('up', 'camera', 'pause', ...), or undefined. */
  actionOf(code) {
    return this.map[code];
  }

  _key(e, down) {
    if (this.capture) {
      if (down) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const fn = this.capture;
        this.capture = null;
        fn(e.code);
      }
      return;
    }
    const k = this.map[e.code];
    if (!k || !DRIVING.has(k)) return;
    const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT');
    if (typing) return;
    if (this.enabled) e.preventDefault(); // stop arrows / space scrolling the page while driving
    this.keys[k] = down;
  }

  releaseAll() {
    this.keySteer.reset();
    for (const k of Object.keys(this.keys)) {
      this.keys[k] = false;
      this.touch[k] = false;
    }
    document.querySelectorAll('.tbtn.on, .tbtn.boosting').forEach((el) => el.classList.remove('on', 'boosting'));
  }

  /** Wire the on-screen buttons. Each has data-ctl="left|right|up|down|boost|handbrake". */
  bindTouch(root) {
    root.querySelectorAll('[data-ctl]').forEach((el) => {
      const name = el.dataset.ctl;
      let startY = 0;
      const boost = (on) => {
        this.touch.boost = on;
        el.classList.toggle('boosting', on);
      };
      const set = (on) => (ev) => {
        ev.preventDefault();
        this.touch[name] = on;
        el.classList.toggle('on', on);
        if (name === 'up') {
          startY = toLocal(ev.clientX, ev.clientY)[1];
          boost(false);
        }
        if (on && el.setPointerCapture && ev.pointerId != null) {
          try {
            el.setPointerCapture(ev.pointerId);
          } catch {
            /* pointer already gone */
          }
        }
      };
      el.addEventListener('pointerdown', set(true));
      // Gas pedal only: push the held finger upward to boost.
      if (name === 'up') {
        el.addEventListener('pointermove', (ev) => {
          if (!this.touch.up) return;
          const y = toLocal(ev.clientX, ev.clientY)[1];
          if (y > startY) startY = y; // finger went lower: measure the push from there
          const up = startY - y;
          if (!this.touch.boost && up > BOOST_ON) boost(true);
          else if (this.touch.boost && up < BOOST_OFF) boost(false);
        });
      }
      el.addEventListener('pointerup', set(false));
      el.addEventListener('pointercancel', set(false));
      el.addEventListener('lostpointercapture', set(false));
      el.addEventListener('contextmenu', (ev) => ev.preventDefault());
    });
  }

  /** The first connected gamepad, or null. */
  _gamepad() {
    const list = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    for (const g of list || []) if (g && g.connected) return g;
    return null;
  }

  /**
   * Buttons that are not driving controls (camera, pause, pit tyres): reported once per
   * press through onPadButton. Call every frame, also outside a race.
   */
  pollPad() {
    const g = this._gamepad();
    if (!g) return null;
    const press = (i) => !!g.buttons[i]?.pressed;
    for (const [name, i] of [['A', PAD.A], ['B', PAD.B], ['Y', PAD.Y], ['BACK', PAD.BACK], ['START', PAD.START]]) {
      const now = press(i);
      if (now && !this.padPrev[i]) this.onPadButton?.(name);
      this.padPrev[i] = now;
    }
    return g;
  }

  /** The controls for this frame. dt in seconds and the car's speed shape the key steering. */
  read(dt = 1 / 60, speed = 0) {
    const k = this.keys;
    const t = this.touch;
    const s = this.state;
    const g = this.enabled ? this._gamepad() : null;
    const btn = (i) => (g ? g.buttons[i]?.value || (g.buttons[i]?.pressed ? 1 : 0) : 0);
    const trig = (i) => {
      const v = btn(i);
      return v < TRIGGER_DEAD ? 0 : v;
    };
    s.throttle = Math.max(k.up || t.up ? 1 : 0, trig(PAD.RT), btn(PAD.UP) > 0.5 ? 1 : 0);
    s.brake = Math.max(k.down || t.down ? 1 : 0, trig(PAD.LT), btn(PAD.DOWN) > 0.5 ? 1 : 0);
    s.handbrake = k.handbrake || t.handbrake || btn(PAD.X) > 0.5;
    s.boost = k.boost || t.boost || btn(PAD.A) > 0.5;
    const stick = g ? stickCurve(g.axes[0] || 0) : 0;
    const dir = (k.right || t.right || btn(PAD.RIGHT) > 0.5 ? 1 : 0) - (k.left || t.left || btn(PAD.LEFT) > 0.5 ? 1 : 0);
    if (stick !== 0) {
      // The stick is already progressive: use it as it is.
      this.keySteer.reset();
      s.steer = stick;
      s.quick = false;
    } else {
      const ks = this.keySteer.update(dir, dt, speed);
      s.steer = ks.steer;
      s.quick = ks.quick;
    }
    if (g && (stick !== 0 || s.throttle || s.brake)) this.pad = g.id;
    return s;
  }
}
