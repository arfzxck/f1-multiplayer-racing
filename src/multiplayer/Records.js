// Best laps: kept in this browser for every circuit, and, when the optional Supabase
// table `lap_records` exists (supabase/schema.sql), shared on an online leaderboard.
// A lap goes online with the path the car drove, to the `submit-lap` Edge Function, which
// stores it only when the path is believable (supabase/functions/submit-lap/validate.js).
// Until that function is deployed the lap is added to the table directly, as before.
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

/** The path of a lap for the leaderboard check: [t, x, y, ...] from a ghost (Ghost.js). */
export function lapTrace(ghost) {
  if (!ghost || !Array.isArray(ghost.f)) return null;
  const out = [];
  for (let i = 0; i < ghost.f.length; i += 6) out.push(ghost.f[i], Math.round(ghost.f[i + 1]), Math.round(ghost.f[i + 2]));
  return out;
}

/**
 * Send a lap online. With its path it goes to the submit-lap Edge Function; when that is
 * not deployed (or there is no path) it is added to the table directly. Resolves to
 * 'stored', 'refused' (the check turned it down) or 'failed'.
 */
export async function sendRecord(sb, rec, trace = null) {
  if (!sb || !rec) return 'failed';
  if (trace) {
    const { error } = await sb.functions.invoke('submit-lap', { body: { ...rec, trace } });
    if (!error) return 'stored';
    const status = error.context?.status;
    if (status === 429) return 'busy'; // too many laps from this name this hour: try again later
    if (status === 422 || status === 413) {
      let why = '';
      try {
        why = (await error.context.json()).reason || '';
      } catch {
        /* no reason given */
      }
      console.info('[supabase] lap not accepted by the leaderboard:', why || status);
      return 'refused';
    }
    // Not deployed (404) or not reachable: fall through to the table.
  }
  return (await insertRecord(sb, rec)) ? 'stored' : 'failed';
}

// --- best laps that did not get online --------------------------------------------
//
// The best lap at a circuit in each condition is kept as the ghost, with its path, so a
// lap the leaderboard missed (offline, or too many laps in an hour) can be sent later.

const SENT_KEY = 'f1mp.sent.v1';

function readSent(storage) {
  try {
    const v = JSON.parse(storage?.getItem(SENT_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Remember that this lap is on the leaderboard (or never will be), so it is not sent again. */
export function markSent(rec, storage = globalThis.localStorage) {
  const all = readSent(storage);
  const k = `${rec.track}.${rec.weather}`;
  if (!(all[k] <= rec.lap_ms)) all[k] = rec.lap_ms;
  try {
    storage?.setItem(SENT_KEY, JSON.stringify(all));
  } catch {
    /* storage full: at worst the online check runs again next time */
  }
}

/**
 * Send the best laps (ghosts) the online leaderboard does not have yet. Stops at the first
 * sign of trouble (offline, or the hourly limit) and goes on another time.
 * Resolves to { sent, stop } with stop null, 'busy' or 'failed'.
 */
export async function catchUpBests(sb, name, ghosts, storage = globalThis.localStorage) {
  const n = sanitizeName(name || '');
  const out = { sent: 0, stop: null };
  if (!sb || !n) return out;
  for (const g of ghosts) {
    if (!g || !WEATHER_IDS.includes(g.weather) || g.weather === 'changing') continue;
    const rec = { track: g.track, name: n, lap_ms: Math.round(g.lapMs), weather: g.weather, assist: 'off' };
    if (readSent(storage)[`${rec.track}.${rec.weather}`] <= rec.lap_ms) continue;
    const { data, error } = await sb.from('lap_records').select('lap_ms').eq('track', rec.track).eq('name', n).eq('weather', rec.weather).lte('lap_ms', rec.lap_ms).limit(1);
    if (error) return { ...out, stop: 'failed' };
    if (data?.length) {
      markSent(rec, storage);
      continue;
    }
    const mine = localBoard(rec.track, storage).find((r) => r.lap_ms === rec.lap_ms && r.weather === rec.weather);
    if (mine && ASSIST_IDS.includes(mine.assist)) rec.assist = mine.assist;
    const res = await sendRecord(sb, rec, lapTrace(g));
    if (res === 'busy' || res === 'failed') return { ...out, stop: res };
    markSent(rec, storage); // stored, or refused for good
    if (res === 'stored') out.sent++;
  }
  return out;
}

async function insertRecord(sb, rec) {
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
