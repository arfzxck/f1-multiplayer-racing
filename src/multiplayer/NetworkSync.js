import { NET } from '../utils/Constants.js';
import { isNum, wrapAngle } from '../utils/Helpers.js';

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

export const FLAG = { THROTTLE: 1, BRAKE: 2, BOOST: 4, SKID: 8, OFF: 16, HANDBRAKE: 32 };

/**
 * One car update as a flat array, to keep messages small:
 * [raceId, t, x, y, angle, vx, vy, steer, flags, finishTime?]
 * Lap counts are deliberately not sent: every client works them out from the positions.
 */
export function encodeState(raceId, car, t, finishTime) {
  let flags = 0;
  if (car.throttle > 0.1) flags |= FLAG.THROTTLE;
  if (car.braking) flags |= FLAG.BRAKE;
  if (car.boosting) flags |= FLAG.BOOST;
  if (car.skidding) flags |= FLAG.SKID;
  if (car.offTrack) flags |= FLAG.OFF;
  if (car.handbrake) flags |= FLAG.HANDBRAKE;
  const a = [raceId, Math.round(t), r1(car.x), r1(car.y), r3(car.angle), Math.round(car.vx), Math.round(car.vy), r2(car.steer), flags];
  if (finishTime != null) a.push(Math.round(finishTime));
  return a;
}

/** Returns null for anything malformed: this data comes from other players' browsers. */
export function decodeState(a) {
  if (!Array.isArray(a) || a.length < 9 || a.length > 10) return null;
  for (let i = 1; i < a.length; i++) if (!isNum(a[i])) return null;
  if (Math.abs(a[2]) > 1e5 || Math.abs(a[3]) > 1e5) return null;
  return {
    t: a[1],
    x: a[2],
    y: a[3],
    angle: wrapAngle(a[4]),
    vx: a[5],
    vy: a[6],
    steer: Math.max(-1, Math.min(1, a[7])),
    flags: a[8] | 0,
    finish: a.length > 9 ? a[9] : null,
  };
}

/** Recent updates of one remote car, sampled slightly in the past for smooth motion. */
export class SnapshotBuffer {
  constructor() {
    this.snaps = [];
  }

  get last() {
    return this.snaps.length ? this.snaps[this.snaps.length - 1] : null;
  }

  push(snap) {
    this.snaps.push(snap);
    if (this.snaps.length > NET.BUFFER) this.snaps.shift();
  }

  /** Write the state at time t (sender's race clock) into `car`. Returns false when empty. */
  sample(t, car) {
    const n = this.snaps.length;
    if (!n) return false;
    let a = this.snaps[0];
    let b = null;
    for (let i = n - 1; i >= 0; i--) {
      if (this.snaps[i].t <= t) {
        a = this.snaps[i];
        b = this.snaps[i + 1] || null;
        break;
      }
    }
    if (b) {
      const span = b.t - a.t || 1;
      const u = Math.max(0, Math.min(1, (t - a.t) / span));
      car.x = a.x + (b.x - a.x) * u;
      car.y = a.y + (b.y - a.y) * u;
      car.angle = wrapAngle(a.angle + wrapAngle(b.angle - a.angle) * u);
      car.vx = a.vx + (b.vx - a.vx) * u;
      car.vy = a.vy + (b.vy - a.vy) * u;
      car.steer = a.steer + (b.steer - a.steer) * u;
    } else {
      // Newer than everything we have: coast forward briefly on the last known velocity.
      const dt = Math.max(0, Math.min(t - a.t, NET.EXTRAP_MAX_MS)) / 1000;
      car.x = a.x + a.vx * dt;
      car.y = a.y + a.vy * dt;
      car.angle = a.angle;
      car.vx = a.vx;
      car.vy = a.vy;
      car.steer = a.steer;
    }
    const f = (b || a).flags;
    car.throttle = f & FLAG.THROTTLE ? 1 : 0;
    car.braking = !!(f & FLAG.BRAKE);
    car.boosting = !!(f & FLAG.BOOST);
    car.skidding = !!(f & FLAG.SKID);
    car.offTrack = !!(f & FLAG.OFF);
    car.handbrake = !!(f & FLAG.HANDBRAKE);
    car.derive();
    return true;
  }
}
