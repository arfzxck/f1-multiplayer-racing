import { PHYS } from '../utils/Constants.js';

const MAX_SKIDS = 1400;

/** Tyre smoke, grass spray, sparks and skid marks. Purely visual. */
export class Effects {
  constructor() {
    this.particles = [];
    this.skids = new Float32Array(MAX_SKIDS * 4);
    this.skidCount = 0;
    this.skidHead = 0;
    this.skidVersion = 0; // bumped whenever the skid list changes
    this.limit = 260;
    this.enabled = true;
  }

  setQuality(q) {
    this.enabled = q !== 'low';
    this.limit = q === 'high' ? 260 : 120;
    if (!this.enabled) this.clear();
  }

  clear() {
    this.particles.length = 0;
    this.skidCount = 0;
    this.skidHead = 0;
    this.skidVersion++;
  }

  spawn(kind, x, y, vx, vy, size, life) {
    if (!this.enabled || this.particles.length >= this.limit) return;
    this.particles.push({ kind, x, y, vx, vy, size, life, max: life });
  }

  addSkid(x1, y1, x2, y2) {
    const i = this.skidHead * 4;
    this.skids[i] = x1;
    this.skids[i + 1] = y1;
    this.skids[i + 2] = x2;
    this.skids[i + 3] = y2;
    this.skidHead = (this.skidHead + 1) % MAX_SKIDS;
    if (this.skidCount < MAX_SKIDS) this.skidCount++;
    this.skidVersion++;
  }

  /** Emit effects for one car for this frame. */
  car(car, dt) {
    if (!this.enabled) return;
    const c = Math.cos(car.angle);
    const s = Math.sin(car.angle);
    const rx = car.x - c * 12;
    const ry = car.y - s * 12;
    const rlx = rx + s * 8;
    const rly = ry - c * 8;
    const rrx = rx - s * 8;
    const rry = ry + c * 8;
    const fx = car.fx;

    if (car.skidding && !car.offTrack) {
      if (fx.rl && Math.hypot(rlx - fx.rl.x, rly - fx.rl.y) < 60) {
        this.addSkid(fx.rl.x, fx.rl.y, rlx, rly);
        this.addSkid(fx.rr.x, fx.rr.y, rrx, rry);
      }
      fx.rl = { x: rlx, y: rly };
      fx.rr = { x: rrx, y: rry };
      if (Math.random() < dt * 40) {
        const side = Math.random() < 0.5;
        this.spawn('smoke', side ? rlx : rrx, side ? rly : rry, car.vx * 0.15 + (Math.random() - 0.5) * 30, car.vy * 0.15 + (Math.random() - 0.5) * 30, 7 + Math.random() * 6, 0.7 + Math.random() * 0.4);
      }
    } else {
      fx.rl = null;
      fx.rr = null;
    }

    if (car.offTrack && car.speed > 60 && Math.random() < dt * 30) {
      this.spawn('dirt', rx + (Math.random() - 0.5) * 14, ry + (Math.random() - 0.5) * 14, -car.vx * 0.2 + (Math.random() - 0.5) * 60, -car.vy * 0.2 + (Math.random() - 0.5) * 60, 3 + Math.random() * 3, 0.45);
    }
    // Launch haze: hard on the throttle from low speed.
    if (car.throttle > 0.5 && car.speed < PHYS.VTOP * 0.3 && car.speed > 8 && Math.random() < dt * 22) {
      this.spawn('smoke', rx, ry, -c * 30 + (Math.random() - 0.5) * 20, -s * 30 + (Math.random() - 0.5) * 20, 5 + Math.random() * 4, 0.5);
    }
    if (car.boosting && Math.random() < dt * 50) {
      const ex = car.x - c * 24;
      const ey = car.y - s * 24;
      this.spawn('flame', ex, ey, car.vx * 0.5 - c * 90 + (Math.random() - 0.5) * 40, car.vy * 0.5 - s * 90 + (Math.random() - 0.5) * 40, 4 + Math.random() * 3, 0.28);
    }
  }

  sparks(x, y, strength) {
    const n = Math.min(14, 4 + Math.floor(strength / 40));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 80 + Math.random() * 220;
      this.spawn('spark', x, y, Math.cos(a) * v, Math.sin(a) * v, 1.6 + Math.random() * 1.6, 0.25 + Math.random() * 0.25);
    }
  }

  update(dt) {
    const ps = this.particles;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.life -= dt;
      if (p.life <= 0) {
        ps[i] = ps[ps.length - 1];
        ps.pop();
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const drag = Math.exp(-2.5 * dt);
      p.vx *= drag;
      p.vy *= drag;
      if (p.kind === 'smoke') p.size += 22 * dt;
    }
  }

  drawSkids(ctx) {
    if (!this.skidCount) return;
    ctx.strokeStyle = 'rgba(8,8,10,0.34)';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const a = this.skids;
    for (let k = 0; k < this.skidCount; k++) {
      const i = k * 4;
      ctx.moveTo(a[i], a[i + 1]);
      ctx.lineTo(a[i + 2], a[i + 3]);
    }
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  drawParticles(ctx) {
    for (const p of this.particles) {
      const u = p.life / p.max;
      if (p.kind === 'smoke') ctx.fillStyle = `rgba(225,225,230,${0.26 * u})`;
      else if (p.kind === 'dirt') ctx.fillStyle = `rgba(74,104,48,${0.8 * u})`;
      else if (p.kind === 'flame') ctx.fillStyle = `rgba(${90 + 165 * u},${200 * u + 40},255,${0.75 * u})`;
      else ctx.fillStyle = `rgba(255,${180 + 60 * u},90,${u})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
