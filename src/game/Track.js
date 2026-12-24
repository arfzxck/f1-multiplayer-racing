import { TRACK } from '../utils/Constants.js';
import { clamp, mulberry32 } from '../utils/Helpers.js';

// "Kestrel Ring": an original fictional circuit, run clockwise.
// Each vertex is a corner of a polygon; the corner is rounded with the given radius,
// which gives true straights joined by circular arcs.
const VERTS = [
  { x: 700, y: 600, r: 300, name: 'Falcon Sweep' },
  { x: 4600, y: 600, r: 280, name: 'Turn 1' },
  { x: 4400, y: 1500, r: 200, name: 'Anvil' },
  { x: 3700, y: 1500, r: 170, name: 'Switchback' },
  { x: 3700, y: 2200, r: 200, name: 'Quarry' },
  { x: 4800, y: 2200, r: 180, name: 'Harbour' },
  { x: 4800, y: 3200, r: 180, name: 'Needle Hairpin' },
  { x: 4440, y: 3200, r: 180, name: 'Needle Hairpin' },
  { x: 4440, y: 2640, r: 150, name: 'Latch' },
  { x: 3100, y: 2640, r: 220, name: 'Dive' },
  { x: 2500, y: 3300, r: 220, name: 'Dive Exit' },
  { x: 1000, y: 3300, r: 260, name: 'Long Left' },
  { x: 1000, y: 2300, r: 180, name: 'Infield 1' },
  { x: 2000, y: 2300, r: 170, name: 'Infield 2' },
  { x: 2000, y: 1500, r: 200, name: 'Crest' },
  { x: 700, y: 1300, r: 200, name: 'Gate' },
];

const LOCAL_WINDOW = 45; // samples searched around the previous position

export class Track {
  constructor() {
    this.name = 'Kestrel Ring';
    this.half = TRACK.HALF_WIDTH;
    this.limit = TRACK.HALF_WIDTH + TRACK.RUNOFF;
    this.sectors = TRACK.SECTORS;
    this._build();
    this._buildDecor();
  }

  _build() {
    const n = VERTS.length;
    const corners = VERTS.map((cur, i) => {
      const prev = VERTS[(i - 1 + n) % n];
      const next = VERTS[(i + 1) % n];
      let d1x = cur.x - prev.x;
      let d1y = cur.y - prev.y;
      const l1 = Math.hypot(d1x, d1y);
      d1x /= l1;
      d1y /= l1;
      let d2x = next.x - cur.x;
      let d2y = next.y - cur.y;
      const l2 = Math.hypot(d2x, d2y);
      d2x /= l2;
      d2y /= l2;
      // Signed deflection. Positive is a right-hand turn (screen y points down).
      const phi = Math.atan2(d1x * d2y - d1y * d2x, d1x * d2x + d1y * d2y);
      const t = cur.r * Math.tan(Math.abs(phi) / 2);
      const sgn = Math.sign(phi) || 1;
      const ax = cur.x - d1x * t;
      const ay = cur.y - d1y * t;
      const bx = cur.x + d2x * t;
      const by = cur.y + d2y * t;
      const cx = ax - d1y * cur.r * sgn;
      const cy = ay + d1x * cur.r * sgn;
      return { ax, ay, bx, by, cx, cy, r: cur.r, phi, t, l1, l2, a0: Math.atan2(ay - cy, ax - cx) };
    });
    this.cornerGeometry = corners;

    const px = [];
    const py = [];
    const cornerRanges = [];
    const STEP = TRACK.SAMPLE_STEP;
    const line = (x0, y0, x1, y1) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 1) return;
      const k = Math.max(1, Math.round(len / STEP));
      for (let j = 0; j < k; j++) {
        px.push(x0 + ((x1 - x0) * j) / k);
        py.push(y0 + ((y1 - y0) * j) / k);
      }
    };
    const arc = (c) => {
      const len = Math.abs(c.phi) * c.r;
      const k = Math.max(2, Math.round(len / STEP));
      const start = px.length;
      for (let j = 0; j < k; j++) {
        const a = c.a0 + (c.phi * j) / k;
        px.push(c.cx + Math.cos(a) * c.r);
        py.push(c.cy + Math.sin(a) * c.r);
      }
      cornerRanges.push({ start, end: px.length, dir: Math.sign(c.phi), r: c.r });
    };

    // Sampling starts on the start/finish line so that s = 0 is the line.
    const sx = TRACK.START_X;
    const sy = VERTS[0].y;
    line(sx, sy, corners[1].ax, corners[1].ay);
    for (let i = 1; i <= n; i++) {
      const c = corners[i % n];
      arc(c);
      if (i < n) {
        const nx = corners[(i + 1) % n];
        line(c.bx, c.by, nx.ax, nx.ay);
      } else {
        line(c.bx, c.by, sx, sy);
      }
    }

    const count = px.length;
    this.n = count;
    this.px = Float64Array.from(px);
    this.py = Float64Array.from(py);
    this.cum = new Float64Array(count + 1);
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      this.cum[i + 1] = this.cum[i] + Math.hypot(this.px[j] - this.px[i], this.py[j] - this.py[i]);
    }
    this.length = this.cum[count];
    this.sectorLength = this.length / this.sectors;

    this.tx = new Float64Array(count);
    this.ty = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i - 1 + count) % count;
      const b = (i + 1) % count;
      const dx = this.px[b] - this.px[a];
      const dy = this.py[b] - this.py[a];
      const l = Math.hypot(dx, dy) || 1;
      this.tx[i] = dx / l;
      this.ty[i] = dy / l;
    }
    // Signed curvature per sample (1 / radius), used by kerb placement and the test driver.
    this.curv = new Float64Array(count);
    for (const r of cornerRanges) {
      for (let i = r.start; i < r.end; i++) this.curv[i] = r.dir / r.r;
    }
    this.cornerRanges = cornerRanges;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      minX = Math.min(minX, this.px[i]);
      maxX = Math.max(maxX, this.px[i]);
      minY = Math.min(minY, this.py[i]);
      maxY = Math.max(maxY, this.py[i]);
    }
    const m = this.limit + 260;
    this.bounds = { minX: minX - m, minY: minY - m, maxX: maxX + m, maxY: maxY + m };
  }

  _segment(i0, x, y, out) {
    const n = this.n;
    const i1 = (i0 + 1) % n;
    const ex = this.px[i1] - this.px[i0];
    const ey = this.py[i1] - this.py[i0];
    const el2 = ex * ex + ey * ey || 1;
    const u = clamp(((x - this.px[i0]) * ex + (y - this.py[i0]) * ey) / el2, 0, 1);
    const cx = this.px[i0] + ex * u;
    const cy = this.py[i0] + ey * u;
    const d = Math.hypot(x - cx, y - cy);
    if (d < out.dist) {
      const el = Math.sqrt(el2);
      out.dist = d;
      out.cx = cx;
      out.cy = cy;
      out.tx = ex / el;
      out.ty = ey / el;
      out.s = this.cum[i0] + u * el;
    }
  }

  /**
   * Closest point on the centreline. `hint` is the sample index from the previous call;
   * with it the search stays local, which also keeps lap progress continuous.
   */
  nearest(x, y, hint = -1, out = {}) {
    const { px, py, n } = this;
    let best = -1;
    let bd = Infinity;
    if (hint >= 0) {
      for (let k = -LOCAL_WINDOW; k <= LOCAL_WINDOW; k++) {
        const i = (hint + k + n) % n;
        const dx = x - px[i];
        const dy = y - py[i];
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      const ok = this.limit + 80;
      if (bd > ok * ok) {
        best = -1;
        bd = Infinity;
      }
    }
    if (best < 0) {
      for (let i = 0; i < n; i++) {
        const dx = x - px[i];
        const dy = y - py[i];
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    }
    out.dist = Infinity;
    this._segment((best - 1 + n) % n, x, y, out);
    this._segment(best, x, y, out);
    out.idx = best;
    if (out.s >= this.length) out.s -= this.length;
    if (out.dist > 1e-6) {
      out.nx = (x - out.cx) / out.dist;
      out.ny = (y - out.cy) / out.dist;
    } else {
      out.nx = -out.ty;
      out.ny = out.tx;
    }
    return out;
  }

  /** Point and direction at distance s along the lap (s wraps). */
  pointAt(s, out = {}) {
    const L = this.length;
    s = ((s % L) + L) % L;
    let lo = 0;
    let hi = this.n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const i1 = (lo + 1) % this.n;
    const seg = this.cum[lo + 1] - this.cum[lo] || 1;
    const u = (s - this.cum[lo]) / seg;
    out.x = this.px[lo] + (this.px[i1] - this.px[lo]) * u;
    out.y = this.py[lo] + (this.py[i1] - this.py[lo]) * u;
    const ex = this.px[i1] - this.px[lo];
    const ey = this.py[i1] - this.py[lo];
    const el = Math.hypot(ex, ey) || 1;
    out.tx = ex / el;
    out.ty = ey / el;
    out.idx = lo;
    return out;
  }

  sectorOf(s) {
    return Math.min(this.sectors - 1, Math.max(0, Math.floor(s / this.sectorLength)));
  }

  /** Starting grid: two staggered columns behind the line. Slot 0 is pole. */
  gridSlot(i) {
    const back = 110 + i * 62;
    const s = this.length - back;
    const p = this.pointAt(s);
    const lat = (i % 2 === 0 ? -1 : 1) * 38;
    return {
      x: p.x - p.ty * lat,
      y: p.y + p.tx * lat,
      angle: Math.atan2(p.ty, p.tx),
      s,
      index: i,
    };
  }

  _buildDecor() {
    const rnd = mulberry32(20261224);
    this.grandstands = [
      { x: 1300, y: 300, w: 700, h: 110, label: 'ARIF' },
      { x: 2080, y: 300, w: 700, h: 110, label: 'BECKY BEK GONZALEZ' },
      { x: 2860, y: 300, w: 700, h: 110, label: 'MADNO' },
      { x: 5010, y: 2500, w: 110, h: 620, label: 'ZANCOOL', vertical: true },
      { x: 1400, y: 3510, w: 760, h: 100, label: 'YEOP US' },
      { x: 5010, y: 700, w: 110, h: 560, label: 'FAIRUZ HOSNI', vertical: true },
    ];
    this.buildings = [
      { x: 1500, y: 800, w: 1900, h: 120, kind: 'pit' },
      { x: 2500, y: 1650, w: 520, h: 300, kind: 'paddock' },
      { x: 3120, y: 1720, w: 260, h: 180, kind: 'paddock' },
    ];
    this.lake = { x: 2780, y: 1250, rx: 430, ry: 170 };
    this.trees = [];
    const b = this.bounds;
    const tmp = {};
    const inRect = (x, y, r, pad) => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;
    for (let k = 0; k < 900 && this.trees.length < 320; k++) {
      const x = b.minX + rnd() * (b.maxX - b.minX);
      const y = b.minY + rnd() * (b.maxY - b.minY);
      if (this.nearest(x, y, -1, tmp).dist < this.limit + 75) continue;
      if (this.grandstands.some((r) => inRect(x, y, r, 50))) continue;
      if (this.buildings.some((r) => inRect(x, y, r, 50))) continue;
      const l = this.lake;
      if (((x - l.x) / (l.rx + 50)) ** 2 + ((y - l.y) / (l.ry + 50)) ** 2 < 1) continue;
      this.trees.push({ x, y, r: 20 + rnd() * 20, tone: rnd() });
    }
    // Direction arrows painted on the straights.
    this.arrows = [];
    for (let s = 500; s < this.length - 300; s += 640) {
      const p = this.pointAt(s);
      if (Math.abs(this.curv[p.idx]) > 0) continue;
      this.arrows.push({ x: p.x, y: p.y, angle: Math.atan2(p.ty, p.tx) });
    }
  }
}

export const TRACK_VERTS = VERTS;
