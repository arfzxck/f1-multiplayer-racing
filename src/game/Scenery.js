// Scenery placed automatically for circuits that do not list their own: a pit building
// behind the pit lane, six grandstands, and a few buildings. No DOM access here: this
// file is also loaded by the Node tests.
//
// Every piece is a rectangle turned to run along the track, and is only kept when all
// of it stands clear of the barriers, the pit road and the pieces already placed.
import { inRect, rectPoint } from './Tracks.js';
import { mulberry32 } from '../utils/Helpers.js';

const NAMES = ['EMIRATES', 'VISIT RWANDA', 'TEAMVIEWER', 'ROLEX', 'TAG HEUER', 'RICHARD MILLE'];

/** A w x h rectangle centred on (cx, cy), turned by `rot`. */
const rect = (cx, cy, w, h, rot, extra) => ({ x: cx - w / 2, y: cy - h / 2, w, h, rot, ...extra });

function seed(id) {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/**
 * Fills t.grandstands and t.buildings. Needs the pit lane already built.
 */
export function autoScenery(t) {
  const rnd = mulberry32(seed(t.id));
  const tmp = {};
  const placed = [];
  const clear = (r, pad) => {
    for (let u = 0; u <= 10; u++) {
      for (let v = 0; v <= 4; v++) {
        const q = rectPoint(r, u / 10, v / 4);
        t.nearest(q.x, q.y, -1, tmp);
        if (tmp.dist < Math.max(t.limit, t.limitIdx(tmp.idx, tmp.lat >= 0 ? 1 : -1)) + pad) return false;
        if (placed.some((o) => inRect(q.x, q.y, o, 30))) return false;
      }
    }
    // and nothing already placed stands inside the new one
    for (const o of placed) {
      for (let u = 0; u <= 4; u++) for (let v = 0; v <= 2; v++) {
        const q = rectPoint(o, u / 4, v / 2);
        if (inRect(q.x, q.y, r, 30)) return false;
      }
    }
    return true;
  };
  /** A rectangle beside the track at distance s, on side (1 right, -1 left), `gap` beyond the barrier. */
  const beside = (s, side, len, depth, gap, extra) => {
    const p = t.pointAt(((s % t.length) + t.length) % t.length);
    const wall = Math.max(t.limit, t.limitIdx(p.idx, side));
    const off = side * (wall + gap + depth / 2);
    return rect(p.x - p.ty * off, p.y + p.tx * off, len, depth, Math.atan2(p.ty, p.tx), extra);
  };
  const tryPlace = (make, list) => {
    const r = make();
    if (r && clear(r, 14)) {
      placed.push(r);
      list.push(r);
      return true;
    }
    return false;
  };

  const grandstands = [];
  const buildings = [];
  const pit = t.pit;
  const L = t.length;

  // Pit building, behind the pit road along the start straight.
  if (pit) {
    const mid = (-pit.before + pit.after) / 2;
    for (const len of [1050, 850, 650, 450]) {
      if (tryPlace(() => beside(L + mid, pit.side, len, 100, 22, { kind: 'pit' }), buildings)) break;
    }
  }

  // Grandstands. First two along the start straight opposite the pits, then on the
  // outside of the corners at the end of the longest straights, where the overtaking is.
  let names = 0;
  const stand = (s, side) => {
    for (const len of [700, 560, 420]) {
      for (const gap of [24, 70, 140]) {
        if (tryPlace(() => beside(s, side, len, 110, gap, { label: NAMES[names] }), grandstands)) {
          names++;
          return true;
        }
      }
    }
    return false;
  };
  const opposite = pit ? -pit.side : -1;
  stand(-380, opposite);
  stand(380, opposite);
  const R = t.cornerRanges;
  const corners = R.map((r, k) => {
    const prevEnd = R[(k - 1 + R.length) % R.length].end;
    let straight = t.cum[r.start] - t.cum[prevEnd % t.n];
    if (straight < 0) straight += L;
    return { r, straight };
  }).sort((a, b) => b.straight - a.straight);
  for (const { r } of corners) {
    if (grandstands.length >= 6) break;
    // Outside of the corner, just before it turns in.
    stand(t.cum[r.start] - 250, -r.dir) || stand(t.cum[r.start] + 150, -r.dir);
  }
  // Still short (a very tight circuit): anywhere along the lap.
  for (let s = 0; grandstands.length < 6 && s < L; s += 300) stand(s, 1) || stand(s, -1);

  // A few plain buildings further out.
  for (let k = 0; k < 40 && buildings.length < 4; k++) {
    const s = rnd() * L;
    const side = rnd() < 0.5 ? 1 : -1;
    const w = 260 + rnd() * 300;
    const h = 160 + rnd() * 220;
    tryPlace(() => beside(s, side, w, h, 160 + rnd() * 300, { color: t.theme.building, tall: rnd() < 0.3 ? 110 : undefined }), buildings);
  }
  t.grandstands = grandstands;
  t.buildings = buildings;
}
