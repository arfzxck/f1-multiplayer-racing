// Small shared helpers. No DOM access at module level: also loaded by the Node tests.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const wrapAngle = (a) => {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
};

let clockFn = () =>
  typeof performance !== 'undefined' && performance.timeOrigin
    ? performance.timeOrigin + performance.now()
    : Date.now();
/** Milliseconds, monotonic in the browser. Tests replace it with a virtual clock. */
export const now = () => clockFn();
export const setClock = (fn) => {
  clockFn = fn;
};

export function randomId(len = 8, alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789') {
  let out = '';
  const n = alphabet.length;
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const buf = new Uint32Array(len);
    crypto.getRandomValues(buf);
    for (let i = 0; i < len; i++) out += alphabet[buf[i] % n];
  } else {
    for (let i = 0; i < len; i++) out += alphabet[Math.floor(Math.random() * n)];
  }
  return out;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Emitter {
  constructor() {
    this._ls = new Map();
  }
  on(evt, fn) {
    if (!this._ls.has(evt)) this._ls.set(evt, new Set());
    this._ls.get(evt).add(fn);
    return () => this._ls.get(evt)?.delete(fn);
  }
  emit(evt, ...args) {
    const set = this._ls.get(evt);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(...args);
      } catch (err) {
        console.error(`[${evt}] listener failed`, err);
      }
    }
  }
}

/** Nicknames come from other players, so they are always cleaned before use. */
export function sanitizeName(raw) {
  let s = typeof raw === 'string' ? raw : '';
  s = s
    .replace(/[\u0000-\u001f\u007f<>&"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14);
  return s || 'Driver';
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function formatTime(ms) {
  if (ms == null || !isFinite(ms)) return '--:--.---';
  ms = Math.max(0, Math.round(ms));
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}

export function formatGap(ms) {
  if (ms == null || !isFinite(ms)) return '';
  return `+${(ms / 1000).toFixed(3)}`;
}

/** World units per second to km/h (1 m is about 8 units). */
export const speedToKmh = (v) => Math.round(Math.abs(v) * 0.45);

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
