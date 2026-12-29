// Circuit definitions. No DOM access here: this file is also loaded by the Node tests.
//
// A circuit is a closed polygon. Each vertex is a corner rounded with
// radius r, which gives true straights joined by circular arcs. The start/finish line
// lies on the edge from the first vertex to the second.
//
// Suzuka, Sepang, Monaco, the Nürburgring and Qatar are hand-drawn approximations that follow the corner sequence and overall shape of the real places; they are not
// surveyed copies and carry no official branding.

import { CIRCUITS_2026 } from './Tracks2026.js';

const NAMES = ['EMIRATES', 'VISIT RWANDA', 'TEAMVIEWER', 'ROLEX', 'TAG HEUER', 'RICHARD MILLE'];

const HAND_DRAWN = [
  {
    id: 'suzuka',
    name: 'Suzuka',
    blurb: 'Figure of eight with a bridge',
    half: 80,
    runoff: 70,
    start: { x: 4400, y: 900 },
    verts: [
      { x: 3220, y: 900, r: 200 }, // last corner
      { x: 6300, y: 900, r: 330 }, // turn 1
      { x: 6300, y: 1560, r: 250 }, // turn 2
      { x: 5650, y: 1560, r: 220 }, // the esses
      { x: 5200, y: 1880, r: 220 },
      { x: 4750, y: 1640, r: 220 },
      { x: 4300, y: 1900, r: 220 },
      { x: 3600, y: 1820, r: 500 }, // long left
      { x: 2900, y: 2420, r: 180 }, // two rights before the underpass
      { x: 2500, y: 2420, r: 150 },
      { x: 2500, y: 1450, r: 150 }, // hairpin
      { x: 1500, y: 1300, r: 600 }, // long right kink
      { x: 650, y: 1000, r: 250 }, // spoon
      { x: 650, y: 2000, r: 260 },
      { x: 3100, y: 2000, r: 320 }, // fast left after the bridge
      { x: 3100, y: 1500, r: 90 }, // chicane
      { x: 3220, y: 1370, r: 90 },
    ],
    // The back straight crosses over the lap on a bridge
    // Long, gentle ramps: up along the straight, down through the fast left.
    bridge: { from: { x: 1530, y: 2000 }, to: { x: 3100, y: 1640 }, cross: { x: 2500, y: 2000 }, rampUp: 800, rampDown: 650, height: 62 },
    pit: { side: 1, before: 900, after: 700, width: 64, fullWall: true },
    theme: { ground: '#226a2d', verge: 0x2f8a3d, trees: 380 },
    grandstands: [
      { x: 3500, y: 620, w: 700, h: 110, label: NAMES[0] },
      { x: 4250, y: 620, w: 700, h: 110, label: NAMES[1] },
      { x: 5000, y: 620, w: 700, h: 110, label: NAMES[2] },
      { x: 6480, y: 950, w: 110, h: 560, label: NAMES[3] },
      { x: 2600, y: 2600, w: 600, h: 100, label: NAMES[4] },
      { x: 330, y: 1250, w: 110, h: 560, label: NAMES[5] },
    ],
    buildings: [
      { x: 3750, y: 1095, w: 1050, h: 100, kind: 'pit' },
      { x: 3800, y: 1250, w: 500, h: 110 },
    ],
    lakes: [{ x: 1500, y: 1650, rx: 380, ry: 120 }],
    water: [],
  },
  {
    id: 'sepang',
    name: 'Sepang',
    blurb: 'Two long straights, one big hairpin',
    half: 80,
    runoff: 70,
    start: { x: 2600, y: 2100 },
    pit: { side: 1, before: 1000, after: 600, width: 64 },
    verts: [
      { x: 4000, y: 2100, r: 230 }, // final hairpin, exit
      { x: 1100, y: 2100, r: 150 }, // turn 1
      { x: 1100, y: 1750, r: 150 },
      { x: 1650, y: 1750, r: 150 }, // turn 2
      { x: 1750, y: 750, r: 500 }, // turn 3, long right
      { x: 3500, y: 520, r: 170 }, // turn 4
      { x: 3800, y: 1250, r: 350 }, // turn 5
      { x: 4700, y: 1500, r: 350 }, // turn 6
      { x: 4750, y: 2650, r: 320 }, // turns 7 and 8
      { x: 4500, y: 3250, r: 300 },
      { x: 2900, y: 3250, r: 150 }, // turn 9 hairpin
      { x: 3350, y: 3950, r: 300 }, // turn 10
      { x: 2300, y: 4000, r: 220 }, // turn 11
      { x: 1700, y: 3300, r: 350 }, // turn 12
      { x: 650, y: 3150, r: 300 }, // turn 13
      { x: 650, y: 2560, r: 150 }, // turn 14
      { x: 4000, y: 2560, r: 230 }, // final hairpin, entry
    ],
    theme: { ground: '#1f7030', verge: 0x2f8a3d, trees: 380 },
    grandstands: [
      { x: 1400, y: 2275, w: 640, h: 110, label: NAMES[0] },
      { x: 2100, y: 2275, w: 640, h: 110, label: NAMES[1] },
      { x: 2800, y: 2275, w: 640, h: 110, label: NAMES[2] },
      { x: 4950, y: 1700, w: 110, h: 600, label: NAMES[3] },
      { x: 2300, y: 200, w: 700, h: 100, label: NAMES[4] },
      { x: 3300, y: 2950, w: 700, h: 100, label: NAMES[5] },
    ],
    buildings: [
      { x: 2250, y: 1790, w: 1100, h: 110, kind: 'pit' },
      { x: 2400, y: 1150, w: 500, h: 300 },
    ],
    lakes: [{ x: 3050, y: 1480, rx: 330, ry: 130 }],
    water: [],
  },
  {
    id: 'monaco',
    name: 'Monaco',
    blurb: 'Narrow streets, walls everywhere',
    half: 60,
    runoff: 16,
    start: { x: 2000, y: 1000 },
    pit: { side: 1, before: 1000, after: 700, width: 56 },
    verts: [
      { x: 700, y: 1000, r: 110 }, // last corner
      { x: 3800, y: 1000, r: 110 }, // first corner
      { x: 4300, y: 2300, r: 300 }, // long left at the top of the hill
      { x: 4900, y: 2450, r: 120 }, // casino
      { x: 4900, y: 3100, r: 100 },
      { x: 4450, y: 3100, r: 110 }, // hairpin
      { x: 4450, y: 3320, r: 110 },
      { x: 4750, y: 3320, r: 90 },
      { x: 4750, y: 3800, r: 110 }, // onto the seafront
      { x: 3200, y: 3800, r: 500 }, // tunnel
      { x: 3200, y: 2900, r: 100 }, // harbour chicane
      { x: 3050, y: 2700, r: 100 },
      { x: 3050, y: 1260, r: 130 }, // left onto the quay
      { x: 2400, y: 1260, r: 100 }, // swimming pool
      { x: 2250, y: 1400, r: 100 },
      { x: 1800, y: 1400, r: 100 },
      { x: 1650, y: 1260, r: 100 },
      { x: 700, y: 1260, r: 110 }, // tight right before the line
    ],
    theme: { ground: '#666b74', verge: 0x565a63, trees: 70 },
    tunnel: { from: { x: 4450, y: 3800 }, to: { x: 3200, y: 3250 } },
    grandstands: [
      { x: 1100, y: 790, w: 700, h: 100, label: NAMES[0] },
      { x: 1850, y: 790, w: 700, h: 100, label: NAMES[1] },
      { x: 2600, y: 790, w: 700, h: 100, label: NAMES[2] },
      { x: 5010, y: 2500, w: 100, h: 560, label: NAMES[3] },
      { x: 3160, y: 1600, w: 100, h: 600, label: NAMES[4] },
      { x: 4200, y: 2950, w: 100, h: 520, label: NAMES[5] },
    ],
    buildings: [
      { x: 3350, y: 1500, w: 450, h: 500, tall: 130, color: 0xd9c9a8 },
      { x: 3250, y: 2350, w: 500, h: 400, tall: 160, color: 0xe2d6bd },
      { x: 3320, y: 2900, w: 430, h: 330, tall: 110, color: 0xcfb99a },
      { x: 3900, y: 2600, w: 280, h: 300, tall: 200, color: 0xe8dcc6 },
      { x: 4500, y: 1100, w: 500, h: 500, tall: 180, color: 0xd9c9a8 },
      { x: 5010, y: 2100, w: 300, h: 300, tall: 120, color: 0xeadfca },
      { x: 3950, y: 500, w: 420, h: 330, tall: 150, color: 0xcfb99a },
      { x: 300, y: 500, w: 600, h: 300, tall: 140, color: 0xe2d6bd },
      { x: 5000, y: 3200, w: 320, h: 500, tall: 170, color: 0xd9c9a8 },
    ],
    lakes: [],
    // The harbour and the open sea
    water: [
      { x: -1500, y: 1570, w: 4420, h: 5000 },
      { x: -1500, y: 3980, w: 9000, h: 2600 },
    ],
  },
  {
    id: 'nurburgring',
    name: 'Nürburgring',
    blurb: 'Diagonal start straight, long run to the far hairpin',
    half: 80,
    runoff: 70,
    // The start straight runs diagonally, from the top right corner down to the left.
    start: { x: 4143.2, y: 1656.8 },
    pit: { side: 1, before: 1000, after: 700, width: 64 },
    verts: [
      { x: 5300, y: 500, r: 160 }, // last corner, a tight right
      { x: 3100, y: 2700, r: 130 }, // first corner, sharp right
      { x: 2750, y: 2350, r: 140 }, // the arena: two lefts
      { x: 2450, y: 2650, r: 200 },
      { x: 2450, y: 3900, r: 250 }, // left kink
      { x: 2750, y: 4250, r: 200 }, // right, onto the run down to the far hairpin
      { x: 1700, y: 5300, r: 130 }, // far hairpin
      { x: 1400, y: 5000, r: 130 },
      { x: 2000, y: 4400, r: 250 }, // the S on the way back up
      { x: 2000, y: 2900, r: 300 },
      { x: 1800, y: 2300, r: 220 }, // right, onto the long diagonal
      { x: 3800, y: 300, r: 300 },
      { x: 4300, y: 300, r: 90 }, // chicane
      { x: 4500, y: 180, r: 90 },
    ],
    theme: { ground: '#2a6b34', verge: 0x2f8a3d, trees: 480 },
    grandstands: [
      { x: 4409, y: 1318, w: 700, h: 110, rot: 2.3562, label: NAMES[0] },
      { x: 3879, y: 1848, w: 700, h: 110, rot: 2.3562, label: NAMES[1] },
      { x: 3348, y: 2379, w: 700, h: 110, rot: 2.3562, label: NAMES[2] },
      { x: 1050, y: 4750, w: 110, h: 560, label: NAMES[3] },
      { x: 1620, y: 3300, w: 110, h: 600, label: NAMES[4] },
      { x: 2284, y: 1079, w: 700, h: 110, rot: -0.7854, label: NAMES[5] },
    ],
    buildings: [
      { x: 3496, y: 1408, w: 1000, h: 100, rot: 2.3562, kind: 'pit' },
      { x: 3000, y: 1500, w: 400, h: 250 },
    ],
    lakes: [{ x: 3350, y: 3900, rx: 350, ry: 140 }],
    water: [],
  },
  {
    id: 'qatar',
    name: 'Qatar',
    blurb: 'Desert circuit: a very long straight and fast, flowing corners',
    half: 80,
    runoff: 70,
    start: { x: 3000, y: 900 },
    pit: { side: 1, before: 1000, after: 700, width: 64 },
    verts: [
      { x: 900, y: 900, r: 260 }, // last corner
      { x: 5400, y: 900, r: 200 }, // turn 1
      { x: 5400, y: 1450, r: 200 }, // turn 2, left
      { x: 5950, y: 1800, r: 220 }, // turn 3
      { x: 5950, y: 2700, r: 300 }, // turns 4 and 5, one long right
      { x: 4900, y: 2700, r: 180 }, // turn 6, tight left
      { x: 4900, y: 3500, r: 220 },
      { x: 3900, y: 3500, r: 250 },
      { x: 3900, y: 2400, r: 200 },
      { x: 2900, y: 2400, r: 180 }, // turn 10, tight left
      { x: 2900, y: 3300, r: 220 },
      { x: 1700, y: 3300, r: 350 }, // the fast triple right
      { x: 1700, y: 2000, r: 250 },
      { x: 900, y: 2000, r: 250 },
    ],
    theme: { ground: '#c7a56c', verge: 0xb9975c, trees: 26 },
    grandstands: [
      { x: 2000, y: 620, w: 700, h: 110, label: NAMES[0] },
      { x: 2750, y: 620, w: 700, h: 110, label: NAMES[1] },
      { x: 3500, y: 620, w: 700, h: 110, label: NAMES[2] },
      { x: 5600, y: 700, w: 110, h: 560, label: NAMES[3] },
      { x: 6150, y: 2000, w: 110, h: 560, label: NAMES[4] },
      { x: 580, y: 1200, w: 110, h: 600, label: NAMES[5] },
    ],
    buildings: [
      { x: 2500, y: 1095, w: 1050, h: 100, kind: 'pit' },
      { x: 2000, y: 1400, w: 500, h: 280, color: 0xe6dcc8 },
      { x: 4300, y: 1500, w: 420, h: 420, tall: 110, color: 0xe6dcc8 },
    ],
    lakes: [],
    water: [],
  },
];

// In the order of the 2026 season, then the two circuits that are not on it.
const ORDER = ['australia', 'china', 'suzuka', 'miami', 'canada', 'monaco', 'spain', 'austria', 'britain', 'belgium', 'hungary', 'netherlands', 'italy', 'madrid', 'azerbaijan', 'singapore', 'usa', 'mexico', 'brazil', 'lasvegas', 'qatar', 'abudhabi', 'sepang', 'nurburgring'];
const ALL = [...HAND_DRAWN, ...CIRCUITS_2026];
export const TRACKS = ORDER.map((id) => ALL.find((t) => t.id === id));

/** Scenery rectangles may be turned about their centre by `rot` (radians, clockwise on the map). */
export function rectPoint(r, u, v) {
  const x = r.x + r.w * u;
  const y = r.y + r.h * v;
  if (!r.rot) return { x, y };
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const c = Math.cos(r.rot);
  const s = Math.sin(r.rot);
  return { x: cx + (x - cx) * c - (y - cy) * s, y: cy + (x - cx) * s + (y - cy) * c };
}

export function inRect(x, y, r, pad = 0) {
  if (r.rot) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const c = Math.cos(r.rot);
    const s = Math.sin(r.rot);
    const dx = x - cx;
    const dy = y - cy;
    x = cx + dx * c + dy * s;
    y = cy - dx * s + dy * c;
  }
  return x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;
}

export const TRACK_IDS = TRACKS.map((t) => t.id);
export const DEFAULT_TRACK = 'suzuka';
export const trackDef = (id) => TRACKS.find((t) => t.id === id) || TRACKS.find((t) => t.id === DEFAULT_TRACK);
