// Best laps: kept in this browser for every circuit, and, when the optional Supabase
// table `lap_records` exists (supabase/schema.sql), shared on an online leaderboard.
// The online list is a casual record: the website uses the public key, so it cannot
// prove a lap was really driven. Laps faster than a car could ever go are refused here
// and by the table's limits.
import { PHYS, WEATHER_IDS } from '../utils/Constants.js';
import { sanitizeName } from '../utils/Helpers.js';

const KEY = 'f1mp.records.v1';
const LOCAL_KEEP = 10; // best laps kept per circuit in this browser
export const BOARD_SIZE = 20;
const ASSIST_IDS = ['full', 'brake', 'off'];

/** The quickest lap a car could possibly do on this track (flat out on boost all the way). */
export const minLapMs = (track) => Math.floor((track.length / PHYS.VTOP_BOOST) * 1000);

/** A lap the leaderboard accepts: physically possible, under ten minutes. */
export function plausibleLap(track, ms) {
  return Number.isFinite(ms) && ms >= minLapMs(track) && ms <= 600000;
}

/** A record row as stored and as sent, or null when something is not acceptable. */
export function makeRecord({ track, name, lapMs, weather, assist }) {
  if (!track || !plausibleLap(track, lapMs)) return null;
  const n = sanitizeName(name || '');
  if (!n) return null;
  return {
    track: track.id,
    name: n,
    lap_ms: Math.round(lapMs),
    weather: WEATHER_IDS.includes(weather) ? weather : 'day',
    assist: ASSIST_IDS.includes(assist) ? assist : 'off',
  };
}

// --- this browser -------------------------------------------------------------

function readLocal(storage) {
  try {
    const v = JSON.parse(storage?.getItem(KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Keep a lap among this browser's best for its circuit. Returns its place (1 = best) or 0. */
export function saveLocal(rec, storage = globalThis.localStorage, at = Date.now()) {
  if (!rec) return 0;
  const all = readLocal(storage);
  const list = Array.isArray(all[rec.track]) ? all[rec.track] : [];
  list.push({ ...rec, created_at: new Date(at).toISOString() });
  list.sort((a, b) => a.lap_ms - b.lap_ms);
  all[rec.track] = list.slice(0, LOCAL_KEEP);
  try {
    storage?.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the lap is just not kept */
  }
  const place = all[rec.track].findIndex((r) => r.lap_ms === rec.lap_ms && r.created_at === new Date(at).toISOString());
  return place + 1;
}

export function localBoard(trackId, storage = globalThis.localStorage) {
  const list = readLocal(storage)[trackId];
  return Array.isArray(list) ? list.filter((r) => Number.isFinite(r.lap_ms)) : [];
}

// --- online ---------------------------------------------------------------------

/** Each driver once, with their best lap, quickest first. */
export function bestPerDriver(rows, size = BOARD_SIZE) {
  const seen = new Map();
  for (const r of rows) {
    const k = r.name.toLowerCase();
    if (!seen.has(k) || r.lap_ms < seen.get(k).lap_ms) seen.set(k, r);
  }
  return [...seen.values()].sort((a, b) => a.lap_ms - b.lap_ms).slice(0, size);
}

/** Send a lap to the online table. Resolves to true when it was stored. */
export async function sendRecord(sb, rec) {
  if (!sb || !rec) return false;
  const { error } = await sb.from('lap_records').insert(rec);
  if (error) {
    console.info('[supabase] lap not recorded (the optional lap_records table may not be set up):', error.message);
    return false;
  }
  return true;
}

/**
 * The online leaderboard for a circuit. `wet`: null for all conditions, true for rain,
 * false for dry (day and night). Resolves to { rows } or { error: 'missing' | 'failed' }.
 */
export async function fetchBoard(sb, trackId, wet = null) {
  if (!sb) return { error: 'offline' };
  let q = sb.from('lap_records').select('name,lap_ms,weather,assist,created_at').eq('track', trackId);
  if (wet === true) q = q.eq('weather', 'rain');
  else if (wet === false) q = q.neq('weather', 'rain');
  const { data, error } = await q.order('lap_ms', { ascending: true }).limit(200);
  if (error) {
    // The table has not been created in this Supabase project.
    const missing = /lap_records|does not exist|schema cache/i.test(error.message || '') || error.code === '42P01' || error.code === 'PGRST205';
    return { error: missing ? 'missing' : 'failed' };
  }
  return { rows: bestPerDriver(data || []) };
}
