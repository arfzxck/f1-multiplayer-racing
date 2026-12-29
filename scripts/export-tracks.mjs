// Writes supabase/functions/submit-lap/tracks.json: what the leaderboard's Edge Function
// needs to know about every circuit to check a lap (see validate.js there).
// Run after changing a circuit: npm run export-tracks
import { writeFileSync } from 'node:fs';
import { Track } from '../src/game/Track.js';
import { TRACKS } from '../src/game/Tracks.js';

const r = (v) => Math.round(v) || 0; // never -0 (JSON writes it as 0)

export function trackData(t, every = 4) {
  const p = [];
  for (let i = 0; i < t.n; i += every) {
    const lim = Math.max(t.limitIdx(i, 1), t.limitIdx(i, -1));
    p.push(r(t.px[i]), r(t.py[i]), r(lim));
  }
  return { L: r(t.length), step: r(t.length / (p.length / 3)), x0: r(t.px[0]), y0: r(t.py[0]), p };
}

export function allTracks() {
  const out = {};
  for (const def of TRACKS) out[def.id] = trackData(new Track(def.id));
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = new URL('../supabase/functions/submit-lap/tracks.json', import.meta.url);
  const text = JSON.stringify(allTracks());
  writeFileSync(file, text);
  console.log(`wrote ${file.pathname} (${(text.length / 1024).toFixed(0)} KB)`);
}
