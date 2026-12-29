import { PHYS } from '../utils/Constants.js';
import { clamp, lerp, smoothstep, wrapAngle } from '../utils/Helpers.js';
import { resolveBarrier } from './Collision.js';

/**
 * Advance one car by dt seconds.
 *
 * The model keeps a world-space velocity and splits it into a forward and a lateral
 * part in the car's frame. The engine and brakes act on the forward part; tyre grip
 * bleeds off the lateral part. Because the heading turns faster than the velocity
 * can follow, the car slides a little in fast corners, and more when grip is reduced
 * (hard cornering, handbrake, grass).
 *
 * Returns the barrier impact speed (0 for none).
 */
export function stepCar(car, inp, track, dt, sensitivity = 1) {
  const P = PHYS;
  const throttle = clamp(inp.throttle || 0, 0, 1);
  const brake = clamp(inp.brake || 0, 0, 1);
  const target = clamp(inp.steer || 0, -1, 1);
  const handbrake = !!inp.handbrake;

  // A quick change of direction (progressive key steering asks for it) moves the wheel faster.
  const swing = inp.quick && target * car.steer < 0 ? 1.8 : 1;
  const rate = (Math.abs(target) < 0.01 ? P.STEER_RETURN : P.STEER_RATE * sensitivity * swing) * dt;
  car.steer += clamp(target - car.steer, -rate, rate);

  const c = Math.cos(car.angle);
  const s = Math.sin(car.angle);
  let vf = car.vx * c + car.vy * s;
  let vl = -car.vx * s + car.vy * c;
  const grass = car.offTrack;

  // Boost: drains while held, then waits out a cooldown before recharging.
  let boosting = false;
  if (inp.boost && throttle > 0 && car.boostEnergy > 0 && (car.boosting || car.boostEnergy >= P.BOOST_MIN)) {
    boosting = true;
    car.boostEnergy = Math.max(0, car.boostEnergy - dt / P.BOOST_DURATION);
    car.boostCooldown = P.BOOST_COOLDOWN;
  } else if (car.boostCooldown > 0) {
    car.boostCooldown -= dt;
  } else {
    car.boostEnergy = Math.min(1, car.boostEnergy + dt / P.BOOST_RECHARGE);
  }
  car.boosting = boosting;

  const vtop = (boosting ? P.VTOP_BOOST : P.VTOP) * (car.tyreK || 1); // worn-out tyres (extreme mode) cut the top speed
  // accK / latK: a stronger engine and more cornering grip for the best computer drivers (1 for everyone else).
  const latK = car.latK || 1;
  const engine = (boosting ? P.ACCEL_BOOST : P.ACCEL) * (grass ? P.GRASS_ENGINE : 1) * (car.accK || 1);
  if (throttle > 0) vf += engine * throttle * clamp(1 - vf / vtop, 0, 1.2) * dt;
  if (vf > vtop) vf -= (vf - vtop) * 1.5 * dt;
  if (brake > 0) {
    if (vf > 15) vf = Math.max(0, vf - P.BRAKE * brake * (car.brakeK || 1) * dt);
    else vf -= P.REVERSE_ACCEL * brake * Math.max(0, 1 + vf / P.REVERSE_VMAX) * dt;
  }
  if (throttle === 0 && brake === 0) {
    const dec = (P.ROLL + P.ROLL_K * Math.abs(vf)) * dt;
    vf = Math.abs(vf) <= dec ? 0 : vf - Math.sign(vf) * dec;
  }
  if (handbrake) {
    const dec = P.HANDBRAKE_DECEL * dt;
    vf = Math.abs(vf) <= dec ? 0 : vf - Math.sign(vf) * dec;
  }
  if (grass) {
    const k = Math.exp(-P.GRASS_DRAG * dt);
    vf *= k;
    vl *= k;
  }

  // Steering lock shrinks with speed so the requested lateral acceleration stays bounded.
  const saMax = Math.min(P.MAX_STEER, Math.atan((P.WHEELBASE * P.LAT_ACC * latK) / Math.max(vf * vf, 1)));
  let omega = (vf / P.WHEELBASE) * Math.tan(car.steer * saMax);
  if (handbrake) omega *= 1.3;
  const demand = Math.abs(vf * omega);
  let grip = lerp(P.GRIP, P.GRIP_DRIFT, smoothstep(P.DRIFT_START * latK, P.DRIFT_FULL * latK, demand));
  if (handbrake) grip = P.GRIP_HANDBRAKE;
  if (grass) grip *= P.GRASS_GRIP;

  // Turn the car, then re-express the (unchanged) world velocity in the new frame.
  const wx = c * vf - s * vl;
  const wy = s * vf + c * vl;
  car.angle = wrapAngle(car.angle + omega * dt);
  const c2 = Math.cos(car.angle);
  const s2 = Math.sin(car.angle);
  const nf = wx * c2 + wy * s2;
  const nl = (-wx * s2 + wy * c2) * Math.exp(-grip * dt);
  car.vx = c2 * nf - s2 * nl;
  car.vy = s2 * nf + c2 * nl;

  car.x += car.vx * dt;
  car.y += car.vy * dt;

  track.nearest(car.x, car.y, car.hint, car.near);
  car.hint = car.near.idx;
  car.offTrack = car.near.dist > track.half + 6 && !track.onPitLane(car.near, true);
  const impact = resolveBarrier(car, track);

  car.throttle = throttle;
  car.braking = brake > 0 && nf > 15;
  car.handbrake = handbrake;
  car.derive();
  car.skidding = car.speed > 90 && (Math.abs(car.vl) > 55 || (handbrake && car.speed > 120));
  return impact;
}
