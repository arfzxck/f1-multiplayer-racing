// Progressive steering for on/off controls (keyboard keys and the on-screen arrows).
// No DOM access here: this file is also loaded by the Node tests.
//
// A key is either down or up, but a driver wants small corrections as well as full lock:
//   - a short tap asks for part of the lock, holding the key builds up to full lock;
//   - at low speed (hairpins, the pit box) the build-up is skipped: full lock at once;
//   - pressing the other key while turning swings straight across (no build-up), and the
//     car is told to move the wheel faster, so a left-right flick is quick.
import { clamp, smoothstep } from '../utils/Helpers.js';

export const KEY_STEER = {
  START: 0.6, // part of the lock a fresh press gives at speed
  BUILD_S: 0.18, // seconds of holding to reach full lock
  SLOW: 120, // below this speed a press is full lock at once
  FAST: 320, // from this speed a press starts at START
};

export class KeySteer {
  constructor() {
    this.dir = 0;
    this.held = 0;
    this.swing = false;
  }

  reset() {
    this.dir = 0;
    this.held = 0;
    this.swing = false;
  }

  /**
   * dir: -1 (left), 0 or 1 (right) from the keys; dt in seconds; speed of the car.
   * Returns { steer, quick }: the steering wanted (-1..1) and whether the wheel should
   * move fast (a change of direction).
   */
  update(dir, dt, speed) {
    if (dir !== this.dir) {
      // From one side straight to the other: no build-up, the driver means it.
      this.swing = dir !== 0 && this.dir !== 0;
      this.dir = dir;
      this.held = this.swing ? KEY_STEER.BUILD_S * 0.6 : 0;
    } else if (dir !== 0) {
      this.held += dt;
    }
    if (dir === 0) {
      this.swing = false;
      return { steer: 0, quick: false };
    }
    const start = KEY_STEER.START + (1 - KEY_STEER.START) * (1 - smoothstep(KEY_STEER.SLOW, KEY_STEER.FAST, speed));
    const amount = start + (1 - start) * smoothstep(0, KEY_STEER.BUILD_S, this.held);
    const quick = this.swing && this.held < KEY_STEER.BUILD_S;
    return { steer: clamp(dir * amount, -1, 1), quick };
  }
}
