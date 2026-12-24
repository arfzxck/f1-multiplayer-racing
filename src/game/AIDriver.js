// Computer-controlled drivers for the VS AI mode. No DOM access here: this file is also
// loaded by the Node tests.
//
// An AI car is driven through exactly the same controls as a player (throttle, brake,
// steering, boost) and runs through the same physics, barriers and pit rules. The
// levels differ in how close to the limit the driver goes and how often it gets it wrong.
import { PHYS } from '../utils/Constants.js';
import { clamp, wrapAngle } from '../utils/Helpers.js';

/**
 * grip:    share of the car's cornering grip the driver dares to use
 * brake:   share of the braking power it counts on (lower = brakes earlier)
 * top:     share of top speed it reaches on the straights
 * line:    how much of the road it uses for a racing line (0 = follows the middle)
 * boost:   uses the boost on straights
 * mistake: chance of misjudging any one corner (arrives too fast and runs wide)
 * maxMistakes: cap on mistakes in a whole race (null = no cap)
 * pitMs:   how long its pit crew takes
 */
export const AI_LEVELS = [
  { id: 'easy', name: 'Easy', blurb: 'Brakes early, takes it steady, gets corners wrong fairly often', grip: 0.5, brake: 0.45, top: 0.8, line: 0.15, boost: false, mistake: 0.1, maxMistakes: null, pitMs: 5200 },
  { id: 'medium', name: 'Medium', blurb: 'A fair club racer: tidy, not on the limit, the odd mistake', grip: 0.66, brake: 0.58, top: 0.92, line: 0.4, boost: false, mistake: 0.05, maxMistakes: null, pitMs: 3800 },
  { id: 'hard', name: 'Hard', blurb: 'Quick and consistent, uses the boost, rarely slips up', grip: 0.7, brake: 0.7, top: 0.965, line: 0.65, boost: true, mistake: 0.02, maxMistakes: 3, pitMs: 2800 },
  { id: 'pro', name: 'F1 Driver', blurb: 'Professional: racing line, late braking, one mistake a race at most', grip: 0.88, brake: 0.95, top: 1, line: 0.85, boost: true, mistake: 0.012, maxMistakes: 1, pitMs: 2200 },
];
export const AI_IDS = AI_LEVELS.map((l) => l.id);
export const DEFAULT_AI = 'medium';
export const aiLevel = (id) => AI_LEVELS.find((l) => l.id === id) || AI_LEVELS[1];

/** Fictional drivers. */
export const AI_NAMES = ['Kai Rennick', 'Luca Marenza', 'Tomas Alder', 'Niko Brandt', 'Ravi Solano', 'Jun Okabe', 'Dario Velt'];

const p = {};
const q = {};

/** Fresh driver state for one race. `rnd` is a 0..1 random source. */
export function makeAI(levelId, rnd = Math.random, laps = 3) {
  const cfg = aiLevel(levelId);
  return {
    cfg,
    rnd,
    // Small per-driver differences so a field of one level does not drive in formation.
    pace: 1 - rnd() * (cfg.id === 'pro' ? 0.012 : 0.035),
    corner: -1, // corner the driver has already judged
    hot: -1, // corner being taken too fast (a mistake)
    mistakes: 0,
    off: 0, // sideways position it is aiming for, smoothed
    pitLap: 1 + Math.floor(rnd() * laps), // lap on which it makes its stop (hard mode)
    pitRun: false,
    slowT: 0,
  };
}

/** Index of the next corner at or ahead of sample i, and the distance to it (0 inside it). */
function nextCorner(track, s, idx, reach) {
  const R = track.cornerRanges;
  let best = -1;
  let bd = Infinity;
  for (let k = 0; k < R.length; k++) {
    const r = R[k];
    if (idx >= r.start && idx < r.end) return { k, d: 0, dir: r.dir };
    let d = track.cum[r.start] - s;
    if (d < 0) d += track.length;
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return best >= 0 && bd <= reach ? { k: best, d: bd, dir: R[best].dir } : null;
}

/**
 * Controls for one AI car for the next physics step.
 * @param e      race entry: { car, ai, pits, finished, tracker }
 * @param track  the circuit
 * @param others the other race entries (for traffic)
 * @param ctx    { mode, dt, ghosts } ghosts: cars pass through each other, so traffic is ignored
 */
export function aiInput(e, track, others, ctx) {
  const car = e.car;
  const ai = e.ai;
  const cfg = ai.cfg;
  const near = car.near;
  const speed = car.speed;
  const half = track.half;

  // --- how fast: the slowest of every corner ahead allows, braking in time ---
  const nc = nextCorner(track, near.s, near.idx, 700);
  if (nc && nc.k !== ai.corner) {
    // Judging a new corner: this is where a mistake is made.
    ai.corner = nc.k;
    ai.hot = -1;
    if ((cfg.maxMistakes === null || ai.mistakes < cfg.maxMistakes) && ai.rnd() < cfg.mistake) {
      ai.hot = nc.k;
      ai.mistakes++;
    }
  }
  let target = PHYS.VTOP * cfg.top * ai.pace;
  let clear = 900; // distance to the next corner worth braking for
  const R = track.cornerRanges;
  for (let d = 0; d <= 900; d += 30) {
    track.pointAt(near.s + d, p);
    const k = Math.abs(track.curv[p.idx]);
    if (k <= 0) continue;
    // A racing line straightens the corner a little.
    let grip = cfg.grip * ai.pace * (1 + cfg.line * 0.08);
    if (ai.hot >= 0 && p.idx >= R[ai.hot].start && p.idx < R[ai.hot].end) grip = Math.max(grip * 1.6, 1.3); // well over what the tyres can hold
    const vc = Math.sqrt((PHYS.LAT_ACC * grip) / k);
    const v = Math.sqrt(vc * vc + 2 * PHYS.BRAKE * cfg.brake * d);
    if (v < target) target = v;
    if (vc < PHYS.VTOP * 0.9 && d < clear) clear = d;
  }

  // --- where on the road: outside on the way in, inside at the apex ---
  const A = cfg.line * (half - 26);
  let want = 0;
  if (nc) {
    if (nc.d === 0) want = nc.dir * A;
    else if (nc.d < 420) want = -nc.dir * A * clamp((420 - nc.d) / 200, 0, 1);
  }

  // --- pit stop (hard mode): steer along the pit road, the game does the speed limit and the halt ---
  const pit = track.pit;
  let pitSteer = false;
  if (ctx.mode === 'hard' && pit) {
    const ds = track.lineDs(near.s);
    const due = e.pits === 0 && !e.finished && e.tracker.crossings >= ai.pitLap;
    if (!ai.pitRun && due && ds > -pit.before - 320 && ds < -pit.before - 120) ai.pitRun = true;
    if (ai.pitRun && ((ds > pit.after - 20 && ds < pit.after + 400) || (e.pits === 0 && ds > pit.boxDs + 160 && ds < pit.after && !track.onPitLane(near)))) ai.pitRun = false;
    if (ai.pitRun) {
      pitSteer = true;
      if (ds < -pit.before + 150) target = Math.min(target, Math.sqrt(240 * 240 + 2 * 700 * Math.max(0, -pit.before - ds)));
      else target = PHYS.VTOP;
    }
  }

  // --- traffic: go round a slower car ahead, lift if there is no room ---
  let lift = false;
  if (!pitSteer && !ctx.ghosts) {
    const myLat = near.lat || 0;
    for (const o of others) {
      if (o === e || o.dnf) continue;
      const oc = o.car;
      const on = o.isMe ? oc.near : o.near;
      if (!on || on.s === undefined) continue;
      let gap = on.s - near.s;
      if (gap < -track.length / 2) gap += track.length;
      if (gap > track.length / 2) gap -= track.length;
      if (gap < 4 || gap > 60 + speed * 0.18) continue;
      if (Math.abs((oc.z || 0) - (car.z || 0)) > 20) continue;
      const oLat = on.lat || 0;
      const side = Math.abs(oLat - myLat);
      if (side > 34 || oc.speed > speed + 25) continue;
      // Pass on the side with more room.
      const dir = oLat > 0 ? -1 : 1;
      want = clamp(oLat + dir * 40, -(half - 18), half - 18);
      if (gap < 34 && side < 24) lift = true;
    }
  }
  ai.off += clamp(want - ai.off, -140 * ctx.dt, 140 * ctx.dt);

  // --- steering: aim at a point ahead on the chosen line ---
  const look = (pitSteer ? 50 : 70) + speed * (pitSteer ? 0.22 : 0.25);
  track.pointAt(near.s + look, q);
  const off = pitSteer ? track.pitOffset(track.lineDs(near.s) + look) : ai.off;
  const da = wrapAngle(Math.atan2(q.y + q.tx * off - car.y, q.x - q.ty * off - car.x) - car.angle);

  let throttle = speed < target ? 1 : 0;
  let brake = speed > target + 20 ? 1 : 0;
  if (lift && speed > 60) {
    throttle = 0;
    if (speed > target - 40) brake = Math.max(brake, 0.4);
  }
  const boost = cfg.boost && !pitSteer && throttle === 1 && clear > 380 && Math.abs(da) < 0.14 && !car.offTrack;
  return { throttle, brake, steer: clamp(da * 3, -1, 1), handbrake: false, boost };
}
