import { PHYS } from '../utils/Constants.js';

/**
 * Keep the car inside the barriers. The barrier is the set of points further than
 * the track limit from the centreline (wider beside the pit lane), which matches how
 * the track is drawn.
 * Returns the impact speed (0 when there was no hit).
 */
export function resolveBarrier(car, track) {
  const near = car.near;
  const max = track.limitAt(near) - PHYS.CAR_RADIUS;
  if (near.dist <= max) return 0;
  const over = near.dist - max;
  car.x -= near.nx * over;
  car.y -= near.ny * over;
  const vn = car.vx * near.nx + car.vy * near.ny;
  if (vn <= 0) return 0;
  car.vx -= (1 + PHYS.RESTITUTION) * vn * near.nx;
  car.vy -= (1 + PHYS.RESTITUTION) * vn * near.ny;
  // Scraping along a wall costs speed too.
  const scrub = 1 - Math.min(0.35, vn / 900);
  car.vx *= scrub;
  car.vy *= scrub;
  near.dist = max;
  return vn;
}

const circleX = (car, k) => car.x + Math.cos(car.angle) * PHYS.CAR_CIRCLE_OFFSET * k;
const circleY = (car, k) => car.y + Math.sin(car.angle) * PHYS.CAR_CIRCLE_OFFSET * k;

/**
 * Car-to-car contact. Each client only moves its own car: the other player's client
 * resolves the same contact for their car, so each side takes half of the bounce.
 * Returns the closing speed (0 when there was no hit).
 */
export function resolveCarCar(me, other) {
  const dx0 = me.x - other.x;
  const dy0 = me.y - other.y;
  const reach = 2 * (PHYS.CAR_RADIUS + PHYS.CAR_CIRCLE_OFFSET);
  if (dx0 * dx0 + dy0 * dy0 > reach * reach) return 0;
  let impact = 0;
  const minDist = PHYS.CAR_RADIUS * 2;
  for (let a = -1; a <= 1; a += 2) {
    for (let b = -1; b <= 1; b += 2) {
      const dx = circleX(me, a) - circleX(other, b);
      const dy = circleY(me, a) - circleY(other, b);
      const d = Math.hypot(dx, dy);
      if (d >= minDist || d < 1e-4) continue;
      const nx = dx / d;
      const ny = dy / d;
      const push = minDist - d;
      me.x += nx * push;
      me.y += ny * push;
      const rel = (me.vx - other.vx) * nx + (me.vy - other.vy) * ny;
      if (rel < 0) {
        const j = -(1 + PHYS.RESTITUTION) * rel * 0.5;
        me.vx += nx * j;
        me.vy += ny * j;
        impact = Math.max(impact, -rel);
      }
    }
  }
  return impact;
}
