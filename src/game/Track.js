import { TRACK } from '../utils/Constants.js';
import { inRect, trackDef } from './Tracks.js';
import { autoScenery } from './Scenery.js';
import { CORNER_NAMES } from './CornerNames.js';
import { clamp, mulberry32 } from '../utils/Helpers.js';

const LOCAL_WINDOW = 45; // samples searched around the previous position

export class Track {
  constructor(id) {
    this.sectors = TRACK.SECTORS;
    this.version = 0;
    this.load(id);
  }

  /**
   * Switch to another circuit in place, so everything holding this object keeps working.
   * `version` changes each time; views compare it to know when to redraw.
   */
  load(id) {
    const def = trackDef(id);
    this.def = def;
    this.id = def.id;
    this.name = def.name;
    this.half = def.half;
    this.limit = def.half + def.runoff;
    this.theme = def.theme;
    this._build();
    this._walls = new Map();
    this._buildDecor();
    this.version++;
    return this;
  }

  _build() {
    const VERTS = this.def.verts;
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
      if (len < 1) return; // a point on a straight edge, not a corner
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
    const sx = this.def.start.x;
    const sy = this.def.start.y;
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
    // Signed distance from the centreline: positive is to the right of travel.
    out.lat = (x - out.cx) * -out.ty + (y - out.cy) * out.tx;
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

  /** The next named corner within `ahead` of distance s round the lap, or null. */
  nextCorner(s, ahead) {
    for (const k of this.cornerNames || []) {
      let d = k.s - s;
      if (d < -40) d += this.length; // just past the middle still counts for a moment
      if (d >= -40 && d <= ahead) return k;
    }
    return null;
  }

  sectorOf(s) {
    return Math.min(this.sectors - 1, Math.max(0, Math.floor(s / this.sectorLength)));
  }

  /** Starting grid: two staggered columns behind the line. Slot 0 is pole. */
  gridSlot(i) {
    const back = 110 + i * 62;
    const s = this.length - back;
    const p = this.pointAt(s);
    const lat = (i % 2 === 0 ? -1 : 1) * Math.min(38, this.half * 0.5);
    return {
      x: p.x - p.ty * lat,
      y: p.y + p.tx * lat,
      angle: Math.atan2(p.ty, p.tx),
      s,
      index: i,
    };
  }

  /** Raised stretch of road that crosses over another part of the lap. */
  _buildBridge(br) {
    this.hgt = new Float32Array(this.n);
    this.bridge = null;
    if (!br) return;
    const from = this.nearest(br.from.x, br.from.y).idx;
    const to = this.nearest(br.to.x, br.to.y).idx;
    const total = this.cum[to] - this.cum[from];
    // Samples of the deck that hang over the road below get no supporting wall.
    const open = new Uint8Array(this.n);
    const reach = this.limit + 30;
    for (let i = from; i <= to; i++) {
      const d = this.cum[i] - this.cum[from];
      const u = clamp(Math.min(d / br.rampUp, (total - d) / br.rampDown), 0, 1);
      this.hgt[i] = br.height * u * u * (3 - 2 * u);
      for (let j = 0; j < this.n; j += 2) {
        if (j > from - 80 && j < to + 80) continue;
        if (Math.hypot(this.px[i] - this.px[j], this.py[i] - this.py[j]) < reach) {
          open[i] = 1;
          break;
        }
      }
    }
    this.bridge = { from, to, open, cross: br.cross };
  }

  /**
   * Road height and gradient at a position returned by nearest(), interpolated between
   * centreline samples so a car rides the ramps smoothly.
   */
  surfaceAt(near, out = {}) {
    const n = this.n;
    let i = near.idx;
    if (this.cum[i] > near.s) i = (i - 1 + n) % n;
    const j = (i + 1) % n;
    const seg = this.cum[i + 1] - this.cum[i] || 1;
    const u = clamp((near.s - this.cum[i]) / seg, 0, 1);
    out.z = this.hgt[i] + (this.hgt[j] - this.hgt[i]) * u;
    out.slope = (this.hgt[j] - this.hgt[i]) / seg;
    return out;
  }

  /**
   * Pit lane: a road of its own on one side of the start straight. It peels off the
   * track `before` units ahead of the line, runs behind a pit wall and rejoins `after`
   * units past the line. All sideways distances are measured from the centreline.
   */
  _buildPit(p) {
    this.pit = null;
    this.maxLimit = this.limit;
    if (!p) return;
    const L = this.length;
    let fromIdx = -1;
    let toIdx = -1;
    for (let i = 0; i < this.n; i++) {
      const ds = this.cum[i] > L / 2 ? this.cum[i] - L : this.cum[i];
      if (ds < 0 && ds >= -p.before && fromIdx < 0) fromIdx = i;
      if (ds >= 0 && ds <= p.after) toIdx = i;
    }
    const w = p.width / 2;
    const wallIn = Math.min(this.limit, this.half + 24); // the pit wall stands close to the track
    const lane = wallIn + w + 10;
    this.pit = {
      side: p.side,
      before: p.before,
      after: p.after,
      w, // half the width of the pit road
      wallIn,
      lane, // centre of the pit road where it runs behind the wall
      from: wallIn - w, // centre of the pit road where it leaves and rejoins the track
      outer: lane + w,
      turn: 320, // length of the entry and exit roads
      boxDs: -p.before + 520, // where the car stops, relative to the line
      // The pit wall starts here. Normally shortly before the box, so that up to it the pit road is
      // open to the track; with fullWall it runs from the end of the entry road.
      wallDs: p.fullWall ? -p.before : -p.before + 520 - 90,
      nose: 60, // length over which the pit wall grows to its full thickness
      slowDs: -p.before + 230, // speed limit from here ...
      fastDs: p.after - 330, // ... to here
      fromIdx,
      toIdx: toIdx + this.n,
    };
    this.maxLimit = Math.max(this.limit, this.pit.outer);
  }

  /** Distance along the lap relative to the start line: negative before it, positive after. */
  lineDs(s) {
    return s > this.length / 2 ? s - this.length : s;
  }

  /**
   * Pit side of the road at lineDs distance ds: `wall` is the barrier beside the track,
   * `c` the centre of the pit road, `outer` the outermost barrier. `sep` is true where the
   * pit road runs clear of the track, `split` where the pit wall stands between them,
   * with its two faces at `lo` (track side) and `hi` (pit side).
   */
  pitAt(ds, out = {}) {
    const p = this.pit;
    const sm = (u) => u * u * (3 - 2 * u);
    out.lane = ds >= -p.before && ds <= p.after;
    const u = clamp(Math.min(ds + p.before, p.after - ds) / p.turn, 0, 1);
    // The track's own barrier closes in to become the pit wall while the pit road opens out.
    out.wall = this.limit + (p.wallIn - this.limit) * sm(u);
    out.c = p.from + (p.lane - p.from) * sm(u);
    out.sep = out.lane && out.c - p.w > out.wall;
    out.split = out.sep && ds >= p.wallDs;
    if (out.split) {
      const k = clamp((ds - p.wallDs) / p.nose, 0.05, 1);
      const mid = (out.wall + out.c - p.w) / 2;
      out.lo = mid - (mid - out.wall) * k;
      out.hi = mid + (out.c - p.w - mid) * k;
    }
    out.outer = out.lane ? Math.max(out.wall, out.c + p.w) : out.wall;
    return out;
  }

  _pitNear(near) {
    const p = this.pit;
    if (!p || (near.lat >= 0 ? 1 : -1) !== p.side) return null;
    return this.pitAt(this.lineDs(near.s), this._pq || (this._pq = {}));
  }

  /**
   * Where the barrier on one side (1 right, -1 left) stands at every centreline sample,
   * `extra` units further out, as { x, y } arrays.
   *
   * The barrier is the edge of the area within limitIdx of the centreline. Simply
   * offsetting each sample along its normal gives that edge, except on the inside of a
   * corner tighter than the offset: there the offset points run backwards and the line
   * folds over itself across the road. Those points lie inside the area (closer to
   * another part of the centreline than the offset), so they are cut out. A short run is
   * closed with the point where the barrier lines either side of it meet. Where there is
   * no such point on the edge of the area (between the legs of a tight hairpin the whole
   * space is run-off) the run is left open: `gap` marks those samples.
   */
  wallLine(side, extra = 0) {
    const key = side + '|' + extra;
    const cached = this._walls.get(key);
    if (cached) return cached;
    const n = this.n;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    const off = new Float64Array(n);
    let maxOff = 0;
    for (let i = 0; i < n; i++) {
      off[i] = this.limitIdx(i, side) + extra;
      maxOff = Math.max(maxOff, off[i]);
      x[i] = this.px[i] - this.ty[i] * off[i] * side;
      y[i] = this.py[i] + this.tx[i] * off[i] * side;
    }
    // Only the nearby stretch of the lap can fold a barrier (the far parts are kept at
    // least two barrier widths away), and a bridge crosses over without touching.
    const W = Math.ceil((Math.PI * maxOff) / TRACK.SAMPLE_STEP) + 2;
    const covered = new Uint8Array(n);
    const gap = new Uint8Array(n);
    // Distance from a point to the nearby stretch of centreline around sample i
    const localDist = (i, qx, qy) => {
      let best = Infinity;
      for (let d = -W; d <= W; d++) {
        const j = (i + d + n) % n;
        best = Math.min(best, Math.hypot(qx - this.px[j], qy - this.py[j]));
      }
      return best;
    };
    let any = false;
    for (let i = 0; i < n; i++) {
      const r2 = (off[i] - 3) ** 2;
      for (let d = -W; d <= W; d++) {
        if (d === 0) continue;
        const j = (i + d + n) % n;
        const dx = x[i] - this.px[j];
        const dy = y[i] - this.py[j];
        if (dx * dx + dy * dy < r2) {
          covered[i] = 1;
          any = true;
          break;
        }
      }
    }
    if (any && covered.some((c) => !c)) {
      let start = 0;
      while (covered[start]) start++; // begin outside a run, so runs never wrap
      for (let k = 1; k <= n; k++) {
        const a = (start + k) % n;
        if (!covered[a]) continue;
        let len = 0;
        while (covered[(a + len) % n] && len < n) len++;
        const b = (a + len - 1) % n;
        const p1 = (a - 1 + n) % n;
        const p2 = (a - 2 + n) % n;
        const q1 = (b + 1) % n;
        const q2 = (b + 2) % n;
        // Where the barrier coming into the run meets the barrier leaving it
        let cx = NaN;
        let cy = NaN;
        const ux = x[p1] - x[p2];
        const uy = y[p1] - y[p2];
        const vx = x[q2] - x[q1];
        const vy = y[q2] - y[q1];
        const den = ux * vy - uy * vx;
        if (Math.abs(den) > 1e-6) {
          const tt = ((x[q1] - x[p1]) * vy - (y[q1] - y[p1]) * vx) / den;
          const ix = x[p1] + ux * tt;
          const iy = y[p1] + uy * tt;
          const mx = (x[p1] + x[q1]) / 2;
          const my = (y[p1] + y[q1]) / 2;
          // A real corner of the barrier: close to the run, and on the edge of the area.
          let lo = Infinity;
          for (let m = -1; m <= len; m++) lo = Math.min(lo, off[(a + m + n) % n]);
          if (Math.hypot(ix - mx, iy - my) < TRACK.SAMPLE_STEP * (len + 3) && localDist(a, ix, iy) > lo - 5) {
            cx = ix;
            cy = iy;
          }
        }
        for (let m = 0; m < len; m++) {
          const i = (a + m) % n;
          if (Number.isNaN(cx)) {
            // Left open; the points stay finite (they are drawn as nothing).
            gap[i] = 1;
            x[i] = m < len / 2 ? x[p1] : x[q1];
            y[i] = m < len / 2 ? y[p1] : y[q1];
          } else {
            x[i] = cx;
            y[i] = cy;
          }
        }
        k += len - 1;
      }
    }
    const line = { x, y, gap };
    this._walls.set(key, line);
    return line;
  }

  /** Outermost barrier on one side (1 right, -1 left) at a centreline sample. */
  limitIdx(i, side) {
    const p = this.pit;
    if (!p || side !== p.side) return this.limit;
    return this.pitAt(this.lineDs(this.cum[i]), this._pq || (this._pq = {})).outer;
  }

  /**
   * Where a car of radius r at a position returned by nearest() has to be to clear the
   * barriers, as a distance from the centreline. Equal to near.dist when it is clear.
   */
  fit(near, r) {
    const a = near.dist;
    const q = this._pitNear(near);
    if (!q) return Math.min(a, this.limit - r);
    if (!q.split) return Math.min(a, q.outer - r);
    if (a <= q.lo - r) return a;
    const lo = q.hi + r;
    const hi = q.c + this.pit.w - r;
    if (a > hi) return hi;
    if (a >= lo) return a;
    // In the pit wall: out on the nearer side.
    return a - (q.lo - r) < lo - a ? q.lo - r : lo;
  }

  /**
   * True on the pit road. By default only where it runs clear of the track; with
   * `anywhere` on all pit tarmac, including the entry and exit roads and the open
   * apron between the track and the pit road ahead of the pit wall.
   */
  onPitLane(near, anywhere = false) {
    const q = this._pitNear(near);
    if (!q || !q.lane) return false;
    const a = near.dist;
    if (anywhere && !q.split && this.lineDs(near.s) < this.pit.wallDs) return a > this.half - 2 && a <= q.outer;
    if (Math.abs(a - q.c) > this.pit.w) return false;
    return anywhere ? a > this.half - 2 : q.sep;
  }

  /** Sideways position of the middle of the pit road at lineDs distance ds. */
  pitOffset(ds) {
    return this.pit.side * this.pitAt(ds, this._pq || (this._pq = {})).c;
  }

  _buildDecor() {
    const def = this.def;
    const rnd = mulberry32(20261224);
    this.grandstands = def.grandstands || [];
    this.buildings = def.buildings || [];
    this.lakes = def.lakes || [];
    this.water = def.water || [];
    // Roofed stretch, as a range of centreline samples
    this.tunnel = null;
    if (def.tunnel) {
      this.tunnel = { from: this.nearest(def.tunnel.from.x, def.tunnel.from.y).idx, to: this.nearest(def.tunnel.to.x, def.tunnel.to.y).idx };
    }
    this._buildBridge(def.bridge);
    this._buildPit(def.pit);
    if (!def.grandstands) autoScenery(this); // circuits without hand-placed scenery
    // Named corners, at the middle of each bend, in lap order: { name, idx, s }.
    this.cornerNames = (CORNER_NAMES[this.id] || [])
      .map(([k, name]) => {
        const c = this.cornerGeometry[k];
        if (!c) return null;
        const a = c.a0 + c.phi / 2;
        const q = this.nearest(c.cx + Math.cos(a) * c.r, c.cy + Math.sin(a) * c.r, -1, {});
        return { name, idx: q.idx, s: this.cum[q.idx] };
      })
      .filter(Boolean)
      .sort((p, q) => p.s - q.s);
    this.trees = [];
    const b = this.bounds;
    const tmp = {};
    const want = this.theme.trees;
    for (let k = 0; k < want * 3 && this.trees.length < want; k++) {
      const x = b.minX + rnd() * (b.maxX - b.minX);
      const y = b.minY + rnd() * (b.maxY - b.minY);
      if (this.nearest(x, y, -1, tmp).dist < this.limit + 75) continue;
      if (this.grandstands.some((r) => inRect(x, y, r, 50))) continue;
      if (this.buildings.some((r) => inRect(x, y, r, 50))) continue;
      if (this.water.some((r) => inRect(x, y, r, 40))) continue;
      if (this.lakes.some((l) => ((x - l.x) / (l.rx + 50)) ** 2 + ((y - l.y) / (l.ry + 50)) ** 2 < 1)) continue;
      this.trees.push({ x, y, r: 20 + rnd() * 20, tone: rnd() });
    }
    // Direction arrows painted on the straights.
    this.arrows = [];
    for (let s = 500; s < this.length - 300; s += 640) {
      const p = this.pointAt(s);
      if (Math.abs(this.curv[p.idx]) > 0) continue;
      this.arrows.push({ x: p.x, y: p.y, z: this.hgt[p.idx], angle: Math.atan2(p.ty, p.tx) });
    }
  }
}
