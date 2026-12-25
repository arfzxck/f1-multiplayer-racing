// Test-only driver that follows the centreline. Used to exercise physics, laps and the
// network protocol in automated tests. It is not part of the game build.
import { PHYS } from '../src/utils/Constants.js';
import { clamp, wrapAngle } from '../src/utils/Helpers.js';

const p = {};
export function botInput(car, track, skill = 1) {
  const speed = car.speed;
  track.pointAt(car.near.s + 70 + speed * 0.25, p);
  const da = wrapAngle(Math.atan2(p.y - car.y, p.x - car.x) - car.angle);
  let target = PHYS.VTOP * skill;
  for (let d = 0; d <= 720; d += 30) {
    track.pointAt(car.near.s + d, p);
    const k = Math.abs(track.curv[p.idx]);
    if (k > 0) {
      const vc = Math.sqrt((PHYS.LAT_ACC * 0.8) / k) * skill;
      target = Math.min(target, Math.sqrt(vc * vc + 2 * PHYS.BRAKE * 0.7 * d));
    }
  }
  return { throttle: speed < target ? 1 : 0, brake: speed > target + 20 ? 1 : 0, steer: clamp(da * 3, -1, 1), handbrake: false, boost: false };
}

const q = {};
/**
 * Test driver that also makes its pit stop: it steers into the pit road when `wants()`
 * says so and the stop is still owed, and follows the pit road back out afterwards.
 * It only steers and uses the pedals, like a player; the game does the speed limit and the halt.
 */
export function makePitBot(race, track, wants = () => true, skill = 1) {
  let run = false;
  return () => {
    const car = race.me.car;
    const inp = botInput(car, track, skill);
    const p = track.pit;
    if (!p || (race.mode !== 'hard' && race.mode !== 'extreme')) return inp;
    const ds = track.lineDs(car.near.s);
    if (!run && (race.mode === 'extreme' || race.canPit) && wants(race) && ds > -p.before - 300 && ds < -p.before - 100) run = true;
    if (run && ds > p.after - 20 && ds < p.after + 400) run = false;
    if (!run) return inp;
    const look = 50 + car.speed * 0.22;
    track.pointAt(car.near.s + look, q);
    const off = track.pitOffset(ds + look);
    const da = wrapAngle(Math.atan2(q.y + q.tx * off - car.y, q.x - q.ty * off - car.x) - car.angle);
    // Lift for the entry like a careful driver; flat out otherwise (the limiter holds the car back).
    const target = ds < -p.before + 150 ? Math.sqrt(240 * 240 + 2 * 700 * Math.max(0, -p.before - ds)) : PHYS.VTOP;
    return { throttle: car.speed < target ? 1 : 0, brake: car.speed > target + 20 ? 1 : 0, steer: clamp(da * 3, -1, 1), handbrake: false, boost: false };
  };
}
