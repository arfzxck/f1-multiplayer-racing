import { PHYS, colorById } from '../utils/Constants.js';
import { clamp } from '../utils/Helpers.js';
import { SPRITE_H, SPRITE_W, carSprite } from './CarSprites.js';

const ASPHALT = '#2a2c33';
const GRASS_OUT = '#1f5a2a';
const GRASS_RUNOFF = '#2f7d3a';

/** Draws the circuit, scenery, cars and effects to the game canvas. */
export class Renderer {
  constructor(canvas, track) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.track = track;
    this.quality = 'high';
    this.vw = 1;
    this.vh = 1;
    this.dpr = 1;
    this._buildPaths();
    this._buildPatterns();
  }

  setQuality(q) {
    this.quality = q;
    this.resize();
  }

  resize() {
    const cap = this.quality === 'high' ? 2 : this.quality === 'medium' ? 1.5 : 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, cap);
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.canvas.width = Math.round(this.vw * this.dpr);
    this.canvas.height = Math.round(this.vh * this.dpr);
  }

  _buildPaths() {
    const t = this.track;
    const loop = new Path2D();
    loop.moveTo(t.px[0], t.py[0]);
    for (let i = 1; i < t.n; i++) loop.lineTo(t.px[i], t.py[i]);
    loop.closePath();
    this.loop = loop;

    // Kerbs run through each corner, a little past both ends.
    this.kerbs = t.cornerRanges.map((r) => {
      const p = new Path2D();
      const a = r.start - 5;
      const b = r.end + 5;
      for (let k = a; k <= b; k++) {
        const i = ((k % t.n) + t.n) % t.n;
        if (k === a) p.moveTo(t.px[i], t.py[i]);
        else p.lineTo(t.px[i], t.py[i]);
      }
      return p;
    });
  }

  _buildPatterns() {
    const make = (w, h, draw) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      draw(c.getContext('2d'));
      return this.ctx.createPattern(c, 'repeat');
    };
    // Mown stripes for the outfield.
    this.grassPattern = make(240, 240, (g) => {
      g.fillStyle = GRASS_OUT;
      g.fillRect(0, 0, 240, 240);
      g.fillStyle = 'rgba(255,255,255,0.035)';
      g.fillRect(0, 0, 120, 240);
      g.fillStyle = 'rgba(0,0,0,0.05)';
      for (let i = 0; i < 90; i++) g.fillRect((i * 67) % 240, (i * 131) % 240, 3, 3);
    });
    // Speckled asphalt.
    this.asphaltPattern = make(128, 128, (g) => {
      g.fillStyle = ASPHALT;
      g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 260; i++) {
        g.fillStyle = i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.09)';
        g.fillRect((i * 53) % 128, (i * 97) % 128, 2, 2);
      }
    });
  }

  /**
   * @param {object} v view: { camera, cars: [{car, isMe, connected, label}], effects, lights, time, speedFx }
   */
  render(v) {
    const ctx = this.ctx;
    const cam = v.camera;
    const zoom = cam.zoom;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = GRASS_OUT;
    ctx.fillRect(0, 0, this.vw, this.vh);

    // World transform
    const ox = this.vw / 2 - (cam.x + cam.sx) * zoom;
    const oy = this.vh / 2 - (cam.y + cam.sy) * zoom;
    ctx.setTransform(this.dpr * zoom, 0, 0, this.dpr * zoom, this.dpr * ox, this.dpr * oy);
    const view = {
      x0: cam.x - this.vw / 2 / zoom - 80,
      y0: cam.y - this.vh / 2 / zoom - 80,
      x1: cam.x + this.vw / 2 / zoom + 80,
      y1: cam.y + this.vh / 2 / zoom + 80,
    };
    const visible = (x, y, r) => x + r > view.x0 && x - r < view.x1 && y + r > view.y0 && y - r < view.y1;

    ctx.fillStyle = this.grassPattern;
    ctx.fillRect(view.x0, view.y0, view.x1 - view.x0, view.y1 - view.y0);

    this._lake(ctx, visible);
    this._track(ctx);
    this._markings(ctx, visible);
    if (v.effects) v.effects.drawSkids(ctx);
    this._buildingsLow(ctx, visible);

    for (const item of v.cars) if (!item.isMe) this._car(ctx, item, v.time);
    for (const item of v.cars) if (item.isMe) this._car(ctx, item, v.time);
    if (v.effects) v.effects.drawParticles(ctx);

    this._scenery(ctx, visible);
    this._gantry(ctx, v.lights);
    for (const item of v.cars) if (item.label) this._label(ctx, item, zoom);

    // Screen-space speed effects
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (v.speedFx && v.speedFx.amount > 0.02 && this.quality !== 'low') this._speedLines(ctx, v.speedFx, v.time);
  }

  _track(ctx) {
    const t = this.track;
    const loop = this.loop;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';

    // Barrier: a white wall with red blocks, visible as a band outside the run-off.
    ctx.lineWidth = 2 * t.limit + 22;
    ctx.strokeStyle = '#0d0e11';
    ctx.stroke(loop);
    ctx.lineWidth = 2 * t.limit + 16;
    ctx.strokeStyle = '#e4e7ec';
    ctx.stroke(loop);
    if (this.quality !== 'low') {
      ctx.setLineDash([46, 46]);
      ctx.strokeStyle = '#c8102e';
      ctx.stroke(loop);
      ctx.setLineDash([]);
    }
    // Run-off grass
    ctx.lineWidth = 2 * t.limit;
    ctx.strokeStyle = GRASS_RUNOFF;
    ctx.stroke(loop);
    ctx.lineWidth = 2 * t.limit - 44;
    ctx.strokeStyle = '#348a40';
    ctx.stroke(loop);

    // Kerbs (red and white) at the corners
    ctx.lineWidth = 2 * t.half + 30;
    ctx.strokeStyle = '#f2f2f2';
    for (const k of this.kerbs) ctx.stroke(k);
    ctx.setLineDash([24, 24]);
    ctx.strokeStyle = '#d5152f';
    for (const k of this.kerbs) ctx.stroke(k);
    ctx.setLineDash([]);

    // White edge lines, then the asphalt itself
    ctx.lineWidth = 2 * t.half + 6;
    ctx.strokeStyle = '#eceef2';
    ctx.stroke(loop);
    ctx.lineWidth = 2 * t.half;
    ctx.strokeStyle = this.quality === 'low' ? ASPHALT : this.asphaltPattern;
    ctx.stroke(loop);
    // Rubbered-in racing line
    ctx.lineWidth = 64;
    ctx.strokeStyle = 'rgba(0,0,0,0.13)';
    ctx.stroke(loop);
  }

  _markings(ctx, visible) {
    const t = this.track;
    // Direction arrows
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    for (const a of t.arrows) {
      if (!visible(a.x, a.y, 60)) continue;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(a.angle);
      for (let k = 0; k < 3; k++) {
        const x = k * 26 - 26;
        ctx.beginPath();
        ctx.moveTo(x + 16, 0);
        ctx.lineTo(x, -22);
        ctx.lineTo(x - 9, -22);
        ctx.lineTo(x + 7, 0);
        ctx.lineTo(x - 9, 22);
        ctx.lineTo(x, 22);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Start / finish line: chequered strip across the road
    const p = t.pointAt(0);
    if (visible(p.x, p.y, 700)) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.atan2(p.ty, p.tx));
      const sq = 10;
      const rows = Math.round((2 * t.half) / sq);
      for (let col = 0; col < 2; col++) {
        for (let r = 0; r < rows; r++) {
          ctx.fillStyle = (r + col) % 2 ? '#101114' : '#f4f4f4';
          ctx.fillRect(-sq + col * sq, -t.half + r * sq, sq, sq);
        }
      }
      ctx.restore();
      // Grid boxes
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 2.5;
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '700 15px "Titillium Web", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < 6; i++) {
        const s = t.gridSlot(i);
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(s.angle);
        ctx.beginPath();
        ctx.moveTo(18, -17);
        ctx.lineTo(29, -17);
        ctx.lineTo(29, 17);
        ctx.lineTo(18, 17);
        ctx.stroke();
        ctx.fillText(String(i + 1), 42, 1);
        ctx.restore();
      }
    }
  }

  _lake(ctx, visible) {
    const l = this.track.lake;
    if (!visible(l.x, l.y, l.rx + 30)) return;
    ctx.fillStyle = '#b9a56a';
    ctx.beginPath();
    ctx.ellipse(l.x, l.y, l.rx + 16, l.ry + 16, 0, 0, Math.PI * 2);
    ctx.fill();
    const g = ctx.createRadialGradient(l.x - 80, l.y - 40, 20, l.x, l.y, l.rx);
    g.addColorStop(0, '#3f9bd6');
    g.addColorStop(1, '#1d5f96');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(l.x, l.y, l.rx, l.ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  _buildingsLow(ctx, visible) {
    for (const b of this.track.buildings) {
      if (!visible(b.x + b.w / 2, b.y + b.h / 2, Math.max(b.w, b.h))) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(b.x + 10, b.y + 12, b.w, b.h);
      if (b.kind === 'pit') {
        ctx.fillStyle = '#3a3d46';
        ctx.fillRect(b.x, b.y - 46, b.w, 46); // pit apron
        ctx.fillStyle = '#c9ced6';
        ctx.fillRect(b.x, b.y, b.w, b.h);
        const bays = Math.floor(b.w / 95);
        for (let i = 0; i < bays; i++) {
          ctx.fillStyle = '#23252b';
          ctx.fillRect(b.x + 10 + i * 95, b.y, 75, 30);
          ctx.fillStyle = colorById(['red', 'blue', 'yellow', 'green', 'purple', 'white'][i % 6]).hex;
          ctx.fillRect(b.x + 10 + i * 95, b.y + 30, 75, 6);
        }
        ctx.fillStyle = '#9aa1ad';
        ctx.fillRect(b.x, b.y + b.h - 26, b.w, 26);
      } else {
        ctx.fillStyle = '#b7bcc6';
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.fillStyle = '#8b919d';
        ctx.fillRect(b.x + 14, b.y + 14, b.w - 28, b.h - 28);
        ctx.fillStyle = '#c8102e';
        ctx.fillRect(b.x, b.y, b.w, 8);
      }
    }
  }

  _scenery(ctx, visible) {
    const t = this.track;
    const detailed = this.quality !== 'low';
    for (const g of t.grandstands) {
      if (!visible(g.x + g.w / 2, g.y + g.h / 2, Math.max(g.w, g.h))) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(g.x + 12, g.y + 14, g.w, g.h);
      ctx.fillStyle = '#4a4e59';
      ctx.fillRect(g.x, g.y, g.w, g.h);
      if (detailed) {
        // Crowd: rows of coloured dots
        const cols = ['#e3122b', '#f1f3f6', '#ffd21a', '#1f6dff', '#19c463', '#9a4dff', '#ff8a3d'];
        const step = 13;
        let k = 0;
        for (let y = g.y + 12; y < g.y + g.h - 8; y += step) {
          for (let x = g.x + 10; x < g.x + g.w - 6; x += step) {
            ctx.fillStyle = cols[(k * 7 + ((x * 3 + y * 5) | 0)) % cols.length];
            ctx.fillRect(x, y, 6, 6);
            k++;
          }
        }
      }
      // Roof banner
      ctx.fillStyle = '#15161a';
      if (g.vertical) ctx.fillRect(g.x + g.w - 34, g.y, 34, g.h);
      else ctx.fillRect(g.x, g.y, g.w, 30);
      ctx.fillStyle = '#f1f3f6';
      ctx.font = '700 20px "Titillium Web", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.save();
      if (g.vertical) {
        ctx.translate(g.x + g.w - 17, g.y + g.h / 2);
        ctx.rotate(Math.PI / 2);
      } else {
        ctx.translate(g.x + g.w / 2, g.y + 16);
      }
      ctx.fillText(g.label, 0, 0, (g.vertical ? g.h : g.w) - 24);
      ctx.restore();
    }
    for (const tr of t.trees) {
      if (!visible(tr.x, tr.y, tr.r + 12)) continue;
      if (detailed) {
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.beginPath();
        ctx.arc(tr.x + 8, tr.y + 10, tr.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = tr.tone > 0.5 ? '#174d20' : '#1c5a26';
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = tr.tone > 0.5 ? '#236b2e' : '#2a7a35';
      ctx.beginPath();
      ctx.arc(tr.x - tr.r * 0.22, tr.y - tr.r * 0.24, tr.r * 0.62, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Start gantry over the line. lights: { red: 0..3, green: bool } */
  _gantry(ctx, lights) {
    const t = this.track;
    const p = t.pointAt(0);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(p.ty, p.tx));
    const w = t.half + 34;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(-2, -w + 8, 30, 2 * w);
    ctx.fillStyle = '#1a1b20';
    ctx.fillRect(-14, -w, 24, 2 * w);
    ctx.fillStyle = '#c8102e';
    ctx.fillRect(-14, -w, 24, 10);
    ctx.fillRect(-14, w - 10, 24, 10);
    const red = lights ? lights.red : 0;
    const green = lights ? lights.green : false;
    for (let i = 0; i < 3; i++) {
      const y = (i - 1) * 30;
      ctx.fillStyle = '#050506';
      ctx.beginPath();
      ctx.arc(-2, y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = green ? '#27e36a' : i < red ? '#ff2038' : '#33181b';
      ctx.beginPath();
      ctx.arc(-2, y, 6.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _car(ctx, item, time) {
    const car = item.car;
    const alpha = item.connected === false ? 0.38 : 1;
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle);
    ctx.globalAlpha = alpha;
    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(1.5, 3, 23, 9.5, 0, 0, Math.PI * 2);
    ctx.fill();

    if (car.boosting) {
      const len = 16 + Math.sin(time * 60 + car.x) * 4 + Math.random() * 6;
      const g = ctx.createLinearGradient(-23, 0, -23 - len, 0);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.35, 'rgba(90,190,255,0.85)');
      g.addColorStop(1, 'rgba(60,80,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-22, -3.2);
      ctx.lineTo(-23 - len, 0);
      ctx.lineTo(-22, 3.2);
      ctx.closePath();
      ctx.fill();
    } else if (car.throttle > 0.5 && this.quality !== 'low') {
      ctx.fillStyle = `rgba(255,150,60,${0.25 + Math.random() * 0.25})`;
      ctx.beginPath();
      ctx.ellipse(-24, 0, 2.5 + Math.random() * 2, 1.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Front wheels show the steering angle
    ctx.drawImage(carSprite(car.color, car.design), -SPRITE_W / 2, -SPRITE_H / 2, SPRITE_W, SPRITE_H);
    if (Math.abs(car.steer) > 0.05) {
      ctx.fillStyle = '#111216';
      for (const y of [-8.6, 8.6]) {
        ctx.save();
        ctx.translate(13, y);
        ctx.rotate(car.steer * 0.42);
        ctx.beginPath();
        ctx.roundRect(-4.5, -2.4, 9, 4.8, 1.5);
        ctx.fill();
        ctx.restore();
      }
    }
    if (car.braking) {
      ctx.fillStyle = 'rgba(255,40,40,0.95)';
      ctx.fillRect(-24, -2.5, 2, 5);
      ctx.fillStyle = 'rgba(255,40,40,0.25)';
      ctx.beginPath();
      ctx.arc(-24, 0, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _label(ctx, item, zoom) {
    const car = item.car;
    const s = 1 / zoom; // constant size on screen
    ctx.save();
    ctx.translate(car.x, car.y - 30 - 8 * s);
    ctx.scale(s, s);
    ctx.font = '700 12px "Titillium Web", Arial, sans-serif';
    const text = item.label;
    const w = ctx.measureText(text).width + 24;
    ctx.globalAlpha = item.connected === false ? 0.55 : 0.92;
    ctx.fillStyle = item.isMe ? 'rgba(227,18,43,0.92)' : 'rgba(12,13,16,0.82)';
    ctx.beginPath();
    ctx.roundRect(-w / 2, -10, w, 19, 4);
    ctx.fill();
    ctx.fillStyle = colorById(car.color).hex;
    ctx.fillRect(-w / 2 + 5, -5, 5, 9);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, -w / 2 + 15, 0);
    ctx.restore();
  }

  _speedLines(ctx, fx, time) {
    const { vw, vh } = this;
    const a = clamp(fx.amount, 0, 1);
    const dx = Math.cos(fx.angle);
    const dy = Math.sin(fx.angle);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = fx.boost ? `rgba(150,210,255,${0.3 * a})` : `rgba(255,255,255,${0.16 * a})`;
    ctx.beginPath();
    const n = fx.boost ? 26 : 16;
    for (let i = 0; i < n; i++) {
      // Stable pseudo-random streaks that drift against the direction of travel.
      const seed = i * 127.1;
      const phase = (time * (1.4 + (i % 5) * 0.25) + seed) % 1;
      const bx = ((Math.sin(seed) * 43758.5) % 1 + 1) % 1;
      const by = ((Math.sin(seed * 1.7) * 24634.6) % 1 + 1) % 1;
      // Keep the middle of the screen clear.
      const ex = bx < 0.5 ? bx * 0.5 : 0.75 + (bx - 0.5) * 0.5;
      const x = ex * vw - dx * phase * 260;
      const y = by * vh - dy * phase * 260;
      const len = 50 + a * 90;
      ctx.moveTo(x, y);
      ctx.lineTo(x - dx * len, y - dy * len);
    }
    ctx.stroke();
    if (fx.boost) {
      const g = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.35, vw / 2, vh / 2, Math.max(vw, vh) * 0.72);
      g.addColorStop(0, 'rgba(40,120,255,0)');
      g.addColorStop(1, `rgba(40,120,255,${0.2 * a})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, vw, vh);
    }
  }
}

export const speedToKmh = (v) => Math.round(Math.abs(v) * PHYS.KMH);
