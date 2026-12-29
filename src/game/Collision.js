import { PHYS } from '../utils/Constants.js';

/**
 * Keep the car inside the barriers: the walls on both sides of the track, and around
 * the pit road and its pit wall.
 * Returns the impact speed (0 when there was no hit).
 */
export function resolveBarrier(car, track) {
  const near = car.near;
  const to = track.fit(near, PHYS.CAR_RADIUS);
  if (to === near.dist) return 0;
  const over = near.dist - to; // positive: pushed back towards the centreline
  const sgn = over > 0 ? 1 : -1;
  car.x -= near.nx * over;
  car.y -= near.ny * over;
  near.dist = to;
  const vn = (car.vx * near.nx + car.vy * near.ny) * sgn;
  if (vn <= 0) return 0;
  car.vx -= (1 + PHYS.RESTITUTION) * vn * near.nx * sgn;
  car.vy -= (1 + PHYS.RESTITUTION) * vn * near.ny * sgn;
  // Scraping along a wall costs speed too.
  const scrub = 1 - Math.min(0.35, vn / 900);
  car.vx *= scrub;
  car.vy *= scrub;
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

/**
 * Car-to-car contact when one machine runs both cars (a VS AI race): both cars move,
 * each takes half the overlap and an equal and opposite share of the bounce.
 * Returns the closing speed (0 when there was no hit).
 */
export function resolvePair(a, b) {
  const dx0 = a.x - b.x;
  const dy0 = a.y - b.y;
  const reach = 2 * (PHYS.CAR_RADIUS + PHYS.CAR_CIRCLE_OFFSET);
  if (dx0 * dx0 + dy0 * dy0 > reach * reach) return 0;
  let impact = 0;
  const minDist = PHYS.CAR_RADIUS * 2;
  for (let i = -1; i <= 1; i += 2) {
    for (let k = -1; k <= 1; k += 2) {
      const dx = circleX(a, i) - circleX(b, k);
      const dy = circleY(a, i) - circleY(b, k);
      const d = Math.hypot(dx, dy);
      if (d >= minDist || d < 1e-4) continue;
      const nx = dx / d;
      const ny = dy / d;
      const half = (minDist - d) / 2;
      a.x += nx * half;
      a.y += ny * half;
      b.x -= nx * half;
      b.y -= ny * half;
      const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (rel < 0) {
        const j = -(1 + PHYS.RESTITUTION) * rel * 0.5;
        a.vx += nx * j;
        a.vy += ny * j;
        b.vx -= nx * j;
        b.vy -= ny * j;
        impact = Math.max(impact, -rel);
      }
    }
  }
  return impact;
}
