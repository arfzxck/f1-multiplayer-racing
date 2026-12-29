// Replays: the race keeps the last couple of minutes of every car's movement, and after
// the flag the player can watch their final lap again. No DOM access here: this file is
// also loaded by the Node tests.
import { Car } from './Car.js';
import { wrapAngle } from '../utils/Helpers.js';

export const REPLAY = {
  HZ: 20, // snapshots a second
  KEEP_S: 150, // seconds kept (a long lap is about 45 seconds)
  AFTER_MS: 2500, // the replay runs on this long past the line
};
const F = 8; // numbers per car per snapshot: x, y, z, angle, steer, speed, pitch, flags
const BOOST = 1;
const BRAKE = 2;
const GONE = 4; // retired, or not yet seen

/** Records snapshots of every car in a race into a ring buffer. */
export class ReplayRecorder {
  constructor() {
    this.size = REPLAY.HZ * REPLAY.KEEP_S;
    this.reset([]);
  }

  /** Start a new race with these entries (their order is fixed for the whole race). */
  reset(entries) {
    this.cars = entries.map((e) => ({ id: e.id, name: e.car.name, color: e.car.color, design: e.car.design, isMe: !!e.isMe }));
    this.t = new Float64Array(this.size);
    this.d = new Float32Array(this.size * Math.max(1, this.cars.length) * F);
    this.count = 0; // snapshots taken in total
    this.lastT = -Infinity;
  }

  /** Take a snapshot at race time rt (ms) if one is due. `entries` is the race's Map. */
  record(rt, entries) {
    if (!this.cars.length || rt - this.lastT < 1000 / REPLAY.HZ - 0.5) return;
    this.lastT = rt;
    const slot = this.count % this.size;
    this.t[slot] = rt;
    const n = this.cars.length;
    for (let k = 0; k < n; k++) {
      const e = entries.get(this.cars[k].id);
      const o = (slot * n + k) * F;
      if (!e) {
        this.d[o + 7] = GONE;
        continue;
      }
      const c = e.car;
      this.d[o] = c.x;
      this.d[o + 1] = c.y;
      this.d[o + 2] = c.z || 0;
      this.d[o + 3] = c.angle;
      this.d[o + 4] = c.steer;
      this.d[o + 5] = c.speed;
      this.d[o + 6] = c.pitch || 0;
      this.d[o + 7] = (c.boosting ? BOOST : 0) | (c.braking ? BRAKE : 0) | (e.dnf ? GONE : 0);
    }
    this.count++;
  }

  /** The recorded time span: { from, to } in race ms, or null if nothing was recorded. */
  span() {
    if (!this.count) return null;
    const first = Math.max(0, this.count - this.size);
    return { from: this.t[first % this.size], to: this.t[(this.count - 1) % this.size] };
  }

  /**
   * A copy of the snapshots between race times `from` and `to` (clipped to what is kept),
   * for a ReplayPlayer. Returns null when there is less than a second of it.
   */
  clip(from, to) {
    const sp = this.span();
    if (!sp) return null;
    from = Math.max(from, sp.from);
    to = Math.min(to, sp.to);
    if (to - from < 1000) return null;
    const n = this.cars.length;
    const first = Math.max(0, this.count - this.size);
    const idx = [];
    for (let i = first; i < this.count; i++) {
      const tt = this.t[i % this.size];
      if (tt >= from - 60 && tt <= to + 60) idx.push(i);
    }
    const t = new Float64Array(idx.length);
    const d = new Float32Array(idx.length * n * F);
    idx.forEach((i, j) => {
      const slot = i % this.size;
      t[j] = this.t[slot];
      d.set(this.d.subarray(slot * n * F, (slot + 1) * n * F), j * n * F);
    });
    return { cars: this.cars.map((c) => ({ ...c })), t, d, from, to };
  }
}

/** Plays a clip back: moves its own Car objects (the race's cars are not touched). */
export class ReplayPlayer {
  constructor(clip) {
    this.clip = clip;
    this.cars = clip.cars.map((c) => {
      const car = new Car(c.id, c.name, c.color, c.design);
      car.replay = true;
      return { info: c, car, gone: false };
    });
    this.time = clip.from;
    this._j = 0;
  }

  get duration() {
    return this.clip.to - this.clip.from;
  }

  /** Move the cars to race time `time` (ms), between snapshots. */
  seek(time) {
    const { t, d } = this.clip;
    this.time = Math.min(Math.max(time, this.clip.from), this.clip.to);
    let j = this._j;
    if (t[j] > this.time) j = 0;
    while (j < t.length - 2 && t[j + 1] <= this.time) j++;
    this._j = j;
    const j2 = Math.min(j + 1, t.length - 1);
    const u = t[j2] > t[j] ? Math.min(1, Math.max(0, (this.time - t[j]) / (t[j2] - t[j]))) : 0;
    const n = this.cars.length;
    for (let k = 0; k < n; k++) {
      const a = (j * n + k) * F;
      const b = (j2 * n + k) * F;
      const r = this.cars[k];
      r.gone = (d[a + 7] & GONE) !== 0;
      const c = r.car;
      const mix = (o) => d[a + o] + (d[b + o] - d[a + o]) * u;
      c.x = mix(0);
      c.y = mix(1);
      c.z = mix(2);
      c.angle = d[a + 3] + wrapAngle(d[b + 3] - d[a + 3]) * u;
      c.steer = mix(4);
      c.speed = mix(5);
      c.vf = c.speed;
      c.vx = Math.cos(c.angle) * c.speed;
      c.vy = Math.sin(c.angle) * c.speed;
      c.pitch = mix(6);
      c.boosting = (d[a + 7] & BOOST) !== 0;
      c.braking = (d[a + 7] & BRAKE) !== 0;
    }
    return this;
  }

  /** The player's own car in the replay. */
  get me() {
    return (this.cars.find((r) => r.info.isMe) || this.cars[0]).car;
  }
}

/**
 * The part of the race to replay for the player: their last lap (from the line crossing
 * before their finish to a moment after it). If they did not finish, the last minute.
 */
export function replayWindow(me, recorder) {
  const sp = recorder.span();
  if (!sp || !me) return null;
  const ct = me.tracker?.crossTimes || [];
  if (me.finished && ct.length >= 2) return { from: ct[ct.length - 2], to: ct[ct.length - 1] + REPLAY.AFTER_MS };
  return { from: sp.to - 60000, to: sp.to };
}
