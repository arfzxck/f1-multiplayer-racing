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
