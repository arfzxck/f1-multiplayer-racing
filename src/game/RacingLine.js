// Racing line for the computer drivers. No DOM access here: also loaded by the Node tests.
//
// The line is a sideways offset from the centreline at every track sample. It is found
// by relaxing the path towards the smoothest (least curved) curve that still fits on
// the asphalt, which is what a driver does by using the full width of the road: out
// wide on the way in, across the apex, out wide again. A speed is then worked out for
// every sample: as fast as the curve allows, and slow enough to brake for what follows.
import { PHYS } from '../utils/Constants.js';
import { clamp } from '../utils/Helpers.js';

const MARGIN = 20; // kept between the car's centre and the edge of the asphalt

/** Sideways room each side of the centreline at sample i. */
function room(track) {
  const n = track.n;
  const w = new Float64Array(n).fill(track.half - MARGIN);
  return { n, w };
}

/** Smoothest line that fits on the road. Returns offsets (positive = right of travel). */
function solve(track) {
  const { n, w } = room(track);
  const o = new Float64Array(n);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const place = (i) => {
    x[i] = track.px[i] - track.ty[i] * o[i];
    y[i] = track.py[i] + track.tx[i] * o[i];
  };
  for (let i = 0; i < n; i++) place(i);
  // Each pass pulls every point towards the middle of its two neighbours, moving only
  // across the road. Wide stencils first so long corners settle quickly, then fine ones.
  for (const [gap, passes] of [[24, 90], [12, 120], [6, 160], [3, 220], [1, 120]]) {
    for (let p = 0; p < passes; p++) {
      for (let k = 0; k < n; k++) {
        const i = p % 2 ? n - 1 - k : k;
        const a = (i - gap + n) % n;
        const b = (i + gap) % n;
        const mx = (x[a] + x[b]) / 2;
        const my = (y[a] + y[b]) / 2;
        // Component of the pull across the road
        const d = (mx - x[i]) * -track.ty[i] + (my - y[i]) * track.tx[i];
        o[i] = clamp(o[i] + d * 0.6, -w[i], w[i]);
        place(i);
      }
    }
  }
  // Iron out the last small kinks: they would read as sharp bends and cost speed.
  for (let p = 0; p < 40; p++) {
    for (let i = 0; i < n; i++) {
      const a = o[(i - 1 + n) % n];
      const b = o[(i + 1) % n];
      o[i] = clamp(0.25 * a + 0.5 * o[i] + 0.25 * b, -w[i], w[i]);
    }
  }
  return o;
}

/**
 * The line for one driver.
 * @param use   share of the ideal line's sideways movement the driver uses (1 = all of it)
 * @param grip  share of the car's cornering grip the driver dares to use
 * @param brake share of the braking power it counts on
 * @param top   share of top speed it reaches
 */
function build(track, base, use, grip, brake, top, lat = 1) {
  const n = track.n;
  const off = new Float64Array(n);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    off[i] = base[i] * use;
    x[i] = track.px[i] - track.ty[i] * off[i];
    y[i] = track.py[i] + track.tx[i] * off[i];
  }
  // Curvature of the driven line from three points a few samples apart.
  const G = 6;
  const curv = new Float64Array(n);
  const ds = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - G + n) % n;
    const b = (i + G) % n;
    const ux = x[i] - x[a];
    const uy = y[i] - y[a];
    const vx = x[b] - x[i];
    const vy = y[b] - y[i];
    const cx = x[b] - x[a];
    const cy = y[b] - y[a];
    const area2 = ux * vy - uy * vx;
    const den = Math.hypot(ux, uy) * Math.hypot(vx, vy) * Math.hypot(cx, cy);
    curv[i] = den > 1e-6 ? (2 * area2) / den : 0;
    const j = (i + 1) % n;
    ds[i] = Math.hypot(x[j] - x[i], y[j] - y[i]);
  }
  // Speed: what the curve allows, then lowered so every slow point can be braked for.
  const vTop = PHYS.VTOP * top;
  const aLat = PHYS.LAT_ACC * grip * lat;
  const aBrake = PHYS.BRAKE * brake;
  const plan = (cap) => {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.abs(curv[i]);
      v[i] = k > 1e-6 ? Math.min(cap, Math.sqrt(aLat / k)) : cap;
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const j = (i + 1) % n;
        const lim = Math.sqrt(v[j] * v[j] + 2 * aBrake * ds[i]);
        if (lim < v[i]) v[i] = lim;
      }
    }
    return v;
  };
  // v: without the boost. vb: with it, so the driver knows where to brake from boost speed.
  return { off, v: plan(vTop), vb: plan(PHYS.VTOP_BOOST * top), curv };
}

/** Racing line for a driver profile on this circuit; cached until the circuit changes. */
export function racingLine(track, cfg) {
  if (track._rlVersion !== track.version) {
    track._rlVersion = track.version;
    track._rlBase = solve(track);
    track._rlCache = new Map();
  }
  const key = `${cfg.line}|${cfg.grip}|${cfg.brake}|${cfg.top}|${cfg.lat || 1}`;
  let line = track._rlCache.get(key);
  if (!line) {
    line = build(track, track._rlBase, cfg.line, cfg.grip, cfg.brake, cfg.top, cfg.lat || 1);
    track._rlCache.set(key, line);
  }
  return line;
}
