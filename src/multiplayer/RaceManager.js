import { LAP_OPTIONS, MAX_PLAYERS, MODE_IDS, NET, PHYS, PIT, RACE } from '../utils/Constants.js';
import { Emitter, clamp, now, randomId, sanitizeName, shuffle, wrapAngle } from '../utils/Helpers.js';
import { Car } from '../game/Car.js';
import { stepCar } from '../game/Physics.js';
import { resolveCarCar } from '../game/Collision.js';
import { LapTracker } from '../game/LapManager.js';
import { TRACK_IDS } from '../game/Tracks.js';
import { SnapshotBuffer, decodeState, encodeState } from './NetworkSync.js';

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
    this.results = null;
    this.raceId = null;
    this.laps = 0;
    this.mode = 'normal';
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
      room.on('left', (p) => this._setConnected(p.id, false)),
      room.on('joined', (p) => this._setConnected(p.id, true)),
    ];
  }

  detachRoom() {
    for (const off of this._offs) off();
    this._offs = [];
    this.room = null;
  }

  /** Stop without results (leaving the room, quitting practice). */
  abort() {
    this.phase = 'idle';
    this.entries.clear();
    this.me = null;
  }

  // --- starting -----------------------------------------------------------

  /** Host only: announce a race for these players. */
  hostStart(players, laps, map = this.track.id, mode = 'normal') {
    if (!this.room || !this.room.isHost || this.active) return false;
    const grid = shuffle(players.slice(0, MAX_PLAYERS)).map((p) => ({ id: p.id, name: p.name, color: p.color, design: p.design }));
    const msg = { r: randomId(5), laps, map, mode, at: Math.round(this.clock() + RACE.COUNTDOWN_MS), grid };
    this.room.send('start', msg);
    this._begin(msg, msg.at, this.room.id);
    return true;
  }

  /** Practice: one car, no network. */
  startSolo(profile, laps, map = this.track.id, mode = 'normal') {
    const id = 'solo';
    const msg = { r: randomId(5), laps, map, mode, grid: [{ id, name: profile.name, color: profile.color, design: profile.design }] };
    this._begin(msg, this.clock() + 4200, id);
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
    this.laps = LAP_OPTIONS.includes(msg.laps) ? msg.laps : 3;
    // Everyone races on the circuit the host announced.
    if (TRACK_IDS.includes(msg.map) && msg.map !== this.track.id) this.track.load(msg.map);
    this.mode = MODE_IDS.includes(msg.mode) && this.track.pit ? msg.mode : 'normal';
    // The stop has to be made before the final lap, so a hard race needs at least two laps.
    if (this.mode === 'hard' && this.laps < 2) this.laps = 2;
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
      const isMe = g.id === myId;
      const e = {
        id: g.id,
        car,
        isMe,
        slot: slotIndex,
        tracker: new LapTracker(this.track, isMe ? 1 : 2),
        buf: isMe ? null : new SnapshotBuffer(),
        connected: true,
        dcAt: 0,
        lastRecv: 0,
        lagBase: null,
        hint: -1,
        near: {},
        finished: false,
        finishTime: null,
        claim: null,
        seenFinish: null, // finish time measured from the positions we received
        seenAt: 0,
        dnf: false,
        rejected: 0,
        pits: 0, // my own completed stops
        pitMs: 0, // how long we have watched this car stand in the pits
      };
      e.tracker.reset(slot.s);
      this.entries.set(g.id, e);
      slotIndex++;
    }
    this.me = this.entries.get(myId);
    this.firstFinish = null;
    this.simT = 0;
    this.lastSend = 0;
    this.lastCount = null;
    this.endPending = 0;
    this.hostOrder = null;
    this.minTime = ((this.laps * this.track.length) / PHYS.VTOP_BOOST) * 1000;
    this.emit('start', { laps: this.laps, raceId: this.raceId, mode: this.mode });
  }

  // --- per-frame ----------------------------------------------------------

  raceTime() {
    return this.clock() - this.localStart;
  }

  update() {
    if (!this.active) return;
    const t = this.clock();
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
        this._stepMe(this.simT + FIXED_MS);
        this.simT += FIXED_MS;
        steps++;
      }
      // The tab was asleep for a long time: skip ahead rather than fast-forwarding the car.
      if (rt - this.simT > 500) this.simT = rt;
    }

    for (const e of this.entries.values()) {
      if (e.isMe) continue;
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

  _stepMe(simT) {
    const me = this.me;
    const car = me.car;
    let inp = this.input;
    if (me.finished) {
      // Chequered flag: the driver keeps the wheel, the car slows itself down.
      inp = { throttle: 0, brake: car.vf > 140 ? 0.5 : 0, steer: this.input.steer, handbrake: false, boost: false };
    }
    const auto = this._pitControl(me, simT);
    if (auto) inp = auto;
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
      impact = stepCar(car, inp, this.track, PHYS.FIXED_DT, auto ? 1.6 : this.sensitivity);
    }
    this._ride(car, car.near);
    const pitting = this.pit.phase !== 'none' || this.track.onPitLane(car.near);
    for (const e of this.entries.values()) {
      if (e.isMe || e.dnf || e.lagBase === null) continue;
      // No contact in the pit lane, or between the bridge and the road under it.
      if (pitting || this.track.onPitLane(e.near) || Math.abs(car.z - e.car.z) > 20) continue;
      impact = Math.max(impact, resolveCarCar(car, e.car));
    }
    if (impact > 40) this.emit('impact', impact);

    const crossTime = me.tracker.update(car.near.s, simT);
    if (crossTime !== null && !me.finished) {
      const n = me.tracker.crossings;
      if (n >= this.laps + 1) {
        this._finish(me, crossTime);
      } else if (n > 1) {
        const times = me.tracker.crossTimes;
        this.emit('lap', { lap: n, lapTime: times[n - 1] - times[n - 2] });
      }
    }
  }

  /** Put the car on the road surface: height and nose-up angle on bridges. */
  _ride(car, near) {
    const sf = this.track.surfaceAt(near, this._sf || (this._sf = {}));
    car.z = sf.z;
    car.pitch = Math.atan(sf.slope * (Math.cos(car.angle) * near.tx + Math.sin(car.angle) * near.ty));
  }

  // --- pit stops (hard mode) ----------------------------------------------

  /** True while I may still stop: one stop per race, and never on the final lap. */
  get canPit() {
    const me = this.me;
    return this.mode === 'hard' && !!me && me.pits === 0 && !me.finished && me.tracker.crossings < this.laps + (this.pit.owed ? 1 : 0);
  }

  /** True on the lap before the last when I still owe the stop: the car will pit by itself. */
  get mustPit() {
    return this.canPit && this.me.tracker.crossings >= this.laps - 1;
  }

  /** Ask for (or cancel) a stop at the end of this lap. */
  requestPit(on = !this.pit.request) {
    if (!this.canPit || this.pit.phase !== 'none') return;
    this.pit.request = !!on;
    this.emit('pit', this.pit);
  }

  /** The pit crew is done (the mini-game was completed): leave when the minimum time is up. */
  pitDone() {
    if (this.pit.phase === 'stopped') this.pit.release = true;
  }

  /**
   * While pitting the car drives itself: along the pit lane at the speed limit, to a
   * stop in the box, and out again. Returns the controls to use, or null when the
   * driver has the car.
   */
  _pitControl(me, simT) {
    const tr = this.track;
    const p = tr.pit;
    const st = this.pit;
    if (this.mode !== 'hard' || !p) return null;
    if (me.finished) {
      // Crossed the finish line in the pit lane: the stop is over.
      if (st.phase !== 'none') {
        st.phase = 'none';
        this.emit('pit', st);
      }
      return null;
    }
    const car = me.car;
    const ds = tr.lineDs(car.near.s);

    if (st.phase === 'none') {
      if (!this.canPit) return null; // already stopped, or on the final lap: the pit lane is closed to me
      // Only take over while there is still room to slow down for the entry road; a later request waits a lap.
      const room = 30 + Math.max(0, car.speed * car.speed - PIT.ENTRY_SPEED * PIT.ENTRY_SPEED) / (2 * PIT.ENTRY_BRAKE);
      const approaching = ds >= -p.before - PIT.APPROACH && ds < -p.before - room && me.tracker.crossings >= 1;
      const droveIn = tr.onPitLane(car.near) && ds < p.boxDs - 30;
      if (!droveIn && !((st.request || this.mustPit) && approaching)) return null;
      st.phase = 'in';
      st.request = false;
      this.emit('pit', st);
    }
    if (st.phase === 'stopped') {
      if (st.release && simT - st.stopT >= PIT.MIN_STOP_MS) {
        st.phase = 'out';
        st.release = false;
        me.pits++;
        this.emit('pit', st);
      } else {
        return { throttle: 0, brake: 1, steer: 0, handbrake: false, boost: false };
      }
    }

    // Aim at a point further down the pit lane line.
    const look = 50 + car.speed * 0.22;
    const q = tr.pointAt(car.near.s + look, this._pitPoint || (this._pitPoint = {}));
    const off = tr.pitOffset(ds + look);
    const da = wrapAngle(Math.atan2(q.y + q.tx * off - car.y, q.x - q.ty * off - car.x) - car.angle);
    let target = PIT.SPEED;
    if (st.phase === 'in') {
      if (ds < p.after && tr.pitAt(ds, this._pitQ || (this._pitQ = {})).split && !tr.onPitLane(car.near)) {
        // Missed the entry and ended up on the track side of the pit wall: give the car
        // back and try again next lap. A forced stop that was missed is still owed.
        if (this.mustPit) st.owed = true;
        st.phase = 'none';
        st.request = true;
        this.emit('pit', st);
        return null;
      }
      const toBox = p.boxDs - ds;
      if (toBox <= 0.5 || ds > 0) {
        st.phase = 'stopped';
        st.stopT = simT;
        st.release = false;
        this.emit('pit', st);
        return { throttle: 0, brake: 1, steer: 0, handbrake: false, boost: false };
      }
      if (ds < p.slowDs) target = Math.sqrt(PIT.SPEED * PIT.SPEED + 2 * 600 * (p.slowDs - ds)); // slow down for the speed limit line
      // Slow enough at the start of the entry road to turn in from anywhere on the track.
      target = Math.min(target, Math.sqrt(PIT.ENTRY_SPEED * PIT.ENTRY_SPEED + 2 * PIT.ENTRY_BRAKE * Math.max(0, -p.before - ds)));
      target = Math.min(target, Math.max(14, Math.sqrt(2 * 300 * Math.max(0, toBox - 3))));
    } else if (ds > p.after - 10 && ds < p.after + 400) {
      st.phase = 'none';
      this.emit('pit', st);
      return null;
    } else if (ds > p.fastDs) {
      target = PHYS.VTOP; // past the end of the speed limit: accelerate down the exit road
    }
    const err = target - car.vf;
    return { throttle: err > 0 ? clamp(err / 40, 0, 1) : 0, brake: err < -4 ? clamp(-err / 25, 0, 1) : 0, steer: clamp(da * 3, -1, 1), handbrake: false, boost: false };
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
      const graceOver = this.firstFinish !== null && rt > this.firstFinish + RACE.FINISH_GRACE_MS;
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
        slot: e.slot,
      });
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
