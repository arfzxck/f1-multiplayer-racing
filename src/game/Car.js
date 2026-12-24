import { COLOR_IDS, DESIGN_IDS } from '../utils/Constants.js';

/** State of one car. Local cars are driven by Physics; remote cars are filled from the network. */
export class Car {
  constructor(id, name, color, design) {
    this.id = id;
    this.name = name;
    this.color = COLOR_IDS.includes(color) ? color : COLOR_IDS[0];
    this.design = DESIGN_IDS.includes(design) ? design : DESIGN_IDS[0];
    this.x = 0;
    this.y = 0;
    this.z = 0; // road height under the car (bridges)
    this.pitch = 0; // nose up on a climb
    this.angle = 0;
    this.vx = 0;
    this.vy = 0;
    this.steer = 0;
    this.throttle = 0;
    this.braking = false;
    this.handbrake = false;
    this.boosting = false;
    this.boostEnergy = 1;
    this.boostCooldown = 0;
    this.offTrack = false;
    this.skidding = false;
    this.vf = 0;
    this.vl = 0;
    this.speed = 0;
    this.hint = -1;
    this.near = { s: 0, dist: 0, idx: 0 };
    // Rendering memory (previous rear-wheel positions for skid marks).
    this.fx = { rl: null, rr: null };
  }

  place(slot) {
    this.x = slot.x;
    this.y = slot.y;
    this.angle = slot.angle;
    this.vx = 0;
    this.vy = 0;
    this.steer = 0;
    this.throttle = 0;
    this.braking = false;
    this.handbrake = false;
    this.boosting = false;
    this.boostEnergy = 1;
    this.boostCooldown = 0;
    this.offTrack = false;
    this.skidding = false;
    this.vf = 0;
    this.vl = 0;
    this.speed = 0;
    this.hint = -1;
    this.near.s = slot.s;
    this.fx.rl = null;
    this.fx.rr = null;
  }

  /** Recompute forward / lateral speed from the world velocity. */
  derive() {
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    this.vf = this.vx * c + this.vy * s;
    this.vl = -this.vx * s + this.vy * c;
    this.speed = Math.hypot(this.vx, this.vy);
  }
}
