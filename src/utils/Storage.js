import { normalizeKeys } from '../game/Keys.js';
import { DEFAULT_TRACK, TRACK_IDS } from '../game/Tracks.js';
import { ASSIST_IDS } from '../game/Assist.js';
import { COLOR_IDS, DESIGN_IDS, LAP_OPTIONS, MODE_IDS, WEATHER_IDS, fixLaps } from './Constants.js';
import { AI_IDS, DEFAULT_AI } from '../game/AIDriver.js';
import { clamp } from './Helpers.js';

const SETTINGS_KEY = 'f1mp.settings.v1';
const PROFILE_KEY = 'f1mp.profile.v1';

const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key)) || {};
  } catch {
    return {};
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable (private mode): preferences just won't persist */
  }
};

export function loadSettings() {
  const s = read(SETTINGS_KEY);
  const num = (v, d, a, b) => (typeof v === 'number' && isFinite(v) ? clamp(v, a, b) : d);
  return {
    volume: num(s.volume, 0.8, 0, 1),
    music: num(s.music, 0.5, 0, 1),
    sfx: s.sfx !== false,
    quality: ['low', 'medium', 'high'].includes(s.quality) ? s.quality : 'high',
    sensitivity: num(s.sensitivity, 1, 0.5, 1.6),
    assist: ASSIST_IDS.includes(s.assist) ? s.assist : 'off',
    fullscreen: s.fullscreen === true,
    camera: s.camera === 'cockpit' ? 'cockpit' : 'chase',
    brakeMarker: s.brakeMarker === 'off' ? 'off' : 'on',
    ghost: s.ghost === 'off' ? 'off' : 'on', // practice: race against my best lap
    quali: s.quali === 'on' ? 'on' : 'off', // VS AI: qualifying sets the grid
    keys: normalizeKeys(s.keys),
    map: TRACK_IDS.includes(s.map) ? s.map : DEFAULT_TRACK,
    mode: MODE_IDS.includes(s.mode) ? s.mode : 'normal',
    weather: WEATHER_IDS.includes(s.weather) ? s.weather : 'day',
    ai: AI_IDS.includes(s.ai) ? s.ai : DEFAULT_AI,
    aiLaps: LAP_OPTIONS.includes(s.aiLaps) ? s.aiLaps : 3,
    xLaps: fixLaps(s.xLaps, 'extreme'), // laps of an extreme race
  };
}
export const saveSettings = (s) => write(SETTINGS_KEY, s);

export function loadProfile() {
  const p = read(PROFILE_KEY);
  return {
    name: typeof p.name === 'string' ? p.name.slice(0, 14) : '',
    color: COLOR_IDS.includes(p.color) ? p.color : 'ferrari',
    design: DESIGN_IDS.includes(p.design) ? p.design : 'arrow',
  };
}
export const saveProfile = (p) => write(PROFILE_KEY, p);

/** Per-tab identity, so two tabs in one browser are two different players. */
export function loadPlayerId(make) {
  try {
    let id = sessionStorage.getItem('f1mp.pid');
    if (!id) {
      id = make();
      sessionStorage.setItem('f1mp.pid', id);
    }
    return id;
  } catch {
    return make();
  }
}
export function storePlayerId(id) {
  try {
    sessionStorage.setItem('f1mp.pid', id);
  } catch {
    /* ignore */
  }
}

// Rejoining: while I race in a room, remember the room and my player id, so after a
// reload, a closed tab or a phone that dropped the page I can come straight back.
const REJOIN_KEY = 'f1mp.rejoin.v1';
const REJOIN_MAX_AGE = 10 * 60 * 1000;
export function storeRejoin(code, id) {
  try {
    if (code && id) localStorage.setItem(REJOIN_KEY, JSON.stringify({ code, id, at: Date.now() }));
    else localStorage.removeItem(REJOIN_KEY);
  } catch {
    /* ignore */
  }
}
/** The player id to rejoin room `code` with, or null. */
export function rejoinId(code) {
  try {
    const r = JSON.parse(localStorage.getItem(REJOIN_KEY));
    if (r && r.code === code && typeof r.id === 'string' && Date.now() - r.at < REJOIN_MAX_AGE) return r.id;
  } catch {
    /* ignore */
  }
  return null;
}
