// Computer-controlled drivers for the VS AI mode. No DOM access here: this file is also
// loaded by the Node tests.
//
// An AI car is driven through exactly the same controls as a player (throttle, brake,
// steering, boost) and runs through the same physics, barriers and pit rules. The
// levels differ in how close to the limit the driver goes and how often it gets it wrong.
import { EXTREME, PHYS, TRACK, WET } from '../utils/Constants.js';
import { clamp, wrapAngle } from '../utils/Helpers.js';
import { racingLine } from './RacingLine.js';

/**
 * grip:    share of the car's cornering grip the driver dares to use
 * brake:   share of the braking power it counts on (lower = brakes earlier)
 * top:     share of top speed it reaches on the straights
 * line:    how much of the ideal racing line it uses (0 = follows the middle of the road, 1 = the full width)
 * boost:   uses the boost on straights
 * mistake: chance of misjudging any one corner (arrives too fast and runs wide)
 * maxMistakes: cap on mistakes in a whole race (null = no cap)
 * pitMs:   how long its pit crew takes
 * acc/lat: engine power and cornering grip of its car against a player's (Expert and F1 Driver; 1 if absent)
 * tune:    values that differ on one circuit, by circuit id (sets the lap time there)
 */
export const AI_LEVELS = [
  { id: 'easy', name: 'Easy', blurb: 'Stays near the middle of the road, brakes early, gets corners wrong fairly often', grip: 0.45, brake: 0.45, top: 0.82, line: 0.2, boost: false, mistake: 0.1, maxMistakes: null, pitMs: 5200, tune: { china: { top: 0.76, grip: 0.42 } } },
  { id: 'medium', name: 'Medium', blurb: 'A fair club racer: half a racing line, not on the limit, the odd mistake', grip: 0.58, brake: 0.6, top: 0.93, line: 0.5, boost: false, mistake: 0.05, maxMistakes: null, pitMs: 3800 },
  { id: 'hard', name: 'Hard', blurb: 'Quick and consistent, most of the racing line, uses the boost, rarely slips up', grip: 0.7, brake: 0.78, top: 0.98, line: 0.8, boost: true, mistake: 0.02, maxMistakes: 3, pitMs: 2800 },
  { id: 'expert', name: 'Expert', blurb: 'Between Hard and F1 Driver: nearly the full racing line, late braking, a slightly stronger car, at most one mistake a race', grip: 0.78, brake: 0.88, top: 1, line: 0.9, boost: true, mistake: 0.01, maxMistakes: 1, pitMs: 2500, acc: 1.2, lat: 1.25 },
  { id: 'pro', name: 'F1 Driver', blurb: 'Professional: the full racing line, late braking, boost out of every corner, no mistakes, and a stronger car', grip: 0.85, brake: 0.95, top: 1, line: 1, boost: true, mistake: 0, maxMistakes: 0, pitMs: 2200, acc: 1.6, lat: 1.7, tune: { suzuka: { acc: 1.3, lat: 1.5 } } },
];
export const AI_IDS = AI_LEVELS.map((l) => l.id);
export const DEFAULT_AI = 'medium';
export const aiLevel = (id) => AI_LEVELS.find((l) => l.id === id) || AI_LEVELS[1];

/** Fictional drivers. */
export const AI_NAMES = ['Kai Rennick', 'Luca Marenza', 'Tomas Alder', 'Niko Brandt', 'Ravi Solano', 'Jun Okabe', 'Dario Velt'];

const p = {};
const q = {};

/** Fresh driver state for one race. `rnd` is a 0..1 random source. */
export function makeAI(levelId, rnd = Math.random, laps = 3, trackId = null, weather = 'day') {
  const level = aiLevel(levelId);
  let cfg = level.tune && level.tune[trackId] ? { ...level, ...level.tune[trackId] } : level;
  // In the rain its car has less grip and braking, and it plans its corners for that.
  const dry = cfg;
  const wet = { ...cfg, lat: (cfg.lat || 1) * WET.GRIP, brake: cfg.brake * WET.BRAKE };
  if (weather === 'rain') cfg = wet;
  return {
    cfg,
    dry, // the profiles for a race whose conditions change
    wet,
    rnd,
    // Small per-driver differences so a field of one level does not drive in formation.
    pace: 1 - rnd() * (cfg.id === 'pro' ? 0.012 : 0.035),
    corner: -1, // corner the driver has already judged
    hot: -1, // corner being taken too fast (a mistake)
    mistakes: 0,
    off: 0, // sideways position it is aiming for, smoothed
    pitLap: 1 + Math.floor(rnd() * laps), // lap on which it makes its stop (hard mode)
    pitRun: false,
    early: rnd() < 0.4 ? 1 : 0, // extreme mode: changes tyres a lap before they are finished
    slowT: 0,
    passSide: 0, // side it is passing a car on: 1 right, -1 left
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
 * @param others every race entry, for traffic (the car itself is skipped)
 * @param ctx    { mode, dt }
 */
export function aiInput(e, track, others, ctx) {
  const car = e.car;
  const ai = e.ai;
  const cfg = ai.cfg;
  const near = car.near;
  const speed = car.speed;
  const n = track.n;
  const L = racingLine(track, cfg);
  const i = near.idx;

  // --- judging the next corner: this is where a mistake is made ---
  const nc = nextCorner(track, near.s, near.idx, 700);
  if (nc && nc.k !== ai.corner) {
    ai.corner = nc.k;
    ai.hot = -1;
    if ((cfg.maxMistakes === null || ai.mistakes < cfg.maxMistakes) && ai.rnd() < cfg.mistake) {
      ai.hot = nc.k;
      ai.mistakes++;
    }
  }

  // --- how fast: the speed planned for this point of the racing line ---
  const lead = Math.round((speed * 0.05) / TRACK.SAMPLE_STEP);
  const j = (i + lead) % n;
  let target = (cfg.boost ? L.vb[j] : L.v[j]) * ai.pace;
  if (ai.hot >= 0 && nc && nc.k === ai.hot) target *= 1.3; // arrives too fast and runs wide

  // --- pit stop (hard mode): steer along the pit road, the game does the speed limit and the halt ---
  const pit = track.pit;
  let pitSteer = false;
  if ((ctx.mode === 'hard' || ctx.mode === 'extreme') && pit) {
    const ds = track.lineDs(near.s);
    const lap = e.tracker.crossings;
    // Hard: one stop on its chosen lap. Extreme: new tyres on the last lap of each set
    // (some come in a lap early), but not on the final lap of the race.
    const due = e.finished
      ? false
      : ctx.mode === 'hard'
        ? e.pits === 0 && lap >= ai.pitLap
        : lap < ctx.laps && (lap - e.tyreFit >= EXTREME.TYRE_LAPS - 1 || (ai.early === 1 && lap - e.tyreFit >= EXTREME.TYRE_LAPS - 2 && ctx.laps - lap >= 2));
    if (!ai.pitRun && due && ds > -pit.before - 320 && ds < -pit.before - 120) ai.pitRun = true;
    if (ai.pitRun && ((ds > pit.after - 20 && ds < pit.after + 400) || (due && ds > pit.boxDs + 160 && ds < pit.after && !track.onPitLane(near)))) ai.pitRun = false;
    if (ai.pitRun) {
      pitSteer = true;
      if (ds < -pit.before + 150) target = Math.min(target, Math.sqrt(240 * 240 + 2 * 700 * Math.max(0, -pit.before - ds)));
      else target = PHYS.VTOP;
    }
  }

  // --- traffic: pass a slower car ahead, follow it when there is no room ---
  const k = (i + Math.max(3, Math.round((38 + speed * 0.13) / TRACK.SAMPLE_STEP))) % n;
  let want = 0; // sideways shift from the racing line it wants
  if (others && !pitSteer && !e.finished) {
    // A new passing move only on a straight: no braking in the next 300 units, and a
    // racing line that keeps to one place across the road (not a run of fast bends).
    const plan = cfg.boost ? L.vb : L.v;
    const steps = Math.round(300 / TRACK.SAMPLE_STEP);
    let straight = plan[k] * ai.pace >= speed - 10;
    for (let s = 0; s <= steps && straight; s += 3) {
      const j = (i + s) % n;
      straight = plan[j] * ai.pace >= speed - 10 && Math.abs(L.off[j] - L.off[i]) < 25;
    }
    const t = traffic(e, track, others, L, k, straight);
    want = t.shift;
    if (t.cap < target) target = t.cap;
  }
  // Out of the way briskly; back onto the line gently, or it swings across and runs wide.
  const rate = (Math.abs(want) > Math.abs(ai.off) ? 110 : 45) * (ctx.dt || PHYS.FIXED_DT);
  ai.off += clamp(want - ai.off, -rate, rate);
  // Off the racing line the corner is tighter: a little less speed keeps the car on the road.
  if (ai.off) target *= 1 - Math.min(0.1, (Math.abs(ai.off) / track.half) * 0.12);

  // --- steering: aim at a point ahead on the line ---
  let tx;
  let ty;
  if (pitSteer) {
    const look = 50 + speed * 0.22;
    track.pointAt(near.s + look, q);
    const off = track.pitOffset(track.lineDs(near.s) + look);
    tx = q.x - q.ty * off;
    ty = q.y + q.tx * off;
  } else {
    // Shifted off the line for traffic it keeps further from the edge: it can overshoot.
    const edge = track.half - (ai.off ? 30 : 16);
    const off = ai.off ? clamp(L.off[k] + ai.off, -edge, edge) : L.off[k];
    tx = track.px[k] - track.ty[k] * off;
    ty = track.py[k] + track.tx[k] * off;
  }
  const da = wrapAngle(Math.atan2(ty - car.y, tx - car.x) - car.angle);

  const throttle = speed < target ? 1 : 0;
  const brake = speed > target + 12 ? clamp((speed - target) / 40, 0.3, 1) : 0;
  // Boost in long bursts (stopping and starting wastes the recharge), wherever there is
  // a stretch of acceleration ahead: out of slow corners and down the straights.
  let boost = false;
  if (cfg.boost && !pitSteer && throttle === 1 && !car.offTrack && Math.abs(da) < 0.35) {
    const ahead = L.vb[(i + 22) % n] * ai.pace;
    boost = ahead > speed + 15 && (car.boosting || car.boostEnergy > 0.45);
  }
  return { throttle, brake, steer: clamp(da * 3.2, -1, 1), handbrake: false, boost };
}

const CLEAR = 34; // sideways gap between two car centres that lets one pass the other

/**
 * How an AI car reacts to the cars around it. Looks for the nearest car in its path
 * within the distance it covers in about half a second; picks the side of it with room,
 * preferring the one nearer the racing line, and otherwise holds its speed to follow.
 * On the way into a corner it does not start a pass, it follows, unless it is already
 * alongside. A car alongside is given room. Returns { shift, cap }: the sideways shift from the
 * racing line to aim for, and a speed limit (Infinity for none).
 */
function traffic(e, track, others, L, k, straight) {
  const car = e.car;
  const me = car.near;
  const len = track.length;
  const edge = track.half - 30;
  const speed = car.speed;
  let best = null;
  let bestDs = Infinity;
  let side = 0;
  for (const o of others) {
    if (o === e || o.dnf || o.finished) continue;
    const oc = o.car;
    if (Math.abs(oc.z - car.z) > 20 || track.onPitLane(oc.near, true)) continue;
    let ds = oc.near.s - me.s;
    if (ds > len / 2) ds -= len;
    else if (ds < -len / 2) ds += len;
    const gap = oc.near.lat - me.lat;
    if (ds > -40 && ds < 40) {
      // Alongside: keep a car's width between the two.
      if (Math.abs(gap) < CLEAR) side += gap > 0 ? -1 : 1;
      if (ds <= 22) continue;
    }
    // Looks further ahead the faster it closes in: a car standing still is seen early.
    const closing = speed - oc.speed;
    if (ds <= 22 || ds > 50 + Math.max(speed * 0.35, closing * 0.7)) continue;
    if (closing < 8 && ds > 70) continue; // not catching it
    // Where it would be on the line: is the other car in the way?
    const j = oc.near.idx;
    if (Math.abs(oc.near.lat - (L.off[j] + e.ai.off)) > CLEAR + 4 && Math.abs(gap) > CLEAR) continue;
    if (ds < bestDs) {
      bestDs = ds;
      best = o;
    }
  }
  let shift = 0;
  let cap = Infinity;
  if (best) {
    const oc = best.car;
    const j = oc.near.idx;
    const lat = oc.near.lat;
    const ideal = L.off[j];
    const right = lat + CLEAR + 4;
    const left = lat - CLEAR - 4;
    const fits = (x) => Math.abs(x) <= edge;
    let pass = null;
    if (fits(right) && fits(left)) pass = Math.abs(right - ideal) < Math.abs(left - ideal) ? right : left;
    else if (fits(right)) pass = right;
    else if (fits(left)) pass = left;
    // Keep to the side already taken, so it does not swap mid-move.
    if (e.ai.passSide && fits(lat + e.ai.passSide * (CLEAR + 4))) pass = lat + e.ai.passSide * (CLEAR + 4);
    const alongside = Math.abs(car.near.lat - lat) >= CLEAR - 6;
    if (!straight && !(e.ai.passSide && alongside)) pass = null;
    if (pass !== null) {
      e.ai.passSide = pass > lat ? 1 : -1;
      shift = pass - L.off[k];
    }
    // Until it is clear of the car, never run into the back of it.
    const along = oc.vx * Math.cos(car.angle) + oc.vy * Math.sin(car.angle);
    if (pass === null) {
      cap = Math.max(0, along) + Math.max(0, bestDs - 46) * 1.6;
    } else if (!alongside) {
      // Only as fast as still lets it get out to the side before it reaches the car, and
      // always rolling: a car needs some speed to move sideways.
      const t = (Math.abs(pass - car.near.lat) - 4) / 100 + 0.2;
      cap = Math.max(90, Math.max(0, along) + Math.max(0, bestDs - 40) / Math.max(0.2, t));
    }
    if (pass === null) e.ai.passSide = 0;
  } else {
    e.ai.passSide = 0;
  }
  if (side) shift = clamp(shift + side * 20, -2 * edge, 2 * edge);
  return { shift, cap };
}
