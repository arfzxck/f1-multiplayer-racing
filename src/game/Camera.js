import { PHYS } from '../utils/Constants.js';
import { clamp, lerp } from '../utils/Helpers.js';

/** Follows a car, looks ahead in the direction of travel and zooms out with speed. */
export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.zoom = 1;
    this.shake = 0;
    this.sx = 0;
    this.sy = 0;
    this._init = false;
  }

  baseZoom(vw, vh) {
    const z = Math.sqrt((vw * vh) / (1250 * 720));
    // Small screens get a closer view so the cars stay readable.
    return clamp(z < 0.8 ? z * 1.3 : z, 0.4, 1.5);
  }

  snap(x, y, vw, vh) {
    this.x = x;
    this.y = y;
    this.zoom = this.baseZoom(vw, vh);
    this._init = true;
  }

  follow(car, dt, vw, vh) {
    const speedN = clamp(car.speed / PHYS.VTOP_BOOST, 0, 1);
    const tx = car.x + car.vx * 0.38;
    const ty = car.y + car.vy * 0.38;
    const tz = this.baseZoom(vw, vh) * lerp(1, 0.78, speedN);
    if (!this._init) {
      this.x = tx;
      this.y = ty;
      this.zoom = tz;
      this._init = true;
    }
    const k = 1 - Math.exp(-5 * dt);
    this.x += (tx - this.x) * k;
    this.y += (ty - this.y) * k;
    this.zoom += (tz - this.zoom) * (1 - Math.exp(-2.2 * dt));
    this._shake(dt);
  }

  moveTo(x, y, zoom, dt) {
    const k = 1 - Math.exp(-2 * dt);
    this.x += (x - this.x) * k;
    this.y += (y - this.y) * k;
    this.zoom += (zoom - this.zoom) * k;
    this._shake(dt);
  }

  addShake(amount) {
    this.shake = Math.min(14, this.shake + amount);
  }

  _shake(dt) {
    this.shake *= Math.exp(-7 * dt);
    if (this.shake < 0.05) this.shake = 0;
    this.sx = (Math.random() - 0.5) * 2 * this.shake;
    this.sy = (Math.random() - 0.5) * 2 * this.shake;
  }
}
