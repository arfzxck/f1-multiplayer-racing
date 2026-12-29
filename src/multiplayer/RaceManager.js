import { COLOR_IDS, DESIGN_IDS, EXTREME, MAX_PLAYERS, MODE_IDS, NET, PHYS, PIT, QUALI, RACE, RAIN, WEATHER_IDS, WET, fixLaps, tyreSpeed } from '../utils/Constants.js';
import { Emitter, clamp, now, randomId, sanitizeName, shuffle, wrapAngle } from '../utils/Helpers.js';
import { Car } from '../game/Car.js';
import { stepCar } from '../game/Physics.js';
import { assistInput } from '../game/Assist.js';
import { ReplayRecorder } from '../game/Replay.js';
import { resolveBarrier, resolveCarCar, resolvePair } from '../game/Collision.js';
import { LapTracker } from '../game/LapManager.js';
import { TRACK_IDS } from '../game/Tracks.js';
import { AI_IDS, AI_NAMES, aiInput, makeAI } from '../game/AIDriver.js';
import { SnapshotBuffer, decodeState, encodeState } from './NetworkSync.js';

/**
 * Changing conditions: when the rain starts, in race ms. Whoever starts the race picks a
 * share of it (`msg.rain`) and sends it, so every car gets wet at the same moment. The
 * expected race time is rough (an average of about 55% of the top speed): any point in
 * the middle of the race will do.
 */
export function rainStart(share, laps, trackLength) {
  return Math.round(((laps * trackLength) / (PHYS.VTOP * 0.55)) * 1000 * clamp(share, 0, 1));
}

/** Qualifying: the best timed lap (the first lap, from the grid, is the out lap), or null. */
export function qualiLap(tracker) {
  const ct = tracker.crossTimes;
  let best = null;
  for (let i = 2; i < ct.length; i++) {
    const d = ct[i] - ct[i - 1];
    if (best === null || d < best) best = d;
  }
  return best;
}

const FIXED_MS = PHYS.FIXED_DT * 1000;
const NO_INPUT = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

/**
 * Runs one race on this client.
 *
 * Every client simulates only its own car and broadcasts its position. Nobody is
 * trusted for results:
 *   - each client follows every other car through the timing sectors using the
 *     positions it receives, and only accepts a finish it has seen happen,
 *   - position jumps faster than a car can travel are ignored for lap credit,
 *   - claimed finish times are bounded by when the finish was observed.
 *   - in hard mode a finish only counts for a car that was seen standing in the pits.
 * The host only starts the race and announces the end; the classification is
 * computed locally by every client from the same validated data.
 */
export class RaceManager extends Emitter {
  constructor(track) {
    super();
    this.track = track;
    this.clock = now;
    this.room = null;
    this.phase = 'idle'; // idle | countdown | racing | ended
    this.entries = new Map();
    this.me = null;
    this.input = { ...NO_INPUT };
    this.sensitivity = 1;
    this.recorder = new ReplayRecorder();
    this.assist = 'off'; // the player's driving assist: 'off', 'brake' or 'full' (set from the settings)
    // VS AI: cars touch and the computer drivers race in traffic. Off, every car drives
    // through the others as if alone on the track (used to measure clean-air pace).
    this.contact = true;
    this.session = 'race'; // or 'quali': qualifying before a VS AI race
    this.rainAt = null; // changing conditions: race ms when the rain starts
    this.wetness = 0; // 0 dry .. 1 wet
    this.ghost = null; // practice: a GhostPlayer of my best lap here
    this.ghostDelta = null;
    this.results = null;
    this.raceId = null;
    this.laps = 0;
    this.mode = 'normal';
    this.weather = 'day';
    // My pit stop: none -> in (autopilot drives to the box) -> stopped -> out -> none
    this.pit = { phase: 'none', request: false, stopT: 0, release: false };
    this._offs = [];
  }

  get active() {
    return this.phase === 'countdown' || this.phase === 'racing';
  }

  attachRoom(room) {
    this.detachRoom();
    this.room = room;
    this._offs = [
      room.onMsg('start', (d, from) => this._onStart(d, from)),
      room.onMsg('s', (d, from) => this._onState(d, from)),
      room.onMsg('end', (d, from) => this._onEnd(d, from)),
      room.onMsg('resume', (d, from) => this._onResume(d, from)),
      room.onMsg('bye', (d, from) => this._onBye(d, from)),
      room.onMsg('wantResume', (d, from) => this._offerResume(from)),
      room.on('left', (p) => this._setConnected(p.id, false)),
      room.on('joined', (p) => {
        this._setConnected(p.id, true);
        this._offerResume(p.id);
      }),
    ];
  }

  detachRoom() {
    this._ask = null;
    for (const off of this._offs) off();
    this._offs = [];
    this.room = null;
  }

  /** Stop without results (leaving the room, quitting practice). */
  abort() {
    this.phase = 'idle';
    this.paused = false;
    this.entries.clear();
    this.me = null;
  }

  // --- starting -----------------------------------------------------------

  /** Host only: announce a race for these players. */
  hostStart(players, laps, map = this.track.id, mode = 'normal', weather = 'day') {
    if (!this.room || !this.room.isHost || this.active) return false;
    const grid = shuffle(players.slice(0, MAX_PLAYERS)).map((p) => ({ id: p.id, name: p.name, color: p.color, design: p.design }));
    const msg = { r: randomId(5), laps, map, mode, weather, at: Math.round(this.clock() + RACE.COUNTDOWN_MS), grid };
    this._addRain(msg);
    this.room.send('start', msg);
    this._begin(msg, msg.at, this.room.id);
    return true;
  }

  /**
   * No network: practice alone, or with `aiLevel` a race against five computer drivers
   * of that level, simulated on this machine.
   */
  startSolo(profile, laps, map = this.track.id, mode = 'normal', aiLevel = null, weather = 'day', opts = {}) {
    const id = 'solo';
    const meRow = { id, name: profile.name, color: profile.color, design: profile.design };
    let grid = [meRow];
    if (Array.isArray(opts.grid) && AI_IDS.includes(aiLevel)) {
      // The race after qualifying: the same drivers, in the order they qualified.
      grid = opts.grid.map((g) => (g.id === id ? meRow : { ...g, ai: aiLevel }));
    } else if (AI_IDS.includes(aiLevel)) {
      const colors = shuffle(COLOR_IDS.filter((c) => c !== profile.color));
      const names = shuffle(AI_NAMES.slice());
      for (let i = 0; i < MAX_PLAYERS - 1; i++) {
        grid.push({ id: `ai${i + 1}`, name: names[i], color: colors[i % colors.length], design: DESIGN_IDS[i % DESIGN_IDS.length], ai: aiLevel });
      }
      grid = shuffle(grid);
    }
    const quali = !!opts.quali && grid.length > 1;
    // Qualifying is a plain session: no pit stop owed, no tyre wear.
    const msg = { r: randomId(5), laps: quali ? QUALI.LAPS : laps, map, mode: quali ? 'normal' : mode, weather, grid };
    if (quali) msg.session = 'quali';
    this._addRain(msg);
    this._begin(msg, this.clock() + 4200, id);
  }

  _addRain(msg) {
    if (msg.weather === 'changing') msg.rain = Math.round((RAIN.FROM + Math.random() * (RAIN.TO - RAIN.FROM)) * 1000) / 1000;
  }

  /** After qualifying: the grid for the race, pole first (each driver's row from the session). */
  qualifiedGrid() {
    if (this.session !== 'quali' || !this.results || !this.grid) return null;
    return this.results.map((r) => this.grid.find((g) => g.id === r.id)).filter(Boolean);
  }

  _onStart(d, from) {
    if (!this.room || from !== this.room.hostId) return;
    if (this.active) return; // a race in progress cannot be replaced
    if (!d || typeof d.r !== 'string' || !Array.isArray(d.grid) || typeof d.at !== 'number') return;
    const myId = this.room.id;
    if (!d.grid.some((g) => g && g.id === myId)) {
      this.emit('startedWithoutMe');
      return;
    }
    // The start time is on the host's clock; convert it to mine.
    let localStart = d.at - this.room.offset;
    const eta = localStart - this.clock();
    if (eta < 1500 || eta > RACE.COUNTDOWN_MS + 3000) localStart = this.clock() + clamp(eta, 3300, RACE.COUNTDOWN_MS);
    this._begin(d, localStart, myId);
  }

  _begin(msg, localStart, myId) {
    this.raceId = msg.r;
    this.startMsg = msg;
    // Qualifying only exists in a race against the computer.
    this.session = msg.session === 'quali' && myId === 'solo' ? 'quali' : 'race';
    this.grid = msg.grid.map((g) => ({ ...g }));
    this.ghost = null; // practice sets its ghost after the start // kept, so a driver who drops out can be sent the race again
    // Everyone races on the circuit the host announced.
    if (TRACK_IDS.includes(msg.map) && msg.map !== this.track.id) this.track.load(msg.map);
    this.mode = MODE_IDS.includes(msg.mode) && this.track.pit ? msg.mode : 'normal';
    // A hard race needs at least two laps (there is a stop to make), an extreme race 10 to 50.
    this.laps = fixLaps(msg.laps, this.mode);
    // Everyone races in the conditions the host announced: in the rain every car has less grip.
    this.weather = WEATHER_IDS.includes(msg.weather) ? msg.weather : 'day';
    const wet = this.weather === 'rain';
    // Changing conditions: dry until rainAt (race ms), then wet over RAIN.RAMP_MS.
    this.rainAt = this.weather === 'changing' ? rainStart(Number.isFinite(msg.rain) ? msg.rain : 0.4, this.laps, this.track.length) : null;
    this.wetness = wet ? 1 : 0;
    this.pit = { phase: 'none', request: false, stopT: 0, release: false };
    this.localStart = localStart;
    this.phase = 'countdown';
    this.results = null;
    this.entries.clear();
    const seen = new Set();
    let slotIndex = 0;
    for (const g of msg.grid.slice(0, MAX_PLAYERS)) {
      if (!g || typeof g.id !== 'string' || seen.has(g.id)) continue;
      seen.add(g.id);
      const slot = this.track.gridSlot(slotIndex);
      const car = new Car(g.id, sanitizeName(g.name), g.color, g.design);
      car.place(slot);
      car.tyreK = 1;
      car.accK = 1;
      car.latK = wet ? WET.GRIP : 1;
      car.brakeK = wet ? WET.BRAKE : 1;
      const isMe = g.id === myId;
      // Computer drivers only exist in a solo race; a grid from the network cannot add any.
      const ai = !isMe && myId === 'solo' && AI_IDS.includes(g.ai) ? makeAI(g.ai, Math.random, this.laps, this.track.id, wet ? 'rain' : 'day') : null;
      if (ai) {
        // The best computer drivers get a stronger engine and more cornering grip (already
        // cut for the rain in their profile).
        car.accK = ai.cfg.acc || 1;
        car.latK = ai.cfg.lat || 1;
      }
      const e = {
        id: g.id,
        car,
        isMe,
        slot: slotIndex,
        ai,
        pit: ai ? { phase: 'none', stopT: 0, release: false } : null,
        tracker: new LapTracker(this.track, isMe || ai ? 1 : 2),
        buf: isMe || ai ? null : new SnapshotBuffer(),
        connected: true,
        dcAt: 0,
        lastRecv: 0,
        lagBase: null,
        hint: -1,
        near: ai ? car.near : {},
        finished: false,
        finishTime: null,
        claim: null,
        seenFinish: null, // finish time measured from the positions we received
        seenAt: 0,
        dnf: false,
        rejected: 0,
        pits: 0, // my own completed stops
        tyreFit: 1, // extreme mode: the line crossing that started the first lap on this set of tyres
        pitMs: 0, // how long we have watched this car stand in the pits
      };
      e.tracker.reset(slot.s);
      this.entries.set(g.id, e);
      slotIndex++;
    }
    this.me = this.entries.get(myId);
    this.aiCount = 0;
    this._field = null;
    for (const e of this.entries.values()) if (e.ai) this.aiCount++;
    this.firstFinish = null;
    this.paused = false;
    this.resumeAt = 0;
    this.simT = 0;
    this.lastSend = 0;
    this.lastCount = null;
    this.endPending = 0;
    this.hostOrder = null;
    this.minTime = ((this.laps * this.track.length) / PHYS.VTOP_BOOST) * 1000;
    this.recorder.reset([...this.entries.values()]);
    this.emit('start', { laps: this.laps, raceId: this.raceId, mode: this.mode, weather: this.weather });
  }

  // --- per-frame ----------------------------------------------------------

  raceTime() {
    return (this.paused ? this.pausedAt : this.clock()) - this.localStart;
  }

  /**
   * Freeze a race that is not in a room (practice, VS AI): my car, the computer
   * drivers and the race clock all stop. A room race cannot be paused.
   */
  pause() {
    if (!this.active || this.room || this.paused) return false;
    this.paused = true;
    this.pausedAt = this.clock();
    this.resumeAt = 0;
    this.emit('paused');
    return true;
  }

  /** Count down, then carry on exactly where the race stopped. */
  resume(delayMs = 3000) {
    if (!this.paused || this.resumeAt) return;
    this.resumeAt = this.clock() + delayMs;
    this.lastCount = null;
  }

  update() {
    if (!this.active) {
      this._askAgain();
      return;
    }
    const t = this.clock();
    if (this.paused) {
      if (!this.resumeAt) return;
      if (t < this.resumeAt) {
        const c = Math.ceil((this.resumeAt - t) / 1000);
        if (c !== this.lastCount) {
          this.lastCount = c;
          this.emit('resumeCount', c);
        }
        return;
      }
      // Move the start of the race later by the time spent paused: nothing else changes.
      this.localStart += t - this.pausedAt;
      this.paused = false;
      this.resumeAt = 0;
      this.lastCount = null;
      this.emit('resumed');
    }
    const rt = t - this.localStart;

    if (this.phase === 'countdown') {
      if (rt >= 0) {
        this.phase = 'racing';
        this.simT = 0;
        this.emit('go');
      } else {
        const c = Math.ceil(-rt / 1000);
        if (c !== this.lastCount) {
          this.lastCount = c;
          this.emit('count', c);
        }
      }
    }

    if (this.phase === 'racing') {
      let steps = 0;
      while (this.simT + FIXED_MS <= rt && steps < 60) {
        if (this.rainAt !== null) this._rain(this.simT + FIXED_MS);
        this._stepMe(this.simT + FIXED_MS);
        if (this.aiCount) {
          for (const e of this.entries.values()) if (e.ai) this._stepAI(e, this.simT + FIXED_MS);
          if (this.contact && this.session !== 'quali') this._contacts();
        }
        this.simT += FIXED_MS;
        steps++;
      }
      // The tab was asleep for a long time: skip ahead rather than fast-forwarding the car.
      if (rt - this.simT > 500) this.simT = rt;
    }

    for (const e of this.entries.values()) {
      if (e.isMe || e.ai) continue;
      if (e.lagBase !== null) {
        e.buf.sample(rt - e.lagBase - NET.INTERP_DELAY_MS, e.car);
        // Where the car is drawn, which is slightly behind the last position received.
        e.vHint = this.track.nearest(e.car.x, e.car.y, e.vHint ?? e.hint, e.vNear || (e.vNear = {})).idx;
        this._ride(e.car, e.vNear);
      }
      this._settleFinish(e, rt);
      if (!e.connected && !e.finished && !e.dnf && t - e.dcAt > RACE.DC_GRACE_MS) {
        e.dnf = true;
        this.emit('retired', e);
      }
    }
    if (this.phase === 'racing') this.recorder.record(Math.min(rt, this.simT), this.entries);

    if (this.room) {
      const racingNow = this.phase === 'racing' && !this.me.finished;
      const interval = racingNow ? 1000 / NET.SEND_HZ : NET.IDLE_SEND_MS;
      if (t - this.lastSend >= interval) {
        this.lastSend = t;
        this.room.send('s', encodeState(this.raceId, this.me.car, rt, this.me.finishTime));
      }
    }

    this._checkEnd(t, rt);
  }

  /** Changing conditions: the track gets wetter, and every car's grip and brakes with it. */
  _rain(simT) {
    const w = clamp((simT - this.rainAt) / RAIN.RAMP_MS, 0, 1);
    if (w === this.wetness) return;
    if (this.wetness === 0) this.emit('rain');
    this.wetness = w;
    const grip = 1 + (WET.GRIP - 1) * w;
    const brake = 1 + (WET.BRAKE - 1) * w;
    for (const e of this.entries.values()) {
      e.car.latK = (e.ai ? e.ai.dry.lat || 1 : 1) * grip;
      e.car.brakeK = brake;
      // A computer driver plans its corners for the wet once the track is more wet than dry.
      if (e.ai) e.ai.cfg = w >= 0.5 ? e.ai.wet : e.ai.dry;
    }
  }

  /** The conditions to show: the rain sky and spray once it has started raining. */
  get sky() {
    if (this.weather !== 'changing') return this.weather;
    return this.wetness > 0 ? 'rain' : 'day';
  }

  /** The conditions a lap was driven in, for the records: wet once the track is more wet than dry. */
  get lapWeather() {
    if (this.weather !== 'changing') return this.weather;
    return this.wetness >= 0.5 ? 'rain' : 'day';
  }

  _stepMe(simT) {
    const me = this.me;
    const car = me.car;
    let inp = this.input;
    if (me.finished) {
      // Chequered flag: the driver keeps the wheel, the car slows itself down.
      inp = { throttle: 0, brake: car.vf > 140 ? 0.5 : 0, steer: this.input.steer, handbrake: false, boost: false };
    }
    const auto = this._pitControl(me, simT, inp);
    if (auto) inp = auto;
    else if (!me.finished) inp = assistInput(car, this.track, inp, this.assist);
    let impact = 0;
    if (this.pit.phase === 'stopped') {
      // Standing in the pit box: the car does not move at all.
      car.vx = 0;
      car.vy = 0;
      car.throttle = 0;
      car.braking = false;
      car.skidding = false;
      car.derive();
    } else {
      impact = stepCar(car, inp, this.track, PHYS.FIXED_DT, this.sensitivity);
    }
    this._ride(car, car.near);
    // Cars pass through each other anywhere on the pit tarmac.
    const pitting = this.pit.phase !== 'none' || this.track.onPitLane(car.near, true);
    for (const e of this.entries.values()) {
      if (e.isMe || e.ai || e.dnf || e.lagBase === null) continue;
      // No contact in the pit lane, or between the bridge and the road under it.
      if (pitting || this.track.onPitLane(e.near, true) || Math.abs(car.z - e.car.z) > 20) continue;
      impact = Math.max(impact, resolveCarCar(car, e.car));
    }
    if (impact > 40) this.emit('impact', impact);

    const crossTime = me.tracker.update(car.near.s, simT);
    this._wear(me);
    if (crossTime !== null && !me.finished) {
      const n = me.tracker.crossings;
      // In hard mode the flag only counts once the pit stop has been made.
      if (n >= this.laps + 1 && (this.mode !== 'hard' || me.pits > 0)) {
        this._finish(me, crossTime);
      } else if (n > 1) {
        const times = me.tracker.crossTimes;
        this.emit('lap', { lap: n, lapTime: times[n - 1] - times[n - 2] });
      }
    }
  }

  /** One physics step for a computer driver: same controls, physics and pit rules as the player. */
  _stepAI(e, simT) {
    const car = e.car;
    const st = e.pit;
    // In qualifying the cars pass through each other, so a computer driver ignores the others.
    const field = this.contact && this.session !== 'quali' ? this._field || (this._field = [...this.entries.values()]) : null;
    let inp = aiInput(e, this.track, field, { mode: this.mode, laps: this.laps, dt: PHYS.FIXED_DT, ghosts: true });
    // After the flag it keeps steering round the track but slows right down.
    if (e.finished) inp = { throttle: car.vf < 110 ? 0.4 : 0, brake: car.vf > 150 ? 0.5 : 0, steer: inp.steer, handbrake: false, boost: false };
    const auto = this._pitControl(e, simT, inp, st);
    if (auto) inp = auto;
    if (st.phase === 'stopped') {
      car.vx = 0;
      car.vy = 0;
      car.throttle = 0;
      car.braking = false;
      car.skidding = false;
      car.derive();
    } else {
      stepCar(car, inp, this.track, PHYS.FIXED_DT, 1.6);
    }
    this._ride(car, car.near);
    if (e.finished) return;
    // Stuck (spun into a wall and cannot get going): put the car back on the road where it is.
    const ai = e.ai;
    ai.slowT = car.speed < 25 && st.phase === 'none' ? ai.slowT + PHYS.FIXED_DT : 0;
    if (ai.slowT > 2.5) {
      const q = this.track.pointAt(car.near.s, this._rp || (this._rp = {}));
      car.x = q.x;
      car.y = q.y;
      car.angle = Math.atan2(q.ty, q.tx);
      car.vx = 0;
      car.vy = 0;
      car.steer = 0;
      ai.slowT = 0;
      ai.off = 0;
      ai.resets = (ai.resets || 0) + 1;
      this.track.nearest(car.x, car.y, car.hint, car.near);
    }
    const crossTime = e.tracker.update(car.near.s, simT);
    this._wear(e);
    if (crossTime !== null && e.tracker.crossings >= this.laps + 1 && (this.mode !== 'hard' || e.pits > 0)) this._finish(e, crossTime);
  }

  /**
   * Car-to-car contact in a VS AI race, between every pair of cars still racing. Cars
   * that have taken the flag, and cars on the pit tarmac, are not touched.
   */
  _contacts() {
    const list = this._live || (this._live = []);
    list.length = 0;
    for (const e of this.entries.values()) {
      if (e.dnf || e.finished || (e.isMe ? this.pit : e.pit).phase !== 'none' || this.track.onPitLane(e.car.near, true)) continue;
      list.push(e);
    }
    let mine = 0;
    for (let i = 0; i < list.length; i++) {
      for (let k = i + 1; k < list.length; k++) {
        const a = list[i].car;
        const b = list[k].car;
        if (Math.abs(a.z - b.z) > 20) continue; // the bridge and the road under it
        const hit = resolvePair(a, b);
        if (!hit) continue;
        for (const e of [list[i], list[k]]) {
          this.track.nearest(e.car.x, e.car.y, e.car.hint, e.car.near);
          resolveBarrier(e.car, this.track); // a shove never puts a car through the wall
          e.car.derive();
          if (e.isMe) mine = Math.max(mine, hit);
        }
      }
    }
    if (mine > 40) this.emit('impact', mine);
  }

  /** Put the car on the road surface: height and nose-up angle on bridges. */
  _ride(car, near) {
    const sf = this.track.surfaceAt(near, this._sf || (this._sf = {}));
    car.z = sf.z;
    car.pitch = Math.atan(sf.slope * (Math.cos(car.angle) * near.tx + Math.sin(car.angle) * near.ty));
  }

  // --- tyres (extreme mode) -----------------------------------------------

  /** Laps completed on the current set of tyres. */
  tyreAge(e) {
    return Math.max(0, e.tracker.crossings - e.tyreFit);
  }

  /** Extreme mode: a set that has done its laps is worn out; the car loses more top speed with every further lap. */
  _wear(e) {
    const racing = !e.finished && e.tracker.crossings <= this.laps; // the flag ends it
    e.car.tyreK = this.mode === 'extreme' && racing ? tyreSpeed(this.tyreAge(e)) : 1;
  }

  /** My tyres in an extreme race: { lap, of, last, worn, speed (% of top speed left) }, or null in the other modes. */
  get tyres() {
    const me = this.me;
    if (this.mode !== 'extreme' || !me) return null;
    const age = this.tyreAge(me);
    // On the final lap of the race there is nothing left to save the tyres for.
    const last = age === EXTREME.TYRE_LAPS - 1 && me.tracker.crossings < this.laps;
    return { lap: age + 1, of: EXTREME.TYRE_LAPS, last, worn: me.car.tyreK < 1, speed: Math.round(me.car.tyreK * 100) };
  }

  // --- pit stops (hard and extreme mode) ----------------------------------

  /** True while I still owe the stop: one stop per race, on any lap before the finish. */
  get canPit() {
    const me = this.me;
    return this.mode === 'hard' && !!me && me.pits === 0 && !me.finished;
  }

  /** True from the final lap on while the stop is still owed: without it the finish does not count. */
  get mustPit() {
    return this.canPit && this.me.tracker.crossings >= this.laps;
  }

  /** The pit crew is done (the mini-game was completed): leave when the minimum time is up. */
  pitDone() {
    if (this.pit.phase === 'stopped') this.pit.release = true;
  }

  /**
   * The driver steers into and out of the pits. On the pit road the car only holds the
   * speed limit, and a car that still owes its stop is braked to a halt in the pit box.
   * Returns the controls to use, or null when nothing is changed.
   * Phases: none -> in (on the pit road, stop owed) -> stopped -> out (leaving) -> none.
   */
  _pitControl(me, simT, inp, st = this.pit) {
    const tr = this.track;
    const p = tr.pit;
    const extreme = this.mode === 'extreme';
    if ((this.mode !== 'hard' && !extreme) || !p) return null;
    const set = (phase) => {
      if (st.phase === phase) return;
      st.phase = phase;
      if (me.isMe) this.emit('pit', st);
    };
    if (me.finished) {
      set('none');
      return null;
    }
    const car = me.car;
    const HOLD = { throttle: 0, brake: 1, steer: 0, handbrake: false, boost: false };
    if (st.phase === 'stopped') {
      if (me.ai && simT - st.stopT >= me.ai.cfg.pitMs) st.release = true; // a computer driver's crew works at its own pace
      if (!(st.release && simT - st.stopT >= PIT.MIN_STOP_MS)) return HOLD;
      st.release = false;
      me.pits++;
      st.served = true;
      if (extreme) {
        // New tyres. The box is before the line, so their first lap starts at the next crossing.
        me.tyreFit = me.tracker.crossings + (tr.lineDs(car.near.s) < 0 ? 1 : 0);
        this._wear(me);
      }
      set('out');
    }
    if (!tr.onPitLane(car.near)) {
      st.served = false;
      set('none');
      return null;
    }
    const ds = tr.lineDs(car.near.s);
    const toBox = p.boxDs - ds;
    // Hard: one stop a race. Extreme: every visit to the pit road is a stop for new tyres.
    const owes = extreme ? !st.served : me.pits === 0;
    const stopping = owes && toBox > -PIT.OVERRUN;
    set(stopping ? 'in' : !owes ? 'out' : 'none');
    let cap = ds < p.fastDs ? PIT.SPEED : Infinity;
    if (stopping) {
      if (toBox <= 0.5) {
        // In the box: stand still once the car is slow enough, brake hard until then.
        if (car.speed > 30) return { ...HOLD, steer: inp.steer };
        st.stopT = simT;
        st.release = false;
        set('stopped');
        return HOLD;
      }
      cap = Math.min(cap, Math.max(14, Math.sqrt(2 * 300 * Math.max(0, toBox - 3))));
    }
    if (cap === Infinity) return null;
    const over = car.vf - cap;
    return {
      throttle: Math.min(inp.throttle || 0, clamp(-over / 40, 0, 1)),
      brake: Math.max(inp.brake || 0, over > 4 ? clamp(over / 25, 0, 1) : 0),
      steer: inp.steer || 0,
      handbrake: false,
      boost: false,
    };
  }

  // --- network ------------------------------------------------------------

  _onState(d, from) {
    if (!this.active || !Array.isArray(d) || d[0] !== this.raceId) return;
    const e = this.entries.get(from);
    if (!e || e.isMe || e.dnf) return; // not on the grid: cannot affect this race
    const snap = decodeState(d);
    if (!snap) return;
    const rt = this.raceTime();
    const last = e.buf.last;
    if (last && snap.t <= last.t) return; // duplicate or out of order

    // Each sender has its own idea of race time. Track the smallest lag we have seen
    // from them and play them back relative to that, so clock errors only shift them
    // in time instead of making them stutter.
    const lag = rt - snap.t;
    e.lagBase = e.lagBase === null ? lag : Math.min(lag, e.lagBase + 1);
    e.lastRecv = this.clock();

    let plausible = true;
    if (last) {
      const dt = Math.max((snap.t - last.t) / 1000, 0.05);
      const dist = Math.hypot(snap.x - last.x, snap.y - last.y);
      if (dist > PHYS.VTOP_BOOST * 1.3 * dt + 60) plausible = false;
    }
    const near = this.track.nearest(snap.x, snap.y, e.hint, e.near);
    e.hint = near.idx;
    if (near.dist > this.track.maxLimit + 40) plausible = false; // outside the barriers
    // A pit stop only counts if we watched the car stand still on the pit lane.
    if (plausible && last && this.mode === 'hard' && this.track.onPitLane(near) && Math.hypot(snap.x - last.x, snap.y - last.y) < 6) {
      e.pitMs += Math.min(snap.t - last.t, 600);
    }

    e.buf.push(snap);
    if (!plausible) {
      e.rejected++;
      e.tracker.resync(near.s, snap.t);
    } else {
      const crossTime = e.tracker.update(near.s, snap.t);
      const pitted = this.mode !== 'hard' || e.pitMs >= PIT.SEEN_STOP_MS;
      if (crossTime !== null && e.seenFinish === null && pitted && e.tracker.crossings >= this.laps + 1) {
        e.seenFinish = crossTime;
        e.seenAt = rt;
      }
    }
    if (snap.finish !== null && e.claim === null) e.claim = snap.finish;
  }

  /** Accept a remote finish once we have watched that car complete every lap. */
  _settleFinish(e, rt) {
    if (e.finished || e.dnf || e.seenFinish === null) return;
    if (e.claim === null && rt - e.seenAt < RACE.CLAIM_TOLERANCE_MS) return; // give the claim a moment to arrive
    let time = e.seenFinish;
    if (e.claim !== null && Math.abs(e.claim - e.seenFinish) <= RACE.CLAIM_TOLERANCE_MS) time = e.claim;
    time = Math.max(time, e.seenAt - RACE.MAX_CLAIM_LEAD_MS, this.minTime);
    this._finish(e, time);
  }

  _finish(e, time) {
    e.finished = true;
    e.finishTime = time;
    if (this.firstFinish === null || time < this.firstFinish) this.firstFinish = time;
    if (e.isMe) {
      this.lastSend = 0; // send the finish straight away
      this.emit('finish', { time, position: this.standings().findIndex((s) => s.id === e.id) + 1 });
    } else {
      this.emit('playerFinish', e);
    }
  }

  // --- leaving and coming back ---------------------------------------------

  /** Tell the room I am leaving this race on purpose: the others retire me at once. */
  sayBye() {
    if (this.room && this.active && this.me && !this.me.finished) this.room.send('bye', { r: this.raceId });
  }

  /**
   * Just joined a room: if a race of mine is running there, ask the host for it. Asked a
   * few times, since the host may not list me yet when the first request arrives.
   */
  askResume() {
    this._ask = { next: this.clock() + 700, left: 4 };
  }

  _askAgain() {
    const a = this._ask;
    if (!a || !this.room || this.clock() < a.next) return;
    this.room.send('wantResume', {});
    a.left--;
    a.next = this.clock() + 1500;
    if (a.left <= 0) this._ask = null;
  }

  _onBye(d, from) {
    const e = this.entries.get(from);
    if (!this.active || !d || d.r !== this.raceId || !e || e.isMe || e.finished || e.dnf) return;
    e.dnf = true;
    this.emit('retired', e);
  }

  /**
   * Host only: a driver of this race came back into the room (a reload, a closed tab, a
   * phone that dropped the page). Send them the race and where they were, so they can
   * carry on: the car stands where it was last seen, with the laps it had done.
   */
  _offerResume(id) {
    if (!this.room || !this.room.isHost || !this.active || !this.startMsg) return;
    const e = this.entries.get(id);
    if (!e || e.isMe || e.dnf || e.finished || e.seenFinish !== null) return;
    const last = e.buf?.last;
    const tr = e.tracker;
    this.room.send('resume', {
      to: id,
      start: this.startMsg,
      now: Math.round(this.clock()), // my clock, to place the start on theirs
      car: last ? { x: last.x, y: last.y, angle: last.angle } : null,
      lap: { startSector: tr.startSector, expected: tr.expected, current: tr.current, sectorsDone: tr.sectorsDone, crossings: tr.crossings, crossTimes: tr.crossTimes.slice(-60), lastS: tr.lastS, lastT: tr.lastT, progress: tr.progress, base: tr._base },
      pitted: this.mode === 'hard' && e.pitMs >= PIT.SEEN_STOP_MS,
    });
  }

  _onResume(d, from) {
    if (!this.room || from !== this.room.hostId || this.active) return;
    if (!d || d.to !== this.room.id || !d.start || typeof d.start.r !== 'string' || !Array.isArray(d.start.grid) || typeof d.start.at !== 'number' || typeof d.now !== 'number') return;
    const myId = this.room.id;
    if (!d.start.grid.some((g) => g && g.id === myId)) return;
    // The start on my clock: from the measured offset if there is one, otherwise from the
    // host's clock at the moment it sent this.
    const localStart = this.room.rtt !== null ? d.start.at - this.room.offset : this.clock() - (d.now - d.start.at);
    this._begin(d.start, localStart, myId);
    const me = this.me;
    const car = me.car;
    const c = d.car;
    if (c && [c.x, c.y, c.angle].every(Number.isFinite)) {
      const near = this.track.nearest(c.x, c.y, -1, {});
      if (near.dist <= this.track.maxLimit) {
        car.x = c.x;
        car.y = c.y;
        car.angle = c.angle;
        car.vx = 0;
        car.vy = 0;
        car.hint = -1;
        this.track.nearest(car.x, car.y, -1, car.near);
        car.hint = car.near.idx;
      }
    }
    const l = d.lap;
    const K = this.track.sectors;
    if (l && Number.isInteger(l.crossings) && l.crossings >= 0 && l.crossings <= this.laps + 1 && Array.isArray(l.crossTimes) && [l.expected, l.current, l.startSector].every((v) => Number.isInteger(v) && v >= 0 && v < K)) {
      const tr = me.tracker;
      tr.startSector = l.startSector;
      tr.expected = l.expected;
      tr.current = l.current;
      tr.sectorsDone = Number(l.sectorsDone) || 0;
      tr.crossings = l.crossings;
      tr.crossTimes = l.crossTimes.filter(Number.isFinite);
      tr.progress = Number(l.progress) || tr.progress;
      tr._base = Number(l.base) || tr._base;
      // Carry on from where the car stands now, not where it was last timed.
      tr.resync(car.near.s, Math.max(0, this.raceTime()));
    }
    if (d.pitted) me.pits = 1;
    if (this.mode === 'extreme') me.tyreFit = Math.max(1, me.tracker.crossings);
    const rt = this.raceTime();
    if (rt >= 0) {
      this.phase = 'racing';
      this.simT = rt;
      this.recorder.reset([...this.entries.values()]);
      this.emit('go');
    }
    this._ask = null;
    this.emit('rejoined');
  }

  _setConnected(id, connected) {
    const e = this.entries.get(id);
    if (!e || e.isMe) return;
    e.connected = connected;
    if (!connected) e.dcAt = this.clock();
  }

  // --- ending -------------------------------------------------------------

  _checkEnd(t, rt) {
    if (this.phase !== 'racing') return;
    if (!this.endPending) {
      let all = true;
      for (const e of this.entries.values()) if (!e.finished && !e.dnf) all = false;
      // Qualifying runs until I have done my laps (the others get the usual time after that).
      const ref = this.session === 'quali' ? (this.me.finished ? this.me.finishTime : null) : this.firstFinish;
      const graceOver = ref !== null && rt > ref + RACE.FINISH_GRACE_MS;
      if (!all && !graceOver) return;
      this.endPending = t;
      if (!this.room || this.room.isHost) {
        this._end();
        return;
      }
    }
    // Non-hosts wait briefly for the host's announcement so everyone shows the same order.
    if (t - this.endPending >= RACE.END_WAIT_MS) this._end();
  }

  _onEnd(d, from) {
    if (this.phase !== 'racing' || !this.room || from !== this.room.hostId) return;
    if (!d || d.r !== this.raceId || !Array.isArray(d.order)) return;
    // A host cannot cut a race short: only honour this once the race is over by our own rules.
    const rt = this.raceTime();
    let all = true;
    for (const e of this.entries.values()) if (!e.finished && !e.dnf && e.seenFinish === null) all = false;
    const nearEnd = this.firstFinish !== null && rt > this.firstFinish + RACE.FINISH_GRACE_MS - 3000;
    if (!all && !nearEnd) return;
    this.hostOrder = d.order.filter((id) => typeof id === 'string');
    if (!this.endPending) this.endPending = this.clock();
    // Leave a short moment for finishes still being confirmed.
    this.endPending = Math.min(this.endPending, this.clock() - RACE.END_WAIT_MS + 400);
  }

  _end() {
    if (this.phase !== 'racing') return;
    const table = this.standings();
    if (this.session === 'quali') {
      const pole = table[0]?.quali ?? null;
      this.results = table.map((s, i) => ({
        id: s.id,
        name: s.name,
        color: s.color,
        design: s.design,
        pos: i + 1,
        finished: s.quali !== null,
        dnf: false,
        time: s.quali !== null ? Math.round(s.quali) : null,
        gap: s.quali !== null && pole !== null && i > 0 ? Math.round(s.quali - pole) : null,
        laps: Math.min(this.laps, s.lapsCompleted),
        bestLap: s.bestLap,
        isMe: s.isMe,
      }));
      this.phase = 'ended';
      this.emit('end', this.results);
      return;
    }
    const winner = table.find((s) => s.finished);
    this.results = table.map((s, i) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      design: s.design,
      pos: i + 1,
      finished: s.finished,
      dnf: s.dnf,
      time: s.finished ? Math.round(s.time) : null,
      gap: s.finished && winner && i > 0 ? Math.round(s.time - winner.time) : null,
      laps: s.finished ? this.laps : Math.min(this.laps, s.lapsCompleted),
      bestLap: s.bestLap,
      isMe: s.isMe,
    }));
    this.phase = 'ended';
    if (this.room && this.room.isHost) {
      this.room.send('end', { r: this.raceId, order: this.results.map((r) => r.id) });
    }
    this.emit('end', this.results);
  }

  /** Current running order: finishers by time, then by distance raced, retirements last. */
  standings() {
    const rows = [];
    for (const e of this.entries.values()) {
      rows.push({
        id: e.id,
        name: e.car.name,
        color: e.car.color,
        design: e.car.design,
        isMe: e.isMe,
        finished: e.finished,
        time: e.finishTime,
        dnf: e.dnf,
        connected: e.connected,
        progress: e.tracker.progress,
        crossings: e.tracker.crossings,
        lapsCompleted: e.tracker.lapsCompleted,
        lap: clamp(e.tracker.crossings, 1, this.laps),
        lapFraction: clamp((e.tracker.progress - e.tracker.lapsCompleted * this.track.length) / this.track.length, 0, 1),
        bestLap: e.tracker.bestLap(),
        quali: this.session === 'quali' ? qualiLap(e.tracker) : null,
        slot: e.slot,
      });
    }
    if (this.session === 'quali') {
      // Qualifying order: the best timed lap; drivers without one yet by distance.
      rows.sort((a, b) => (a.quali === null) - (b.quali === null) || (a.quali ?? 0) - (b.quali ?? 0) || b.progress - a.progress || a.slot - b.slot);
      return rows;
    }
    const hostRank = (id) => {
      const i = this.hostOrder ? this.hostOrder.indexOf(id) : -1;
      return i < 0 ? 99 : i;
    };
    const group = (r) => (r.finished ? 0 : r.dnf ? 2 : 1);
    rows.sort((a, b) => {
      const g = group(a) - group(b);
      if (g) return g;
      // Whole milliseconds, as sent over the network, so a dead heat is broken the same way (grid order) on every client.
      if (a.finished) return Math.round(a.time) - Math.round(b.time) || a.slot - b.slot;
      if (this.hostOrder && hostRank(a.id) !== hostRank(b.id)) return hostRank(a.id) - hostRank(b.id);
      return b.progress - a.progress || a.slot - b.slot;
    });
    return rows;
  }
}
