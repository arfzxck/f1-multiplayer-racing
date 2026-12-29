// Driving assists for the player, like the ones in F1 games. No DOM access here: this file
// is also loaded by the Node tests.
//
// Both work from the racing line the computer drivers use (RacingLine.js), worked out for
// the player's own car, so they account for the rain:
//   brake: arriving at a corner too fast, the game lifts off and brakes for you.
//   full:  the braking assist, and the car also steers itself along the racing line;
//          the player's steering leads whenever a key is held, so a tap is enough to
//          go round a car or into the pit lane. Neither works on the pit road itself.
import { TRACK } from '../utils/Constants.js';
import { clamp, wrapAngle } from '../utils/Helpers.js';
import { racingLine } from './RacingLine.js';

export const ASSISTS = [
  { id: 'full', name: 'Steering + braking' },
  { id: 'brake', name: 'Braking' },
  { id: 'off', name: 'Off' },
];
export const ASSIST_IDS = ASSISTS.map((a) => a.id);

// A tidy driver: most of the road, some margin on grip and brakes.
const PROFILE = { line: 0.6, grip: 0.74, brake: 0.74, top: 1 };

// Grip in steps of 0.05, so a track that is getting wet does not need a new line every frame.
const step = (k) => Math.round((k || 1) * 20) / 20;
const lineFor = (car, track) => racingLine(track, { ...PROFILE, lat: step(car.latK), brake: PROFILE.brake * step(car.brakeK) });

/**
 * Where the player has to start braking for the next corner at the speed they are doing
 * now: the first point ahead where the racing line's speed falls below the car's.
 * Returns { idx, dist, off, carS } (sample, distance ahead, sideways position of the
 * racing line there, the car's own distance round the lap) or null when no braking is needed within LOOK samples.
 */
export const CUE_LOOK = 90;
export function brakeCue(car, track) {
  if (!car.near || car.speed < 120 || track.onPitLane(car.near, true)) return null;
  const L = lineFor(car, track);
  const n = track.n;
  const i = car.near.idx;
  for (let d = 0; d <= CUE_LOOK; d++) {
    const k = (i + d) % n;
    if (L.vb[k] < car.speed - 3) return { idx: k, dist: d * TRACK.SAMPLE_STEP, off: L.off[k], carS: car.near.s };
  }
  return null;
}

/** The player's controls with the assist applied. `inp` is not changed. */
export function assistInput(car, track, inp, level) {
  if (level !== 'full' && level !== 'brake') return inp;
  if (!car.near || car.vf < 30) return inp; // standing, or reversing out of trouble
  // On the pit road the pit limiter looks after the speed and the driver steers.
  if (track.onPitLane(car.near, true)) return inp;
  const L = lineFor(car, track);
  const n = track.n;
  const i = car.near.idx;
  const speed = car.speed;
  const out = { ...inp };

  // Braking: the speed planned a moment ahead (from boost speed, so a boosted car is not
  // braked on the straight).
  const j = (i + Math.round((speed * 0.05) / TRACK.SAMPLE_STEP)) % n;
  const target = L.vb[j];
  if (speed > target + 4) {
    out.brake = Math.max(inp.brake || 0, clamp((speed - target) / 40, 0.25, 1));
    out.throttle = 0;
    out.boost = false;
  } else if (Math.abs(car.steer) > 0.9 && Math.abs(-car.vx * Math.sin(car.angle) + car.vy * Math.cos(car.angle)) > speed * 0.12) {
    // Full lock and sliding: the corner is tighter than planned, so scrub off speed.
    out.brake = Math.max(inp.brake || 0, 0.4);
    out.throttle = 0;
    out.boost = false;
  } else if (speed > target - 6) {
    // Right on the limit: hold the speed rather than add to it.
    out.throttle = Math.min(inp.throttle || 0, 0.35);
    out.boost = false;
  }

  // Steering: aim at a point ahead on the racing line, like a computer driver.
  if (level === 'full') {
    const k = (i + Math.max(3, Math.round((38 + speed * 0.13) / TRACK.SAMPLE_STEP))) % n;
    const tx = track.px[k] - track.ty[k] * L.off[k];
    const ty = track.py[k] + track.tx[k] * L.off[k];
    const da = wrapAngle(Math.atan2(ty - car.y, tx - car.x) - car.angle);
    const auto = clamp(da * 3.2, -1, 1);
    // Hands off, it drives the line; with a key held, the key leads and the assist helps.
    out.steer = inp.steer ? clamp(inp.steer * 0.8 + auto * 0.5, -1, 1) : auto;
  }
  return out;
}
