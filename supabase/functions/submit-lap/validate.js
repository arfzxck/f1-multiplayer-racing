// Checks a lap sent to the online leaderboard before it is stored. Used by the Edge
// Function (index.ts) on Supabase's servers, and by the game's tests. Plain JavaScript,
// no imports, so it runs the same in Deno and in Node.
//
// A lap arrives with the path the car drove: [t, x, y, t, x, y, ...], ten points a second,
// t in ms from the line crossing. It is accepted only when that path
//   - starts and ends at the start/finish line and takes as long as the lap time says,
//   - stays inside the barriers (the pit road included) all the way round,
//   - passes every part of the circuit in order, no shortcuts,
//   - never moves faster than the car's top speed on boost (no jumps),
//   - corners and accelerates within the car's grip and engine (95% of the lap; a knock
//     from a barrier or another car can briefly go beyond),
// and the lap is not quicker than the car could ever go. So a lap time that is believed
// could have been driven with this car along that path. Somebody who builds a fake path
// that obeys all of this can still cheat: this raises the bar, it is not a proof.
//
// `tracks` is tracks.json, made from the game's circuits by scripts/export-tracks.mjs:
// { id: { L, step, x0, y0, p: [x, y, limit, ...] } }, a point every `step` units round
// the centreline with the distance to the outermost barrier there.

export const LAP_RULES = {
  VTOP_BOOST: 820, // top speed on boost, units a second (PHYS.VTOP_BOOST in the game)
  LAT_ACC: 760, // most sideways acceleration the car's steering allows (PHYS.LAT_ACC)
  ACCEL_BOOST: 760, // most forward acceleration, on boost (PHYS.ACCEL_BOOST)
  FORCE_MARGIN: 1.12, // measuring from ten points a second is not exact
  FORCE_SHARE: 0.95, // share of the lap that must be within the grip and engine
  SPEED_MARGIN: 1.15, // a shove from another car or a barrier can add a little
  JUMP_PAD: 24, // units of slack per step for rounding
  MAX_GAP_MS: 1200, // longest time between two points (a stalled browser tab)
  LINE_REACH: 260, // first and last point within this of the line
  WALL_PAD: 40, // units outside the barrier allowed (the car's width, rounding)
  OUTSIDE_SHARE: 0.03, // share of points allowed further out than that
  SECTORS: 24, // parts of the lap that must all be passed, in order
  MIN_PATH: 0.92, // share of the lap length the path must cover at least
  END_SLACK_MS: 250, // last point within this of the lap time
  MIN_POINTS: 40,
  MAX_POINTS: 6000,
  NAME_MAX: 14,
};

const WEATHERS = ['day', 'night', 'rain'];
const ASSISTS = ['full', 'brake', 'off'];

/** The name as the game cleans it: no control or markup characters, single spaces, 14 characters. */
export function cleanName(raw) {
  const s = (typeof raw === 'string' ? raw : '')
    .replace(/[\u0000-\u001f\u007f<>&"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LAP_RULES.NAME_MAX);
  return s;
}

const fail = (reason) => ({ ok: false, reason });

/**
 * Returns { ok: true, row } with the row to store, or { ok: false, reason }.
 * `body`: { track, name, lap_ms, weather, assist, trace }.
 */
export function checkLap(body, tracks) {
  const R = LAP_RULES;
  if (!body || typeof body !== 'object') return fail('no lap');
  const tr = typeof body.track === 'string' && Object.prototype.hasOwnProperty.call(tracks, body.track) ? tracks[body.track] : null;
  if (!tr) return fail('unknown circuit');
  const name = cleanName(body.name);
  if (!name) return fail('no name');
  const ms = body.lap_ms;
  if (!Number.isInteger(ms) || ms > 600000) return fail('bad lap time');
  if (ms < Math.floor((tr.L / R.VTOP_BOOST) * 1000)) return fail('faster than the car can go');
  if (!WEATHERS.includes(body.weather) || !ASSISTS.includes(body.assist)) return fail('bad conditions');

  const f = body.trace;
  if (!Array.isArray(f) || f.length % 3 !== 0) return fail('no path');
  const n = f.length / 3;
  if (n < R.MIN_POINTS || n > R.MAX_POINTS) return fail('path too short or too long');
  for (let i = 0; i < f.length; i++) if (typeof f[i] !== 'number' || !Number.isFinite(f[i])) return fail('bad path');

  // Time: from the line, always forward, ending at the lap time.
  if (Math.abs(f[0]) > 200) return fail('path does not start at the crossing');
  if (Math.abs(f[(n - 1) * 3] - ms) > R.END_SLACK_MS) return fail('path does not match the lap time');
  // Start and end at the line.
  const atLine = (i) => Math.hypot(f[i * 3 + 1] - tr.x0, f[i * 3 + 2] - tr.y0) <= R.LINE_REACH;
  if (!atLine(0) || !atLine(n - 1)) return fail('path does not start and end at the line');

  let path = 0;
  for (let i = 1; i < n; i++) {
    const dt = f[i * 3] - f[(i - 1) * 3];
    if (dt <= 0 || dt > R.MAX_GAP_MS) return fail('gap in the path');
    const d = Math.hypot(f[i * 3 + 1] - f[(i - 1) * 3 + 1], f[i * 3 + 2] - f[(i - 1) * 3 + 2]);
    if (d > R.VTOP_BOOST * R.SPEED_MARGIN * (dt / 1000) + R.JUMP_PAD) return fail('the car jumps');
    path += d;
  }
  if (path < tr.L * R.MIN_PATH) return fail('path too short for the circuit');

  // Grip and engine: the change of velocity over 0.4 s, split into sideways and forwards.
  const lat = [];
  const fwd = [];
  for (let i = 2; i < n - 2; i++) {
    const t0 = f[(i - 2) * 3];
    const t1 = f[i * 3];
    const t2 = f[(i + 2) * 3];
    if (t2 - t0 > 700) continue; // a gap: not measured
    const v1x = (f[i * 3 + 1] - f[(i - 2) * 3 + 1]) / ((t1 - t0) / 1000);
    const v1y = (f[i * 3 + 2] - f[(i - 2) * 3 + 2]) / ((t1 - t0) / 1000);
    const v2x = (f[(i + 2) * 3 + 1] - f[i * 3 + 1]) / ((t2 - t1) / 1000);
    const v2y = (f[(i + 2) * 3 + 2] - f[i * 3 + 2]) / ((t2 - t1) / 1000);
    const half = (t2 - t0) / 2000;
    const ax = (v2x - v1x) / half;
    const ay = (v2y - v1y) / half;
    const ux = v1x + v2x;
    const uy = v1y + v2y;
    const ul = Math.hypot(ux, uy);
    if (ul < 1) continue;
    lat.push(Math.abs((ax * uy - ay * ux) / ul));
    fwd.push((ax * ux + ay * uy) / ul);
  }
  const share = (a, limit) => a.filter((v) => v <= limit).length / Math.max(1, a.length);
  if (share(lat, R.LAT_ACC * R.FORCE_MARGIN) < R.FORCE_SHARE) return fail('corners faster than the car can');
  if (share(fwd, R.ACCEL_BOOST * R.FORCE_MARGIN) < R.FORCE_SHARE) return fail('accelerates faster than the car can');

  // On the circuit, and every sector passed in order.
  const p = tr.p;
  const m = p.length / 3;
  let outside = 0;
  let hint = -1;
  const seen = new Uint8Array(R.SECTORS);
  let sector = -1;
  let forward = 0; // sectors moved forward, less those moved back
  for (let i = 0; i < n; i++) {
    const x = f[i * 3 + 1];
    const y = f[i * 3 + 2];
    // Nearest centreline point: near the last one first, the whole lap when that is far.
    let best = -1;
    let bd = Infinity;
    const scan = (a, b) => {
      for (let k = a; k <= b; k++) {
        const j = ((k % m) + m) % m;
        const d = Math.hypot(x - p[j * 3], y - p[j * 3 + 1]);
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
    };
    if (hint >= 0) scan(hint - 12, hint + 40);
    if (hint < 0 || bd > p[best * 3 + 2] + R.WALL_PAD) scan(0, m - 1);
    hint = best;
    if (bd > p[best * 3 + 2] + R.WALL_PAD + tr.step / 2) outside++;
    const sec = Math.min(R.SECTORS - 1, Math.floor((best / m) * R.SECTORS));
    if (sector >= 0 && sec !== sector) {
      // One or two sectors on (or back). A bigger change is where two roads cross (a
      // bridge) and the nearest point is briefly on the other one: it does not count.
      let ahead = (sec - sector + R.SECTORS) % R.SECTORS;
      if (ahead > R.SECTORS / 2) ahead -= R.SECTORS;
      if (Math.abs(ahead) <= 2) forward += ahead;
      else continue; // keep the sector we were in
    }
    sector = sec;
    seen[sec] = 1;
  }
  if (outside > n * R.OUTSIDE_SHARE) return fail('path leaves the circuit');
  let all = 0;
  for (const s of seen) all += s;
  if (all < R.SECTORS) return fail('path misses part of the circuit');
  if (forward < R.SECTORS - 1) return fail('path does not go round the circuit in order');

  return { ok: true, row: { track: body.track, name, lap_ms: ms, weather: body.weather, assist: body.assist } };
}
