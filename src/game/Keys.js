// Keyboard controls the player can change (Settings → Controls). Each action has two
// keys, a main one and a spare. No DOM access here: this file is also loaded by the
// Node tests. Keys are KeyboardEvent.code values ('KeyW', 'ArrowUp', 'Space', ...).

export const ACTIONS = [
  { id: 'up', name: 'Accelerate' },
  { id: 'down', name: 'Brake / reverse' },
  { id: 'left', name: 'Steer left' },
  { id: 'right', name: 'Steer right' },
  { id: 'boost', name: 'Boost' },
  { id: 'handbrake', name: 'Handbrake' },
  { id: 'camera', name: 'Change camera' },
  { id: 'pause', name: 'Pause' },
  { id: 'restart', name: 'Restart (alone)' },
];
export const ACTION_IDS = ACTIONS.map((a) => a.id);

export const DEFAULT_KEYS = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  boost: ['ShiftLeft', 'ShiftRight'],
  handbrake: ['Space', null],
  camera: ['KeyC', null],
  pause: ['KeyP', null],
  restart: ['KeyR', null],
};

// Keys that cannot be used: Escape always opens the leave / pause menu, Tab moves the
// focus, the number keys send quick chat, and F-keys belong to the browser.
const RESERVED = /^(Escape|Tab|Digit[0-9]|F[0-9]+|Meta(Left|Right)|ContextMenu)$/;
export const canBind = (code) => typeof code === 'string' && /^[A-Za-z0-9]+$/.test(code) && !RESERVED.test(code);

/** A clean copy of saved keys: unknown or reserved entries fall back to the defaults. */
export function normalizeKeys(saved) {
  const out = {};
  const used = new Set();
  for (const id of ACTION_IDS) {
    const src = Array.isArray(saved?.[id]) ? saved[id] : DEFAULT_KEYS[id];
    out[id] = [0, 1].map((k) => {
      const code = src[k] ?? null;
      if (code === null || !canBind(code) || used.has(code)) return null;
      used.add(code);
      return code;
    });
    if (!out[id][0] && !out[id][1]) out[id] = DEFAULT_KEYS[id].slice(); // never leave an action without a key
  }
  return out;
}

/**
 * Put `code` on `action` in `slot` (0 main, 1 spare). A key does one thing only: if it
 * was on another action it moves, and that action keeps its other key (or gets this
 * slot's old key, so it is never left with none). Returns a new object.
 */
export function assignKey(keys, action, slot, code) {
  if (!canBind(code) || !ACTION_IDS.includes(action) || (slot !== 0 && slot !== 1)) return keys;
  const out = Object.fromEntries(ACTION_IDS.map((id) => [id, keys[id].slice()]));
  const old = out[action][slot];
  for (const id of ACTION_IDS) {
    for (const k of [0, 1]) {
      if (out[id][k] !== code || (id === action && k === slot)) continue;
      out[id][k] = null;
      if (!out[id][0] && !out[id][1]) out[id][k] = old; // swap rather than leave it empty
    }
  }
  out[action][slot] = code;
  return out;
}

/** code → action, for the input handler. */
export function keyMap(keys) {
  const m = {};
  for (const id of ACTION_IDS) for (const code of keys[id]) if (code) m[code] = id;
  return m;
}

/** A short label for a key code, for the Settings screen and help text. */
export function keyName(code) {
  if (!code) return '—';
  const names = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', ShiftLeft: 'L Shift', ShiftRight: 'R Shift', ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl', AltLeft: 'L Alt', AltRight: 'R Alt', Enter: 'Enter', Backspace: 'Backspace' };
  if (names[code]) return names[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}
