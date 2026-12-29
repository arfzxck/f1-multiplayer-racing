// Ghost car for practice: the player's best lap at a circuit (in the same conditions) is
// kept in this browser and driven again as a see-through car from every line crossing,
// with the time gap to it. No DOM access here: this file is also loaded by the Node tests.
import { Car } from './Car.js';
import { wrapAngle } from '../utils/Helpers.js';

export const GHOST = {
  HZ: 10, // positions kept a second (a car on a curve drifts well under a metre between them)
  KEY: 'f1mp.ghost.v1.',
  MAX_FRAMES: 3000, // five minutes: anything longer is not a lap worth keeping
};
const N = 6; // numbers per position: time (ms into the lap), x, y, z, angle, distance into the lap

/**
 * The player's lap from race time `from` to `to` (two line crossings), taken from the
 * replay recorder, as a ghost: { v, track, weather, lapMs, f: [t, x, y, z, angle, d, ...] }.
 * Returns null when the recorder no longer holds the whole lap.
 */
export function makeGhost(recorder, track, from, to, weather) {
  const clip = recorder.clip(from - 60, to + 60);
  if (!clip || clip.from > from + 120 || clip.to < to - 120) return null;
  const k = clip.cars.findIndex((c) => c.isMe);
  if (k < 0) return null;
  const n = clip.cars.length;
  const L = track.length;
  const near = {};
  const f = [];
  let last = -Infinity;
  let prevS = null;
  let d = 0;
  let hint = -1;
  for (let j = 0; j < clip.t.length; j++) {
    const t = clip.t[j] - from;
    if (t < -60 || t > to - from + 60) continue;
    if (t - last < 1000 / GHOST.HZ - 5 && j < clip.t.length - 1) continue;
    last = t;
    const o = (j * n + k) * 8;
    const x = clip.d[o];
    const y = clip.d[o + 1];
    track.nearest(x, y, hint, near);
    hint = near.idx;
    // Distance into the lap: the line is at s = 0; just before it counts as negative.
    if (prevS === null) d = near.s > L / 2 ? near.s - L : near.s;
    else {
      let ds = near.s - prevS;
      if (ds < -L / 2) ds += L;
      if (ds > L / 2) ds -= L;
      d += ds;
    }
    prevS = near.s;
    f.push(Math.round(t), round1(x), round1(y), round1(clip.d[o + 2]), Math.round(clip.d[o + 3] * 1000) / 1000, round1(d));
  }
  if (f.length < 4 * N) return null;
  return { v: 1, track: track.id, weather, lapMs: Math.round(to - from), f };
}

const round1 = (v) => Math.round(v * 10) / 10;

/** A stored ghost is only used when it looks like one (the browser's storage can hold anything). */
export function validGhost(g, trackId, weather) {
  if (!g || g.v !== 1 || g.track !== trackId || g.weather !== weather) return false;
  if (!Number.isFinite(g.lapMs) || g.lapMs <= 0 || !Array.isArray(g.f)) return false;
  const len = g.f.length;
  return len >= 4 * N && len % N === 0 && len / N <= GHOST.MAX_FRAMES && g.f.every(Number.isFinite);
}

const keyOf = (trackId, weather) => GHOST.KEY + trackId + '.' + weather;
const storage = () => {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
};

/** My best-lap ghost for this circuit and conditions, or null. */
export function loadGhost(trackId, weather, store = storage()) {
  try {
    const g = JSON.parse(store?.getItem(keyOf(trackId, weather)) || 'null');
    return validGhost(g, trackId, weather) ? g : null;
  } catch {
    return null;
  }
}

/** Keep the ghost if it is faster than the one stored. Returns true when it was kept. */
export function saveGhost(g, store = storage()) {
  if (!store || !validGhost(g, g?.track, g?.weather)) return false;
  const old = loadGhost(g.track, g.weather, store);
  if (old && old.lapMs <= g.lapMs) return false;
  const text = JSON.stringify(g);
  try {
    store.setItem(keyOf(g.track, g.weather), text);
    return true;
  } catch {
    // Storage full: make room by dropping the other ghosts, then try once more.
    for (let i = store.length - 1; i >= 0; i--) {
      const k = store.key(i);
      if (k && k.startsWith(GHOST.KEY)) store.removeItem(k);
    }
    try {
      store.setItem(keyOf(g.track, g.weather), text);
      return true;
    } catch {
      return false;
    }
  }
}

/** Drives a ghost: puts its Car where the stored lap was at a given time into the lap. */
export class GhostPlayer {
  constructor(g) {
    this.g = g;
    this.frames = g.f.length / N;
    this.car = new Car('ghost', 'Best lap', 'haas');
    this.car.replay = true;
    this._j = 0;
    // Distance only ever counts forward, so the time at a distance can be looked up.
    this.dMax = new Float64Array(this.frames);
    let m = -Infinity;
    for (let i = 0; i < this.frames; i++) this.dMax[i] = m = Math.max(m, g.f[i * N + 5]);
  }

  get lapMs() {
    return this.g.lapMs;
  }

  /** Move the ghost car to `ms` into its lap. Returns false once its lap is over. */
  at(ms) {
    const f = this.g.f;
    if (ms > f[(this.frames - 1) * N] + 400) return false;
    let j = this._j;
    if (f[j * N] > ms) j = 0;
    while (j < this.frames - 2 && f[(j + 1) * N] <= ms) j++;
    this._j = j;
    const a = j * N;
    const b = Math.min(j + 1, this.frames - 1) * N;
    const span = f[b] - f[a];
    const u = span > 0 ? Math.min(1, Math.max(0, (ms - f[a]) / span)) : 0;
    const c = this.car;
    const mix = (o) => f[a + o] + (f[b + o] - f[a + o]) * u;
    c.x = mix(1);
    c.y = mix(2);
    c.z = mix(3);
    c.angle = f[a + 4] + wrapAngle(f[b + 4] - f[a + 4]) * u;
    const speed = span > 0 ? Math.hypot(f[b + 1] - f[a + 1], f[b + 2] - f[a + 2]) / (span / 1000) : 0;
    c.speed = c.vf = speed;
    c.vx = Math.cos(c.angle) * speed;
    c.vy = Math.sin(c.angle) * speed;
    c.steer = 0;
    c.pitch = 0;
    c.boosting = false;
    c.braking = false;
    return true;
  }

  /** The time (ms into the lap) at which the ghost was `d` units into its lap. */
  timeAt(d) {
    const f = this.g.f;
    const m = this.dMax;
    if (d <= m[0]) return f[0];
    if (d >= m[this.frames - 1]) return this.g.lapMs;
    let lo = 0;
    let hi = this.frames - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (m[mid] < d) lo = mid;
      else hi = mid;
    }
    const u = m[hi] > m[lo] ? (d - m[lo]) / (m[hi] - m[lo]) : 0;
    return f[lo * N] + (f[hi * N] - f[lo * N]) * u;
  }
}
