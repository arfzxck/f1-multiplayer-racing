import { toLocal } from '../utils/Viewport.js';

// Sliding the finger this far up the screen while holding the gas turns boost on.
const BOOST_ON = 26;
const BOOST_OFF = 12;

const KEYMAP = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'handbrake',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
};

/** Keyboard and on-screen controls merged into one driving input. */
export class Input {
  constructor() {
    this.keys = { up: false, down: false, left: false, right: false, handbrake: false, boost: false };
    this.touch = { up: false, down: false, left: false, right: false, handbrake: false, boost: false };
    this.enabled = false;
    this.state = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

    window.addEventListener('keydown', (e) => this._key(e, true));
    window.addEventListener('keyup', (e) => this._key(e, false));
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => document.hidden && this.releaseAll());
  }

  _key(e, down) {
    const k = KEYMAP[e.code];
    if (!k) return;
    const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT');
    if (typing) return;
    if (this.enabled) e.preventDefault(); // stop arrows / space scrolling the page while driving
    this.keys[k] = down;
  }

  releaseAll() {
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

  read() {
    const k = this.keys;
    const t = this.touch;
    const s = this.state;
    s.throttle = k.up || t.up ? 1 : 0;
    s.brake = k.down || t.down ? 1 : 0;
    s.steer = (k.right || t.right ? 1 : 0) - (k.left || t.left ? 1 : 0);
    s.handbrake = k.handbrake || t.handbrake;
    s.boost = k.boost || t.boost;
    return s;
  }
}
