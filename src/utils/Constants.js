// Shared constants. No DOM access here: this file is also loaded by the Node tests.

export const MAX_PLAYERS = 6;
export const MIN_PLAYERS = 2;
export const DEFAULT_LAPS = 3;
export const LAP_OPTIONS = [1, 2, 3, 5, 7, 10];
export const ROOM_CODE_LENGTH = 6;
// No 0/O, 1/I/L: codes are read aloud and typed on phones.
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const COLORS = [
  // `hex` is the colour used in lists and on the map, `body` the bodywork, `accent` the stripes.
  { id: 'teal', name: 'Black and teal', hex: '#00d2be', dark: '#00a596', body: '#14161a', accent: '#00d2be', team: 'AMG Mercedes' },
  { id: 'orange', name: 'Orange and black', hex: '#ff8000', dark: '#17181c', body: '#ff8000', accent: '#17181c', team: 'McLaren' },
  { id: 'ferrari', name: 'Red and yellow', hex: '#ff2800', dark: '#8f1300', body: '#ff2800', accent: '#ffe100', team: 'Ferrari' },
  { id: 'audi', name: 'Silver and red', hex: '#b4bac2', dark: '#15171b', body: '#b4bac2', accent: '#f50537', team: 'Audi' },
  { id: 'redbull', name: 'Navy, red and yellow', hex: '#3b5bdb', dark: '#d9122b', body: '#16224f', accent: '#ffc906', team: 'Red Bull' },
  { id: 'alpine', name: 'Blue and pink', hex: '#ff87bc', dark: '#0a2a5e', body: '#0a63c9', accent: '#ff87bc', team: 'Alpine' },
  { id: 'haas', name: 'White, red and black', hex: '#f1f3f6', dark: '#17181c', body: '#f1f3f6', accent: '#e6002b', team: 'Haas' },
  { id: 'williams', name: 'Blue and sky blue', hex: '#64c4ff', dark: '#041e42', body: '#0b3fb5', accent: '#64c4ff', team: 'Williams' },
  { id: 'aston', name: 'Green and lime', hex: '#1fa37c', dark: '#00352f', body: '#00665e', accent: '#cedc00', team: 'Aston Martin' },
  { id: 'cadillac', name: 'Black and silver', hex: '#7d8794', dark: '#4a4f57', body: '#101114', accent: '#d5d9df', team: 'Cadillac' },
  { id: 'racingbulls', name: 'White and blue', hex: '#8fb0ff', dark: '#1634cb', body: '#eef1f7', accent: '#4d7dff', team: 'Racing Bulls' },
];
export const COLOR_IDS = COLORS.map((c) => c.id);
export const colorById = (id) => COLORS.find((c) => c.id === id) || COLORS[0];

/** Paint of a car: bodywork, secondary panels and stripe colour. */
export function livery(id) {
  const c = colorById(id);
  return { main: c.body || c.hex, dark: c.dark, accent: c.accent || '#ffffff' };
}

// Normal: a straight race. Hard: every driver must make one pit stop.
export const MODES = [
  { id: 'normal', name: 'Normal', blurb: 'Straight race, no pit stop' },
  { id: 'hard', name: 'Hard', blurb: 'One pit stop is compulsory' },
  { id: 'extreme', name: 'Extreme', blurb: 'Long race: tyres last 4 laps, pit for new ones' },
];
export const MODE_IDS = MODES.map((m) => m.id);

// Conditions for a race: chosen with the mode. Rain changes the grip for everyone; night only the look.
export const WEATHER = [
  { id: 'day', name: 'Day', blurb: 'Dry track in daylight' },
  { id: 'night', name: 'Night', blurb: 'Dry track under floodlights' },
  { id: 'rain', name: 'Rain', blurb: 'Wet track: less grip, longer braking, spray from the cars' },
  { id: 'changing', name: 'Changing', blurb: 'Starts dry: rain arrives during the race and the track gets wet' },
];
export const WEATHER_IDS = WEATHER.map((w) => w.id);

// Quick chat: fixed messages only (nothing typed, so nothing to moderate).
export const QUICK_CHAT = [
  { id: 'gl', text: 'Good luck!' },
  { id: 'ready', text: 'Ready!' },
  { id: 'wait', text: 'Wait for me' },
  { id: 'go', text: "Let's go!" },
  { id: 'gg', text: 'GG' },
  { id: 'nice', text: 'Nice race' },
  { id: 'sorry', text: 'Sorry!' },
  { id: 'again', text: 'Rematch?' },
  { id: 'up', text: '\u{1F44D}' },
  { id: 'lol', text: '\u{1F602}' },
  { id: 'fire', text: '\u{1F525}' },
  { id: 'wow', text: '\u{1F62E}' },
];
export const CHAT_GAP_MS = 1500; // the shortest time between two messages from one player
export const WET = {
  GRIP: 0.78, // share of the cornering grip left on a wet track
  BRAKE: 0.8, // share of the braking power
};

// Changing conditions: the race starts dry and the rain arrives somewhere between these
// shares of the expected race time; the track then gets wet over RAMP_MS.
export const RAIN = { FROM: 0.2, TO: 0.55, RAMP_MS: 20000 };

// Extreme mode: a long race on tyres that wear out.
export const EXTREME = {
  TYRE_LAPS: 4, // laps a set of tyres lasts
  WORN_FIRST: 0.1, // top speed lost on the first lap after that (the fifth lap runs at 90%)
  WORN_STEP: 0.05, // and on every further lap: 85% on the sixth, 80% on the seventh, ...
  WORN_MIN: 0.1, // the car always keeps this much
  MIN_LAPS: 10,
  MAX_LAPS: 50,
};

/** The number of laps a race of this mode may have, as close to `laps` as the rules allow. */
/** Share of the top speed left on tyres that have completed `age` laps. */
export const tyreSpeed = (age) => (age < EXTREME.TYRE_LAPS ? 1 : Math.max(EXTREME.WORN_MIN, 1 - EXTREME.WORN_FIRST - EXTREME.WORN_STEP * (age - EXTREME.TYRE_LAPS)));

export function fixLaps(laps, mode) {
  if (mode === 'extreme') return Number.isInteger(laps) ? Math.min(EXTREME.MAX_LAPS, Math.max(EXTREME.MIN_LAPS, laps)) : EXTREME.MIN_LAPS;
  if (!LAP_OPTIONS.includes(laps)) return laps > LAP_OPTIONS[LAP_OPTIONS.length - 1] ? LAP_OPTIONS[LAP_OPTIONS.length - 1] : DEFAULT_LAPS;
  return mode === 'hard' ? Math.max(2, laps) : laps; // a hard race has a pit stop to fit in
}
/** A lap count some mode accepts (for data from other players). */
export const validLaps = (laps) => LAP_OPTIONS.includes(laps) || (Number.isInteger(laps) && laps >= EXTREME.MIN_LAPS && laps <= EXTREME.MAX_LAPS);

export const PIT = {
  SPEED: 178, // pit lane limit, about 80 km/h
  TYRES: 4, // tyres to hit in the pit stop game
  MIN_STOP_MS: 1300, // shortest possible stop
  SEEN_STOP_MS: 800, // how long other players must see a car standing in the pits
  OVERRUN: 140, // a car that brakes late may come to rest this far past the box and still be served
};

export const DESIGNS = [
  { id: 'arrow', name: 'Arrow GP', blurb: 'Centre stripe' },
  { id: 'viper', name: 'Viper RS', blurb: 'Twin side flashes' },
  { id: 'titan', name: 'Titan X', blurb: 'Two-tone body' },
];
export const DESIGN_IDS = DESIGNS.map((d) => d.id);

// World units are pixels. A car is 46 units long (~5.6 m), so 1 m is about 8 units.
export const TRACK = {
  SECTORS: 24, // timing sectors used for lap validation
  SAMPLE_STEP: 10,
};

export const PHYS = {
  FIXED_DT: 1 / 120,
  VTOP: 680,
  VTOP_BOOST: 820,
  ACCEL: 470,
  ACCEL_BOOST: 760,
  BRAKE: 950,
  REVERSE_ACCEL: 260,
  REVERSE_VMAX: 170,
  ROLL: 55,
  ROLL_K: 0.1,
  HANDBRAKE_DECEL: 420,
  WHEELBASE: 30,
  MAX_STEER: 0.6,
  LAT_ACC: 760, // steering is limited so the car never asks for more lateral acceleration than this
  GRIP: 10,
  GRIP_DRIFT: 5.5,
  GRIP_HANDBRAKE: 1.6,
  DRIFT_START: 560,
  DRIFT_FULL: 760,
  GRASS_ENGINE: 0.5,
  GRASS_DRAG: 0.9,
  GRASS_GRIP: 0.5,
  STEER_RATE: 5.5,
  STEER_RETURN: 8,
  BOOST_DURATION: 3,
  BOOST_RECHARGE: 9,
  BOOST_COOLDOWN: 2,
  BOOST_MIN: 0.2,
  CAR_RADIUS: 12,
  CAR_CIRCLE_OFFSET: 11,
  RESTITUTION: 0.3,
  KMH: 0.45, // units/s -> km/h
};

export const NET = {
  SEND_HZ: 10,
  IDLE_SEND_MS: 400, // countdown / after finishing
  INTERP_DELAY_MS: 130,
  EXTRAP_MAX_MS: 300,
  BUFFER: 24,
  STALE_MS: 4000,
};

export const RACE = {
  COUNTDOWN_MS: 5500,
  FINISH_GRACE_MS: 30000, // time the rest of the field gets after the winner finishes
  DC_GRACE_MS: 30000, // a racer who dropped out is retired after this long (time to rejoin)
  END_WAIT_MS: 1200,
  CLAIM_TOLERANCE_MS: 1500,
  MAX_CLAIM_LEAD_MS: 2500,
};

// Qualifying before a VS AI race: an out lap from the grid, then two timed laps. Every car
// is on the circuit at once and they pass through each other; the faster timed lap sets
// the grid place.
export const QUALI = { LAPS: 3 };
