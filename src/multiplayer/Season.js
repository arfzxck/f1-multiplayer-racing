// Season mode: the circuits of the 2026 calendar in order, against the same five computer
// drivers all season, with points for every race and a championship table. The season is
// kept in this browser. No DOM access here: this file is also loaded by the Node tests.
import { COLOR_IDS, DESIGN_IDS, MAX_PLAYERS, MODE_IDS } from '../utils/Constants.js';
import { shuffle } from '../utils/Helpers.js';
import { AI_IDS, AI_NAMES } from '../game/AIDriver.js';
import { TRACK_IDS } from '../game/Tracks.js';

export const SEASON = {
  KEY: 'f1mp.season.v1',
  // The 2026 calendar as far as the game has the circuits (Sepang and the Nürburgring are not on it).
  CALENDAR: ['australia', 'china', 'suzuka', 'miami', 'canada', 'monaco', 'spain', 'austria', 'britain', 'belgium', 'hungary', 'netherlands', 'italy', 'madrid', 'azerbaijan', 'singapore', 'usa', 'mexico', 'brazil', 'lasvegas', 'qatar', 'abudhabi'],
  // Points for the six places, as for the first six in F1.
  POINTS: [25, 18, 15, 12, 10, 8],
  NIGHT: ['singapore', 'lasvegas', 'qatar', 'abudhabi'], // races held after dark
  RAIN: 0.15, // chance of a wet race
  CHANGING: 0.15, // chance of rain arriving during the race
  LAPS: [1, 2, 3, 5],
  SHORT: 8, // rounds in a short season (spread over the calendar)
};

/** The rounds of a season: every circuit, or `SEASON.SHORT` of them spread over the year. */
export function calendar(length = 'full') {
  const all = SEASON.CALENDAR.filter((id) => TRACK_IDS.includes(id));
  if (length !== 'short') return all;
  const n = SEASON.SHORT;
  return Array.from({ length: n }, (_, i) => all[Math.round((i * (all.length - 1)) / (n - 1))]);
}

/** The conditions at each round, decided when the season starts (the forecast). */
export function forecast(rounds, rnd = Math.random) {
  return rounds.map((id) => {
    if (SEASON.NIGHT.includes(id)) return 'night';
    const r = rnd();
    return r < SEASON.RAIN ? 'rain' : r < SEASON.RAIN + SEASON.CHANGING ? 'changing' : 'day';
  });
}

/**
 * A new season. `me` is the player's { name, color, design }; the computer drivers get
 * the other colours. Options: { ai, laps, mode, quali, length }.
 */
export function newSeason(me, opts = {}, rnd = Math.random) {
  const rounds = calendar(opts.length);
  const colors = shuffle(COLOR_IDS.filter((c) => c !== me.color));
  const names = shuffle(AI_NAMES.slice());
  const drivers = [{ id: 'solo', name: me.name, color: me.color, design: me.design }];
  for (let i = 0; i < MAX_PLAYERS - 1; i++) drivers.push({ id: `ai${i + 1}`, name: names[i], color: colors[i % colors.length], design: DESIGN_IDS[i % DESIGN_IDS.length] });
  return {
    v: 1,
    ai: AI_IDS.includes(opts.ai) ? opts.ai : 'medium',
    laps: SEASON.LAPS.includes(opts.laps) ? opts.laps : 3,
    mode: ['normal', 'hard'].includes(opts.mode) ? opts.mode : 'normal',
    quali: !!opts.quali,
    length: opts.length === 'short' ? 'short' : 'full',
    rounds,
    weather: forecast(rounds, rnd),
    drivers,
    results: [], // one per race run: { track, order: [ids], laps }
  };
}

/** The round to race next (0-based), or null when the season is over. */
export const nextRound = (s) => (s.results.length < s.rounds.length ? s.results.length : null);
export const seasonOver = (s) => nextRound(s) === null;

/** Points for a finishing place (1-based). */
export const pointsFor = (pos) => SEASON.POINTS[pos - 1] || 0;

/**
 * Add a race to the season: `table` is the race's results (in finishing order, with ids).
 * Returns the updated season, or the same one when the table does not fit it.
 */
export function addResult(s, table) {
  const r = nextRound(s);
  if (r === null || !Array.isArray(table)) return s;
  const ids = new Set(s.drivers.map((d) => d.id));
  const order = table.map((t) => t.id).filter((id) => ids.has(id));
  if (order.length !== s.drivers.length || new Set(order).size !== order.length) return s;
  return { ...s, results: [...s.results, { track: s.rounds[r], order }] };
}

/** The championship: [{ id, name, color, design, points, wins, podiums, best, last }] in order. */
export function standings(s) {
  const rows = s.drivers.map((d) => ({ ...d, points: 0, wins: 0, podiums: 0, best: null, places: [] }));
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const res of s.results) {
    res.order.forEach((id, i) => {
      const row = byId.get(id);
      if (!row) return;
      row.points += pointsFor(i + 1);
      row.places.push(i + 1);
      if (i === 0) row.wins++;
      if (i < 3) row.podiums++;
      if (row.best === null || i + 1 < row.best) row.best = i + 1;
    });
  }
  // Ties: more wins, then more second places, and so on (as in F1).
  const count = (r, p) => r.places.filter((x) => x === p).length;
  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    for (let p = 1; p <= MAX_PLAYERS; p++) if (count(b, p) !== count(a, p)) return count(b, p) - count(a, p);
    return a.id.localeCompare(b.id);
  });
  return rows;
}

/** A stored season is only used when it looks like one. */
export function validSeason(s) {
  if (!s || s.v !== 1 || !Array.isArray(s.rounds) || !Array.isArray(s.drivers) || !Array.isArray(s.results) || !Array.isArray(s.weather)) return false;
  if (!s.rounds.length || s.rounds.some((id) => !TRACK_IDS.includes(id)) || s.weather.length !== s.rounds.length) return false;
  if (s.drivers.length !== MAX_PLAYERS || !s.drivers.some((d) => d.id === 'solo')) return false;
  if (!AI_IDS.includes(s.ai) || !MODE_IDS.includes(s.mode) || !SEASON.LAPS.includes(s.laps)) return false;
  return s.results.length <= s.rounds.length && s.results.every((r) => Array.isArray(r.order) && r.order.length === MAX_PLAYERS);
}

const storage = () => {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
};

export function loadSeason(store = storage()) {
  try {
    const s = JSON.parse(store?.getItem(SEASON.KEY) || 'null');
    return validSeason(s) ? s : null;
  } catch {
    return null;
  }
}

export function saveSeason(s, store = storage()) {
  try {
    if (s) store?.setItem(SEASON.KEY, JSON.stringify(s));
    else store?.removeItem(SEASON.KEY);
    return true;
  } catch {
    return false;
  }
}
