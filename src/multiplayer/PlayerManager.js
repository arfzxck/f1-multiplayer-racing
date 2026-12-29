import { MODE_IDS, WEATHER_IDS } from '../utils/Constants.js';
import { TRACK_IDS } from '../game/Tracks.js';
import { COLORS, COLOR_IDS, DESIGN_IDS, MAX_PLAYERS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, validLaps } from '../utils/Constants.js';
import { isNum, sanitizeName } from '../utils/Helpers.js';

const STATUSES = ['lobby', 'racing', 'results'];

/** Clean one presence entry. Everything in it was written by another browser. */
export function sanitizePlayer(id, meta) {
  if (typeof id !== 'string' || !/^[a-z0-9]{4,16}$/.test(id)) return null;
  if (!meta || typeof meta !== 'object') return null;
  if (!isNum(meta.joinedAt)) return null;
  return {
    id,
    name: sanitizeName(meta.name),
    color: COLOR_IDS.includes(meta.color) ? meta.color : null,
    design: DESIGN_IDS.includes(meta.design) ? meta.design : DESIGN_IDS[0],
    ready: meta.ready === true,
    joinedAt: meta.joinedAt,
    status: STATUSES.includes(meta.status) ? meta.status : 'lobby',
    laps: validLaps(meta.laps) ? meta.laps : null,
    map: TRACK_IDS.includes(meta.map) ? meta.map : null,
    mode: MODE_IDS.includes(meta.mode) ? meta.mode : null,
    weather: WEATHER_IDS.includes(meta.weather) ? meta.weather : null,
  };
}

/** Earlier joiner first; ties broken by id so every client agrees on the order. */
export const comparePlayers = (a, b) => a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Presence state (id -> meta) to an ordered roster. The first entry is the host. */
export function sortPlayers(state) {
  const list = [];
  for (const id of Object.keys(state || {})) {
    const p = sanitizePlayer(id, state[id]);
    if (p) list.push(p);
  }
  return list.sort(comparePlayers);
}

export function freeColor(players, exceptId) {
  const taken = new Set(players.filter((p) => p.id !== exceptId).map((p) => p.color));
  const c = COLORS.find((col) => !taken.has(col.id));
  return c ? c.id : null;
}

export function normalizeCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

export function isValidCode(code) {
  if (typeof code !== 'string' || code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  return true;
}

/**
 * Players who take part when the host starts: everyone ready, plus anyone still on the
 * results screen, plus the host (pressing Start is the host's "ready").
 */
export function gridCandidates(players, hostId = null) {
  return players.filter((p) => p.status !== 'racing' && (p.ready || p.status === 'results' || p.id === hostId)).slice(0, MAX_PLAYERS);
}

/** Players in the lobby who have not pressed Ready yet. The race cannot start while there are any. */
export function notReady(players, hostId = null) {
  return players.filter((p) => p.status === 'lobby' && !p.ready && p.id !== hostId);
}

export const raceInProgress = (players) => players.some((p) => p.status === 'racing');
