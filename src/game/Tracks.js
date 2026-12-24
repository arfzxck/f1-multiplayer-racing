// Circuit definitions. No DOM access here: this file is also loaded by the Node tests.
//
// A circuit is a closed polygon driven clockwise. Each vertex is a corner rounded with
// radius r, which gives true straights joined by circular arcs. The start/finish line
// lies on the edge from the first vertex to the second.
//
// Kestrel Ring is an invented circuit. Sepang and Monaco are hand-drawn approximations
// that follow the corner sequence and overall shape of the real places; they are not
// surveyed copies and carry no official branding.

const NAMES = ['ARIF', 'BECKY BEK GONZALEZ', 'MADNO', 'ZANCOOL', 'YEOP US', 'FAIRUZ HOSNI'];

export const TRACKS = [
  {
    id: 'kestrel',
    name: 'Kestrel Ring',
    blurb: 'Flowing, wide, forgiving',
    half: 80,
    runoff: 70,
    start: { x: 2300, y: 600 },
    verts: [
      { x: 700, y: 600, r: 300 },
      { x: 4600, y: 600, r: 280 },
      { x: 4400, y: 1500, r: 200 },
      { x: 3700, y: 1500, r: 170 },
      { x: 3700, y: 2200, r: 200 },
      { x: 4800, y: 2200, r: 180 },
      { x: 4800, y: 3200, r: 180 },
      { x: 4440, y: 3200, r: 180 },
      { x: 4440, y: 2640, r: 150 },
      { x: 3100, y: 2640, r: 220 },
      { x: 2500, y: 3300, r: 220 },
      { x: 1000, y: 3300, r: 260 },
      { x: 1000, y: 2300, r: 180 },
      { x: 2000, y: 2300, r: 170 },
      { x: 2000, y: 1500, r: 200 },
      { x: 700, y: 1300, r: 200 },
    ],
    theme: { ground: '#226a2d', verge: 0x2f8a3d, trees: 320 },
    grandstands: [
      { x: 1300, y: 300, w: 700, h: 110, label: NAMES[0] },
      { x: 2080, y: 300, w: 700, h: 110, label: NAMES[1] },
      { x: 2860, y: 300, w: 700, h: 110, label: NAMES[2] },
      { x: 5010, y: 2500, w: 110, h: 620, label: NAMES[3] },
      { x: 1400, y: 3510, w: 760, h: 100, label: NAMES[4] },
      { x: 5010, y: 700, w: 110, h: 560, label: NAMES[5] },
    ],
    buildings: [
      { x: 1500, y: 800, w: 1900, h: 120, kind: 'pit' },
      { x: 2500, y: 1650, w: 520, h: 300 },
      { x: 3120, y: 1720, w: 260, h: 180 },
    ],
    lakes: [{ x: 2780, y: 1250, rx: 430, ry: 170 }],
    water: [],
  },
  {
    id: 'sepang',
    name: 'Sepang',
    blurb: 'Two long straights, one big hairpin',
    half: 80,
    runoff: 70,
    start: { x: 3000, y: 2100 },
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
      { x: 1900, y: 1820, w: 1700, h: 110, kind: 'pit' },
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
];

export const TRACK_IDS = TRACKS.map((t) => t.id);
export const DEFAULT_TRACK = TRACKS[0].id;
export const trackDef = (id) => TRACKS.find((t) => t.id === id) || TRACKS[0];
