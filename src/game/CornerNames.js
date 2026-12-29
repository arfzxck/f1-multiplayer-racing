// Names of the best-known corners, shown on the minimap as the player comes up to them.
// Each entry is [corner, name]: the corner is the index of the outline point in the
// circuit's `verts` (Tracks.js / Tracks2026.js). The outlines are simplified, so a name
// marks the bend that stands for that part of the real circuit. Where a corner has no
// well-known name its official turn number is used.
export const CORNER_NAMES = {
  australia: [[1, 'Jones'], [2, 'Brabham'], [6, 'Turn 9'], [11, 'Turn 11'], [0, 'Turn 14']],
  china: [[1, 'Turn 1'], [5, 'Turn 6'], [7, 'Turn 11'], [8, 'Turn 13'], [9, 'Turn 14'], [0, 'Turn 16']],
  suzuka: [[1, 'Turn 1'], [4, 'S Curves'], [8, 'Degner 1'], [9, 'Degner 2'], [10, 'Hairpin'], [12, 'Spoon'], [14, '130R'], [15, 'Casio Triangle']],
  miami: [[1, 'Turn 1'], [4, 'Turn 7'], [8, 'Turn 14'], [12, 'Turn 17']],
  canada: [[1, 'Virage Senna'], [4, 'Turn 6'], [9, "L'Épingle"], [11, 'Wall of Champions']],
  monaco: [[1, 'Sainte Dévote'], [2, 'Massenet'], [3, 'Casino'], [4, 'Mirabeau'], [6, 'Fairmont Hairpin'], [8, 'Portier'], [10, 'Nouvelle Chicane'], [12, 'Tabac'], [14, 'Swimming Pool'], [17, 'Rascasse'], [0, 'Anthony Noghès']],
  spain: [[1, 'Elf'], [3, 'Renault'], [4, 'Repsol'], [5, 'Seat'], [8, 'Campsa'], [9, 'La Caixa'], [11, 'Banc Sabadell'], [13, 'New Holland']],
  austria: [[1, 'Niki Lauda'], [2, 'Remus'], [3, 'Schlossgold'], [7, 'Rindt'], [0, 'Red Bull Mobile']],
  britain: [[1, 'Abbey'], [2, 'Farm'], [3, 'Village'], [5, 'Aintree'], [6, 'Brooklands'], [7, 'Luffield'], [9, 'Copse'], [10, 'Maggotts'], [11, 'Becketts'], [12, 'Chapel'], [13, 'Stowe'], [14, 'Vale'], [0, 'Club']],
  belgium: [[1, 'La Source'], [3, 'Eau Rouge'], [4, 'Raidillon'], [5, 'Les Combes'], [7, 'Bruxelles'], [8, 'Pouhon'], [10, 'Fagnes'], [12, 'Stavelot'], [13, 'Blanchimont'], [0, 'Bus Stop']],
  hungary: [[1, 'Turn 1'], [2, 'Turn 2'], [4, 'Turn 4'], [8, 'Turn 8'], [12, 'Turn 13'], [0, 'Turn 14']],
  netherlands: [[1, 'Tarzan'], [2, 'Gerlach'], [3, 'Hugenholtz'], [4, 'Hunserug'], [5, 'Rob Slotemaker'], [6, 'Scheivlak'], [7, 'Mastersbocht'], [8, 'Hans Ernst'], [10, 'Arie Luyendyk']],
  italy: [[1, 'Rettifilo'], [3, 'Curva Grande'], [4, 'Roggia'], [6, 'Lesmo 1'], [7, 'Lesmo 2'], [9, 'Ascari'], [0, 'Parabolica']],
  madrid: [[1, 'Turn 1'], [4, 'Turn 5'], [7, 'Turn 10'], [0, 'Last corner']],
  azerbaijan: [[1, 'Turn 1'], [3, 'Turn 3'], [6, 'Castle'], [15, 'Turn 20']],
  singapore: [[1, 'Turn 1'], [5, 'Turn 5'], [7, 'Turn 7'], [13, 'Turn 14'], [16, 'Turn 19']],
  usa: [[1, 'Turn 1'], [4, 'The Esses'], [10, 'Turn 11'], [12, 'Turn 12'], [14, 'Stadium'], [16, 'Turn 19']],
  mexico: [[1, 'Turn 1'], [4, 'Turn 4'], [7, 'Esses'], [10, 'Foro Sol'], [0, 'Peraltada']],
  brazil: [[1, 'S do Senna'], [2, 'Curva do Sol'], [4, 'Descida do Lago'], [6, 'Pinheirinho'], [7, 'Bico de Pato'], [8, 'Junção']],
  lasvegas: [[1, 'Turn 1'], [5, 'Sphere'], [7, 'Turn 12'], [9, 'Turn 16']],
  qatar: [[1, 'Turn 1'], [4, 'Turn 4'], [7, 'Turn 10'], [11, 'Turn 14'], [0, 'Turn 16']],
  abudhabi: [[1, 'Turn 1'], [5, 'Turn 5'], [8, 'Turn 9'], [11, 'Marina'], [13, 'Hotel']],
  sepang: [[1, 'Turn 1'], [4, 'Turn 3'], [5, 'Turn 4'], [7, 'Turns 7-8'], [10, 'Turn 9'], [14, 'Turn 14'], [16, 'Turn 15']],
  nurburgring: [[1, 'Mercedes Arena'], [6, 'Dunlop-Kehre'], [8, 'Schumacher S'], [10, 'Bit-Kurve'], [12, 'Veedol Chicane'], [0, 'Coca-Cola Kurve']],
};
