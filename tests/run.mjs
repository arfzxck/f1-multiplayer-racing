// Automated tests. Run with: npm test
// Everything runs on a virtual clock, so a full multiplayer race takes a second or two.
import assert from 'node:assert/strict';
import { setClock, wrapAngle } from '../src/utils/Helpers.js';
import { PHYS, RACE, MAX_PLAYERS, COLOR_IDS } from '../src/utils/Constants.js';
import { Track } from '../src/game/Track.js';
import { TRACKS, rectPoint, inRect } from '../src/game/Tracks.js';
import { Car } from '../src/game/Car.js';
import { stepCar } from '../src/game/Physics.js';
import { LapTracker } from '../src/game/LapManager.js';
import { PIT, EXTREME, fixLaps, tyreSpeed } from '../src/utils/Constants.js';
import { RoomManager } from '../src/multiplayer/RoomManager.js';
import { RaceManager } from '../src/multiplayer/RaceManager.js';
import { gridCandidates, notReady, raceInProgress, isValidCode } from '../src/multiplayer/PlayerManager.js';
import { encodeState, decodeState } from '../src/multiplayer/NetworkSync.js';
import { Hub } from './MemoryTransport.mjs';
import { botInput, makePitBot } from './bot.mjs';

let T = 1_700_000_000_000;
setClock(() => T);
const track = new Track();
const TICK = 1000 / 60;
let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    console.log(`  FAIL ${name}\n       ${err.stack.split('\n').slice(0, 14).join('\n       ')}`);
    process.exitCode = 1;
  }
};

// ---------------------------------------------------------------------------
console.log('Track');
await test('is a closed loop with sane geometry', () => {
  assert.ok(track.length > 12000 && track.length < 22000, `length ${track.length}`);
  const gap = Math.hypot(track.px[0] - track.px[track.n - 1], track.py[0] - track.py[track.n - 1]);
  assert.ok(gap < 15, 'last sample joins the first');
  for (const c of track.cornerGeometry) assert.ok(c.t <= c.l1 + 0.5 && c.t <= c.l2 + 0.5, 'corner fits its edges');
});
await test('six grid slots are distinct, on the asphalt, behind the line', () => {
  const slots = [0, 1, 2, 3, 4, 5].map((i) => track.gridSlot(i));
  for (const [i, s] of slots.entries()) {
    assert.ok(track.nearest(s.x, s.y).dist < track.half - 15, 'on asphalt');
    assert.equal(track.sectorOf(s.s), track.sectors - 1);
    for (const o of slots.slice(i + 1)) assert.ok(Math.hypot(s.x - o.x, s.y - o.y) > 50, 'slots do not overlap');
  }
});

// ---------------------------------------------------------------------------
console.log('Physics');
const drive = (car, seconds, inputFn) => {
  let maxImpact = 0;
  for (let i = 0; i < seconds * 120; i++) maxImpact = Math.max(maxImpact, stepCar(car, inputFn(car), track, PHYS.FIXED_DT));
  return maxImpact;
};
const fresh = () => {
  const car = new Car('t', 'T', 'ferrari', 'arrow');
  car.place(track.gridSlot(0));
  return car;
};
await test('accelerates to top speed and brakes to a stop', () => {
  const car = fresh();
  drive(car, 2.2, () => ({ throttle: 1 }));
  assert.ok(car.speed > 400 && car.speed <= PHYS.VTOP, `speed after 2.2s: ${car.speed.toFixed(0)}`);
  drive(car, 1.5, () => ({ brake: 1 }));
  assert.ok(car.vf < 30, `should be nearly stopped, vf=${car.vf.toFixed(0)}`);
});
await test('reverses, but slowly', () => {
  const car = fresh();
  drive(car, 3, () => ({ brake: 1 }));
  assert.ok(car.vf < -60 && car.vf >= -PHYS.REVERSE_VMAX - 1, `vf=${car.vf.toFixed(0)}`);
});
await test('boost raises top speed, drains, and recharges after a cooldown', () => {
  const car = fresh();
  drive(car, 2.5, () => ({ throttle: 1, boost: true }));
  assert.ok(car.boosting && car.speed > PHYS.VTOP * 0.9, `boost speed ${car.speed.toFixed(0)}`);
  drive(car, 1, () => ({ throttle: 1, boost: true, steer: 0 }));
  assert.equal(car.boostEnergy, 0);
  assert.equal(car.boosting, false);
  const car2 = fresh();
  drive(car2, 1, () => ({ throttle: 1, boost: true }));
  const e = car2.boostEnergy;
  drive(car2, 1, () => ({ brake: 1 }));
  assert.equal(car2.boostEnergy, e, 'no recharge during cooldown');
  drive(car2, 4, () => ({}));
  assert.ok(car2.boostEnergy > e, 'recharges afterwards');
});
await test('hard cornering at speed makes the car slide', () => {
  const car = fresh();
  drive(car, 2, () => ({ throttle: 1 }));
  let maxSlip = 0;
  for (let i = 0; i < 60; i++) {
    stepCar(car, { throttle: 1, steer: 1 }, track, PHYS.FIXED_DT);
    maxSlip = Math.max(maxSlip, Math.abs(car.vl));
  }
  assert.ok(maxSlip > 55, `lateral slip ${maxSlip.toFixed(0)}`);
  assert.ok(car.skidding);
});
await test('barriers stop the car and grass slows it', () => {
  const car = fresh();
  car.angle = -Math.PI / 2; // straight at the wall
  const impact = drive(car, 3, () => ({ throttle: 1 }));
  assert.ok(impact > 100, 'hit registered');
  assert.ok(track.nearest(car.x, car.y).dist <= track.limit - PHYS.CAR_RADIUS + 0.5, 'still inside the barrier');
  const g = fresh();
  g.y -= track.half + 30;
  g.near.dist = 999;
  g.offTrack = true;
  drive(g, 4, () => ({ throttle: 1 }));
  assert.ok(g.speed < PHYS.VTOP * 0.45, `grass speed ${g.speed.toFixed(0)}`);
});

// ---------------------------------------------------------------------------
console.log('Laps');
let botLapMs = 0;
await test('a clean lap is counted and timed', () => {
  const car = fresh();
  const lt = new LapTracker(track, 1);
  lt.reset(car.near.s);
  let t = 0;
  while (lt.crossings < 3 && t < 200000) {
    stepCar(car, botInput(car, track), track, PHYS.FIXED_DT);
    t += PHYS.FIXED_DT * 1000;
    lt.update(car.near.s, t);
  }
  assert.equal(lt.crossings, 3, 'two full laps completed');
  botLapMs = lt.bestLap();
  assert.ok(botLapMs > 20000 && botLapMs < 60000, `lap time ${botLapMs}`);
  assert.ok(Math.abs(lt.progress - (2 * track.length + car.near.s)) < 5, 'progress matches distance');
  console.log(`       (test driver lap: ${(botLapMs / 1000).toFixed(2)}s, lap length ${track.length.toFixed(0)})`);
});
await test('reversing back over the line and crossing again earns nothing', () => {
  const lt = new LapTracker(track, 1);
  const L = track.length;
  lt.reset(L - 150);
  let t = 0;
  const go = (s) => lt.update(((s % L) + L) % L, (t += 100));
  for (let s = L - 150; s <= L + 60; s += 15) go(s);
  assert.equal(lt.crossings, 1, 'first crossing starts lap 1');
  for (let k = 0; k < 5; k++) {
    for (let s = L + 60; s >= L - 100; s -= 15) go(s);
    for (let s = L - 100; s <= L + 60; s += 15) go(s);
  }
  assert.equal(lt.crossings, 1, 'still on lap 1');
  assert.ok(lt.progress < track.sectorLength, 'no progress gained');
});
await test('driving the lap backwards earns nothing', () => {
  const lt = new LapTracker(track, 1);
  const L = track.length;
  lt.reset(L - 150);
  let t = 0;
  for (let s = L - 150; s > -2 * L; s -= 20) lt.update(((s % L) + L) % L, (t += 50));
  assert.equal(lt.crossings, 0);
});
await test('a shortcut that skips sectors earns nothing', () => {
  const lt = new LapTracker(track, 2);
  const L = track.length;
  lt.reset(L - 150);
  let t = 0;
  for (let s = L - 150; s <= L + 400; s += 20) lt.update(s % L, (t += 50));
  for (let lap = 0; lap < 4; lap++) {
    lt.update(L * 0.5, (t += 50)); // teleport half a lap ahead
    for (let s = L * 0.5; s <= L + 400; s += 20) lt.update(s % L, (t += 50));
  }
  assert.equal(lt.crossings, 1);
});

// ---------------------------------------------------------------------------
console.log('Network encoding');
await test('state round-trips and rejects malformed input', () => {
  const car = fresh();
  car.vx = 321.4;
  car.boosting = true;
  car.throttle = 1;
  const d = decodeState(encodeState('abcde', car, 1234.6, null));
  assert.equal(d.t, 1235);
  assert.ok(Math.abs(d.x - car.x) < 0.06 && d.vx === 321 && d.finish === null);
  assert.equal(decodeState(['abcde', 1, 2, 'x', 0, 0, 0, 0, 0]), null);
  assert.equal(decodeState(['abcde', 1, NaN, 3, 0, 0, 0, 0, 0]), null);
  assert.equal(decodeState({}), null);
  assert.equal(decodeState(['abcde', 1, 1e9, 3, 0, 0, 0, 0, 0]), null);
});

// ---------------------------------------------------------------------------
console.log('Circuits');
for (const def of TRACKS) {
  await test(`${def.name}: closed, corners fit, never runs into itself, scenery clear of the road`, () => {
    const t = new Track(def.id);
    assert.equal(t.id, def.id);
    assert.ok(t.length > 12000 && t.length < 22000, `length ${t.length}`);
    // Two corners share the edge between them: together their curves must fit on it, or the
    // road doubles back on itself there.
    const cg = t.cornerGeometry;
    for (let i = 0; i < cg.length; i++) {
      const nx = cg[(i + 1) % cg.length];
      assert.ok(cg[i].t + nx.t <= cg[i].l2 + 0.5, `corners ${i} and ${(i + 1) % cg.length} overlap`);
    }
    // And the centreline never turns back on itself between two samples.
    for (let i = 0; i < t.n; i++) {
      const j = (i + 1) % t.n;
      assert.ok(t.tx[i] * t.tx[j] + t.ty[i] * t.ty[j] > 0.5, `the road doubles back at sample ${i}`);
    }
    for (let i = 0; i < t.n; i += 2) {
      for (let j = i + 2; j < t.n; j += 2) {
        let ds = Math.abs(t.cum[j] - t.cum[i]);
        ds = Math.min(ds, t.length - ds);
        if (ds < Math.PI * t.limit + 60) continue;
        // The one place a lap may cross itself is under its bridge.
        const X = t.bridge?.cross;
        const R = 2 * t.limit + 60;
        if (X && Math.hypot(t.px[i] - X.x, t.py[i] - X.y) < R && Math.hypot(t.px[j] - X.x, t.py[j] - X.y) < R) continue;
        assert.ok(Math.hypot(t.px[i] - t.px[j], t.py[i] - t.py[j]) >= 2 * t.limit, 'two parts of the lap share a barrier');
      }
    }
    const tmp = {};
    const rects = [...t.grandstands, ...t.buildings, ...t.water];
    for (const r of rects) {
      for (let u = 0; u <= 16; u++) {
        for (let v = 0; v <= 16; v++) {
          const q = rectPoint(r, u / 16, v / 16);
          assert.ok(inRect(q.x, q.y, r, 1), 'rectangle helpers agree');
          const d = t.nearest(q.x, q.y, -1, tmp).dist;
          assert.ok(d > t.limit + 10, `${r.label || 'scenery'} is on the road`);
          // Nothing stands on the pit road either.
          assert.ok(d > t.limitIdx(tmp.idx, tmp.lat >= 0 ? 1 : -1) + 8, `${r.label || 'scenery'} is on the pit road`);
        }
      }
    }
    assert.equal(t.grandstands.length, 6, 'six name banners');
    for (let i = 0; i < 6; i++) assert.ok(t.nearest(t.gridSlot(i).x, t.gridSlot(i).y).dist < t.half - 15, 'grid slot on asphalt');
  });
  await test(`${def.name}: the barriers never stand on the road, also on the inside of tight corners`, () => {
    const t = new Track(def.id);
    const tmp = {};
    let folds = 0;
    for (const side of [-1, 1]) {
      const w = t.wallLine(side);
      for (let i = 0; i < t.n; i++) {
        if (w.gap[i]) {
          folds++;
          continue;
        }
        // Measured against the nearby stretch of the lap only (the bridge crosses over another road).
        let best = Infinity;
        for (let d = -80; d <= 80; d++) {
          const j = (i + d + t.n) % t.n;
          best = Math.min(best, Math.hypot(w.x[i] - t.px[j], w.y[i] - t.py[j]));
        }
        assert.ok(best > t.limitIdx(i, side) - 6, `barrier ${best.toFixed(0)} from the centreline at sample ${i}`);
        if (w.x[i] === w.x[(i + 1) % t.n] && w.y[i] === w.y[(i + 1) % t.n]) folds++;
        t.nearest(w.x[i], w.y[i], i, tmp);
      }
    }
    // Tight, and turning far enough (over ~60 degrees) for its inside barrier to fold over.
    const tight = t.cornerRanges.filter((r) => r.r < t.limit - 5 && ((r.end - r.start) * 10) / r.r > 1).length;
    if (tight) assert.ok(folds > 0, 'the folds of the tight corners were cut out');
  });
  await test(`${def.name}: the test driver completes a clean lap`, () => {
    const t = new Track(def.id);
    const car = new Car('bot');
    car.place(t.gridSlot(0));
    const lt = new LapTracker(t, 1);
    lt.reset(t.gridSlot(0).s);
    let laps = 0;
    let ms = 0;
    for (let i = 0; i < 150 * 120 && laps < 2; i++) {
      stepCar(car, botInput(car, t), t, PHYS.FIXED_DT);
      ms = (i * 1000) / 120;
      if (lt.update(car.near.s, ms) !== null) laps = lt.crossings;
    }
    assert.equal(laps, 2, 'crossed the line after a full lap');
    console.log(`       (${def.name}: lap ${(lt.bestLap() / 1000).toFixed(2)}s, length ${t.length.toFixed(0)})`);
  });
}
await test('loading another circuit changes the same track object in place', () => {
  const t = new Track('suzuka');
  const v = t.version;
  t.load('monaco');
  assert.equal(t.id, 'monaco');
  assert.equal(t.half, 60);
  assert.ok(t.version > v && t.tunnel);
  t.load('nonsense');
  assert.equal(t.id, 'suzuka', 'unknown ids fall back to the default circuit');
});

// ---------------------------------------------------------------------------
console.log('Multiplayer (simulated clients, virtual clock, 40-100 ms latency)');
const NAMES = ['Arif', 'Amir', 'Danish', 'Haziq', 'Farid', 'Iman', 'Zul'];

function makeClient(hub, i, skewMs = 0) {
  const room = new RoomManager(() => hub.transport());
  const race = new RaceManager(track);
  room.clock = () => T + skewMs;
  race.clock = () => T + skewMs;
  race.attachRoom(room);
  const c = { i, room, race, name: NAMES[i], skill: 1 - i * 0.045, events: [], results: null, goAt: null, cheat: null, paused: false };
  race.on('start', () => {
    c.events.push('start');
    c.results = null;
    c.goAt = null;
    room.setStatus('racing', false);
  });
  race.on('go', () => (c.goAt = T));
  // The pit crew: finishes the tyre game the moment the car stops.
  race.on('pit', (st) => {
    c.events.push('pit:' + st.phase);
    if (st.phase === 'stopped') race.pitDone();
  });
  race.on('end', (r) => {
    c.results = r;
    room.setStatus('results', false);
  });
  race.on('startedWithoutMe', () => c.events.push('startedWithoutMe'));
  room.on('kicked', (why) => c.events.push('kicked:' + why));
  room.on('host', (id) => c.events.push('host:' + id));
  return c;
}

async function run(hub, clients, ms, until) {
  const end = T + ms;
  while (T < end) {
    T += TICK;
    hub.flush();
    for (const c of clients) {
      if (c.paused) continue;
      c.room.update();
      if (c.race.active && c.race.me) {
        c.race.input = c.cheat ? { throttle: 0 } : c.race.mode === 'hard' ? (c.pitBot || (c.pitBot = makePitBot(c.race, track, () => true, c.skill)))() : botInput(c.race.me.car, track, c.skill);
        if (c.cheat) c.cheat(c);
      }
      c.race.update();
    }
    if ((T | 0) % 7 === 0) await null;
    if (until && until()) return true;
  }
  return !until;
}

const hub = new Hub();
const clients = [];
let code;

await test('1. a player creates a room and becomes host', async () => {
  const c = makeClient(hub, 0, 0);
  clients.push(c);
  code = await c.room.create({ name: c.name, color: 'ferrari', design: 'arrow' });
  await run(hub, clients, 300);
  assert.ok(isValidCode(code), `code ${code}`);
  assert.equal(c.room.players.length, 1);
  assert.ok(c.room.isHost);
});
await test('2. a second player joins and both see the same lobby', async () => {
  const c = makeClient(hub, 1, 1800); // clock 1.8 s ahead of the host
  clients.push(c);
  await c.room.join(code.toLowerCase(), { name: c.name, color: 'williams', design: 'viper' });
  await run(hub, clients, 2500);
  for (const k of clients) assert.deepEqual(k.room.players.map((p) => p.name), ['Arif', 'Amir']);
  assert.ok(!c.room.isHost && c.room.hostId === clients[0].room.id);
  assert.ok(Math.abs(c.room.offset - -1800) < 60, `clock offset estimated: ${c.room.offset}`);
});
await test('joining an unknown room fails with a clear error', async () => {
  const c = makeClient(hub, 6);
  await assert.rejects(() => c.room.join('ZZZZZZ', { name: 'X', color: 'ferrari', design: 'arrow' }), (e) => e.code === 'not_found');
  await assert.rejects(() => c.room.join('12', { name: 'X', color: 'ferrari', design: 'arrow' }), (e) => e.code === 'bad_code');
});
await test('3. six players join; a seventh is refused', async () => {
  const skews = [0, 0, -900, 350, 5000, -4000];
  for (let i = 2; i < 6; i++) {
    const c = makeClient(hub, i, skews[i]);
    clients.push(c);
    await c.room.join(code, { name: c.name, color: 'ferrari', design: 'titan' }); // everyone asks for the same colour
    await run(hub, clients, 400);
  }
  await run(hub, clients, 2500);
  for (const k of clients) assert.equal(k.room.players.length, MAX_PLAYERS);
  const seventh = makeClient(hub, 6);
  await assert.rejects(() => seventh.room.join(code, { name: 'Zul', color: 'ferrari', design: 'arrow' }), (e) => e.code === 'full');
});
await test('4. every player ends up with a different car colour', async () => {
  for (const k of clients) {
    const colors = k.room.players.map((p) => p.color);
    assert.equal(new Set(colors).size, MAX_PLAYERS, colors.join(','));
    assert.ok(colors.every((c) => COLOR_IDS.includes(c)));
  }
  assert.equal(clients[0].room.me.color, 'ferrari', 'the first to pick keeps it');
  const taken = clients[0].room.me.color;
  assert.equal(clients[3].room.setColor(taken), false, 'cannot take a colour in use');
});
await test('host can change laps; others see it; non-hosts cannot', async () => {
  clients[2].room.setLaps(10);
  clients[0].room.setLaps(1);
  await run(hub, clients, 500);
  for (const k of clients) assert.equal(k.room.laps, 1);
});
await test('host can change the circuit; others see it; non-hosts cannot; a late joiner gets it too', async () => {
  clients[2].room.setMap('monaco');
  clients[0].room.setMap('sepang');
  await run(hub, clients, 500);
  for (const k of clients) assert.equal(k.room.map, 'sepang');
  clients[0].room.setMap('not-a-circuit');
  assert.equal(clients[0].room.map, 'sepang');
  clients[0].room.setMap('suzuka');
  await run(hub, clients, 500);
  for (const k of clients) assert.equal(k.room.map, 'suzuka');
});
await test('a race start carries the circuit and every car is placed on it', () => {
  const t = new Track('suzuka');
  const solo = new RaceManager(t);
  solo.clock = () => T;
  solo.startSolo({ name: 'Solo', color: 'ferrari', design: 'arrow' }, 1, 'monaco');
  assert.equal(t.id, 'monaco');
  assert.ok(t.nearest(solo.me.car.x, solo.me.car.y).dist < t.half - 15, 'car is on the Monaco grid');
  solo.abort();
});
await test('5. ready states propagate; start needs two ready players', async () => {
  assert.equal(gridCandidates(clients[0].room.players).length, 0);
  clients[1].room.setReady(true);
  await run(hub, clients, 400);
  assert.equal(gridCandidates(clients[0].room.players).length, 1);
  // The race cannot start until everyone in the lobby is ready. The host's Start counts as the host's ready.
  const hostId = clients[0].room.id;
  assert.equal(notReady(clients[0].room.players, hostId).length, 4, 'four guests are still not ready');
  for (const k of clients.slice(2, 5)) k.room.setReady(true);
  await run(hub, clients, 400);
  assert.deepEqual(notReady(clients[0].room.players, hostId).map((p) => p.id), [clients[5].room.id], 'one guest left');
  assert.equal(gridCandidates(clients[0].room.players, hostId).length, 5, 'host counts as taking part');
  clients[5].room.setReady(true);
  await run(hub, clients, 400);
  assert.equal(notReady(clients[0].room.players, hostId).length, 0, 'now the host may start');
  assert.equal(gridCandidates(clients[0].room.players, hostId).length, 6);
  for (const k of clients) k.room.setReady(true);
  await run(hub, clients, 400);
  for (const k of clients) assert.equal(gridCandidates(k.room.players).length, 6);
});
await test('only the host can start a race', async () => {
  assert.equal(clients[1].race.hostStart(clients[1].room.players, 1), false);
  clients[1].room.send('start', { r: 'fake1', laps: 1, at: T + 5000, grid: clients[1].room.players });
  await run(hub, clients, 400);
  for (const k of clients) assert.equal(k.race.phase, 'idle');
});
await test('6-7. host starts; all six get the countdown and GO together despite clock differences', async () => {
  const host = clients[0];
  assert.ok(host.race.hostStart(gridCandidates(host.room.players), host.room.laps));
  await run(hub, clients, 1000);
  for (const k of clients) {
    assert.equal(k.race.phase, 'countdown');
    assert.equal(k.race.entries.size, 6);
    assert.equal(k.race.me.car.speed, 0, 'cars are held on the grid');
  }
  const slots = clients.map((k) => k.race.me.slot).sort();
  assert.deepEqual(slots, [0, 1, 2, 3, 4, 5], 'each player has their own grid slot');
  for (const k of clients) for (const o of clients) assert.equal(k.race.entries.get(o.room.id).slot, o.race.me.slot, 'grid agrees everywhere');
  await run(hub, clients, 6000, () => clients.every((k) => k.goAt));
  const gos = clients.map((k) => k.goAt);
  const spread = Math.max(...gos) - Math.min(...gos);
  console.log(`       (GO spread across 6 clients with clocks up to 5 s apart: ${spread.toFixed(0)} ms)`);
  assert.ok(spread < 150, `GO spread ${spread}`);
});
await test('8-9. everyone races at once; each client sees the others move; leaderboards agree', async () => {
  await run(hub, clients, 9000);
  for (const k of clients) {
    assert.ok(k.race.me.car.speed > 100, 'my car is moving');
    for (const e of k.race.entries.values()) {
      if (e.isMe) continue;
      const real = clients.find((o) => o.room.id === e.id).race.me.car;
      const err = Math.hypot(e.car.x - real.x, e.car.y - real.y);
      // Remote cars are shown ~130 ms + latency in the past: at ~600 u/s that is up to ~200 units.
      assert.ok(err < 260, `remote car position error ${err.toFixed(0)}`);
      assert.equal(e.rejected, 0, 'no legitimate update was rejected');
    }
  }
  const leaders = clients.map((k) => k.race.standings()[0].id);
  const orderA = clients[0].race.standings().map((s) => s.name).join(' > ');
  console.log(`       (running order after 9 s: ${orderA})`);
  assert.ok(new Set(leaders).size <= 2, 'clients agree on the leader (allowing for a close battle)');
});
await test('10-12. laps complete, first across the line wins, identical results on every client', async () => {
  const done = await run(hub, clients, 120000, () => clients.every((k) => k.results));
  assert.ok(done, 'race ended on all clients');
  const ref = clients[0].results;
  assert.equal(ref.length, 6);
  assert.ok(ref.every((r) => r.finished), 'all six finished inside the grace period');
  for (let i = 1; i < 6; i++) assert.ok(ref[i].time >= ref[i - 1].time, 'sorted by time');
  for (const k of clients) {
    assert.deepEqual(k.results.map((r) => r.id), ref.map((r) => r.id), 'same order everywhere');
    for (const [i, r] of k.results.entries()) assert.ok(Math.abs(r.time - ref[i].time) < 5, 'same times everywhere');
    assert.equal(k.results.filter((r) => r.isMe).length, 1);
  }
  console.log('       ' + ref.map((r) => `P${r.pos} ${r.name} ${(r.time / 1000).toFixed(3)}s`).join(', '));
  assert.equal(ref[0].gap, null);
  assert.ok(ref[1].gap > 0);
});
await test('13. rematch: same room, same players, a new race starts', async () => {
  await run(hub, clients, 600);
  const host = clients[0];
  for (const k of clients) assert.equal(k.room.me.status, 'results');
  assert.equal(gridCandidates(host.room.players).length, 6, 'everyone on the results screen is eligible');
  const firstRace = host.race.raceId;
  // Two laps: long enough for the disconnect tests below (the grace time is 30 s).
  assert.ok(host.race.hostStart(gridCandidates(host.room.players), 2));
  await run(hub, clients, 6500, () => clients.every((k) => k.goAt));
  for (const k of clients) {
    assert.equal(k.race.phase, 'racing');
    assert.notEqual(k.race.raceId, firstRace);
    assert.equal(k.race.raceId, host.race.raceId);
  }
});
await test('14. a player who disconnects is retired after the grace period; the race goes on', async () => {
  await run(hub, clients, 3000);
  const gone = clients[5];
  gone.room.transport.drop();
  gone.paused = true;
  await run(hub, clients, 1500);
  for (const k of clients.slice(0, 5)) {
    assert.equal(k.room.players.length, 5, 'removed from the roster');
    assert.equal(k.race.entries.get(gone.room.id).connected, false);
    assert.equal(k.race.entries.get(gone.room.id).dnf, false, 'still inside the grace period');
  }
  await run(hub, clients, RACE.DC_GRACE_MS);
  for (const k of clients.slice(0, 5)) assert.equal(k.race.entries.get(gone.room.id).dnf, true);
});
await test('15. host disconnects mid-race: the next player becomes host and the race still ends for everyone', async () => {
  const oldHost = clients[0];
  oldHost.room.transport.drop();
  oldHost.paused = true;
  await run(hub, clients, 800);
  const rest = clients.slice(1, 5);
  const newHostId = clients[1].room.id;
  for (const k of rest) {
    assert.equal(k.room.hostId, newHostId, 'everyone agrees on the new host');
    assert.equal(k.room.players.length, 4);
  }
  assert.ok(clients[1].room.isHost);
  const done = await run(hub, clients, 150000, () => rest.every((k) => k.results));
  assert.ok(done, 'race ended for the remaining players');
  const ref = rest[0].results;
  for (const k of rest) assert.deepEqual(k.results.map((r) => r.id), ref.map((r) => r.id));
  assert.equal(ref.filter((r) => r.finished).length, 4);
  assert.equal(ref.filter((r) => r.dnf).length, 2, 'both disconnected players are classified as retired');
  assert.ok(ref.slice(4).every((r) => r.dnf), 'retired players are listed last');
});
await test('new host can run the next race with the remaining players', async () => {
  const rest = clients.slice(1, 5);
  await run(hub, clients, 600);
  const host = rest[0];
  assert.ok(host.race.hostStart(gridCandidates(host.room.players), 1));
  await run(hub, clients, 7000, () => rest.every((k) => k.goAt));
  for (const k of rest) assert.equal(k.race.entries.size, 4);
});
await test('a player who joins during a race waits in the lobby and cannot interfere', async () => {
  const rest = clients.slice(1, 5);
  const late = makeClient(hub, 6);
  await late.room.join(code, { name: 'Zul', color: 'ferrari', design: 'arrow' });
  await run(hub, [...clients, late], 1500);
  assert.equal(late.room.players.length, 5, 'joined the room');
  assert.ok(raceInProgress(late.room.players), 'sees that a race is running');
  assert.equal(late.race.phase, 'idle', 'is not put into the race');
  const raceId = rest[0].race.raceId;
  // Try to push a car into the race and to restart it.
  late.room.send('s', [raceId, 5000, 2400, 600, 0, 600, 0, 0, 1, 1000]);
  late.room.send('start', { r: 'zzzzz', laps: 1, at: T + 5000, grid: late.room.players });
  late.room.send('end', { r: raceId, order: [late.room.id] });
  await run(hub, [...clients, late], 800);
  for (const k of rest) {
    assert.equal(k.race.entries.size, 4);
    assert.equal(k.race.raceId, raceId);
    assert.equal(k.race.phase, 'racing');
    assert.ok(!k.race.entries.has(late.room.id));
  }
  late.room.leave();
  await run(hub, clients, 500);
});

// ---------------------------------------------------------------------------
console.log('Cheating attempts (seen from honest clients)');
await test('a teleporting client that claims an instant win is not classified as a finisher', async () => {
  const rest = clients.slice(1, 5);
  const cheater = rest[3];
  const honest = rest.slice(0, 3);
  let n = 0;
  cheater.cheat = (c) => {
    // Jump straight to just past the finish line and claim the finish.
    const me = c.race.me;
    if (c.race.phase !== 'racing' || me.finished) return;
    if (++n < 30) return;
    const p = track.pointAt(200);
    me.car.x = p.x;
    me.car.y = p.y;
    c.race._finish(me, 900);
  };
  const done = await run(hub, clients, 150000, () => honest.every((k) => k.results));
  assert.ok(done);
  for (const k of honest) {
    const row = k.results.find((r) => r.id === cheater.room.id);
    assert.equal(row.finished, false, 'fake finish rejected');
    assert.equal(row.pos, 4, 'classified behind the three real finishers');
    assert.ok(k.results[0].finished && k.results[0].id !== cheater.room.id);
  }
  cheater.cheat = null;
});
await test('a client that reports an impossibly early finish time is clamped', async () => {
  const rest = clients.slice(1, 5);
  await run(hub, clients, 2000);
  const host = rest[0];
  for (const k of rest) k.results = null;
  assert.ok(host.race.hostStart(gridCandidates(host.room.players), 1));
  const liar = rest[2];
  const orig = liar.race._finish.bind(liar.race);
  liar.race._finish = (e, time) => orig(e, e.isMe ? 1000 : time); // "I finished in 1 second"
  const done = await run(hub, clients, 150000, () => rest.every((k) => k.results));
  liar.race._finish = orig;
  assert.ok(done);
  const seen = host.results.find((r) => r.id === liar.room.id);
  assert.ok(seen.time > botLapMs * 0.6, `liar's accepted time ${seen.time} ms is realistic`);
});

// ---------------------------------------------------------------------------
console.log('Pit stops (hard mode)');
for (const def of TRACKS) {
  await test(`${def.name}: the pit lane is a road of its own, behind a pit wall, joined to the track at both ends`, () => {
    const t = new Track(def.id);
    const p = t.pit;
    const R = PHYS.CAR_RADIUS;
    assert.ok(p, 'has a pit lane');
    const near = {};
    const put = (ds, lat) => {
      const q = t.pointAt(t.length + ds);
      return t.nearest(q.x - q.ty * lat, q.y + q.tx * lat, q.idx, near);
    };
    for (let ds = -p.before - 300; ds <= p.after + 300; ds += 10) {
      const q = t.pointAt(t.length + ds);
      if (ds >= -p.before && ds <= p.after) assert.equal(t.curv[q.idx], 0, `pit road lies along the straight at ${ds}`);
      put(ds, t.pitOffset(ds));
      assert.equal(t.fit(near, R), near.dist, `middle of the pit road is clear of walls at ${ds}`);
      assert.ok(t.onPitLane(near, true) || near.dist <= t.half, `tarmac all the way at ${ds}`);
    }
    // Entry and exit: the road starts on the track and ends on it.
    for (const ds of [-p.before, p.after]) assert.ok(Math.abs(t.pitOffset(ds)) < t.half, 'joins the asphalt');
    // Behind the wall: a car cannot cross between track and pit road.
    const mid = (p.wallIn + p.lane - p.w) / 2;
    // Ahead of the pit wall the pit road is open to the track: a late car can still get across.
    for (let ds = -p.before + p.turn + 10; ds < p.wallDs; ds += 10) {
      for (let lat = t.half - 20; lat <= p.outer - R; lat += 4) {
        put(ds, p.side * lat);
        assert.equal(t.fit(near, R), near.dist, `open between track and pit road at ${ds}, ${lat}`);
        assert.ok(lat < t.half - 2 || t.onPitLane(near, true), 'on tarmac');
      }
    }
    if (def.pit.fullWall) assert.ok(t.pitAt(-p.before + p.turn + 20).split, 'the wall runs from the end of the entry road');
    else assert.ok(p.wallDs < p.boxDs - 60 && p.wallDs > -p.before + p.turn + 80, 'the wall starts between the entry and the box');
    for (let ds = Math.max(p.wallDs + p.nose + 10, -p.before + p.turn + 20); ds <= p.after - p.turn - 20; ds += 40) {
      const q = t.pitAt(ds);
      assert.ok(q.split && p.lane - p.w - p.wallIn >= 8, 'pit wall has thickness');
      put(ds, p.side * mid);
      assert.notEqual(t.fit(near, R), near.dist, `inside the pit wall at ${ds}`);
      put(ds, p.side * (p.wallIn - R - 1));
      assert.equal(t.fit(near, R), near.dist, 'track side of the wall is free');
      assert.ok(!t.onPitLane(near), 'and is not the pit lane');
      put(ds, p.side * (p.outer + 5));
      assert.equal(t.fit(near, R), p.outer - R, 'outer wall of the pit road');
    }
    put(p.boxDs, p.side * p.lane);
    assert.ok(t.onPitLane(near), 'the box is on the pit lane');
    put(p.boxDs, -p.side * p.lane);
    assert.ok(!t.onPitLane(near) && t.fit(near, R) === t.limit - R, 'the other side of the road is unchanged');
    // The pit road stays clear of every other part of the lap.
    for (let ds = -p.before; ds <= p.after; ds += 20) {
      const q = t.pointAt(t.length + ds);
      const x = q.x - q.ty * p.side * p.outer;
      const y = q.y + q.tx * p.side * p.outer;
      for (let j = 0; j < t.n; j += 2) {
        const dj = Math.abs(t.lineDs(t.cum[j]) - ds);
        if (dj < 600) continue;
        assert.ok(Math.hypot(x - t.px[j], y - t.py[j]) > t.limit + 10, `pit road clear of the track at ${ds}`);
      }
    }
  });
  await test(`${def.name}: a car driven into the pit wall or the walls of the pit road is turned back`, () => {
    const t = new Track(def.id);
    const p = t.pit;
    for (const [lat0, steer, check] of [
      [p.side * (p.wallIn - 30), p.side * 0.5, (c) => c.near.dist <= p.wallIn - PHYS.CAR_RADIUS + 0.01], // from the track into the pit wall
      [p.side * p.lane, -p.side * 0.5, (c) => c.near.dist >= p.lane - p.w + PHYS.CAR_RADIUS - 0.01], // from the pit road into the pit wall
      [p.side * p.lane, p.side * 0.5, (c) => c.near.dist <= p.outer - PHYS.CAR_RADIUS + 0.01], // into the outer wall
    ]) {
      const q = t.pointAt(t.length + p.boxDs - 10);
      const car = new Car('w', 'W', 'ferrari', 'arrow');
      car.place({ x: q.x - q.ty * lat0, y: q.y + q.tx * lat0, angle: Math.atan2(q.ty, q.tx) });
      t.nearest(car.x, car.y, q.idx, car.near);
      car.hint = car.near.idx;
      let hits = 0;
      for (let i = 0; i < 150; i++) {
        if (stepCar(car, { throttle: 0.6, brake: 0, steer, handbrake: false, boost: false }, t, PHYS.FIXED_DT) > 0) hits++;
        assert.ok(check(car), `stayed on its side of the wall (step ${i}, dist ${car.near.dist.toFixed(1)})`);
      }
      assert.ok(hits > 0, 'touched the wall');
    }
  });
}

/** One car alone, driven by the test driver, on its own track and clock. */
function soloRace(map, mode, laps, wants = () => true, maxSeconds = 400) {
  const t = new Track(map);
  const race = new RaceManager(t);
  let now = 5_000_000;
  race.clock = () => now;
  const log = { phases: [], stopMs: 0, impacts: 0, finished: null, race, track: t, pitLap: null };
  let stoppedAt = 0;
  race.on('pit', (st) => {
    log.phases.push(st.phase);
    if (st.phase === 'stopped') {
      stoppedAt = now;
      log.pitLap = race.me.tracker.crossings;
      race.pitDone();
    }
    if (st.phase === 'out') log.stopMs = now - stoppedAt;
  });
  race.on('impact', (v) => race.pit.phase !== 'none' && (log.impacts++, process.env.PITDBG && console.log('impact', v, race.pit.phase, t.lineDs(race.me.car.near.s), race.me.car.near.lat, race.me.car.speed)));
  log.laps = 0;
  race.on('lap', () => log.laps++);
  race.on('finish', (f) => (log.finished = f));
  race.startSolo({ name: 'Solo', color: 'teal', design: 'arrow' }, laps, map, mode);
  const drive = makePitBot(race, t, wants);
  for (let i = 0; i < maxSeconds * 60 && !log.finished; i++) {
    now += TICK;
    race.input = drive();
    race.update();
    const car = race.me.car;
    if (race.pit.phase === 'stopped') assert.ok(t.onPitLane(car.near) && Math.abs(t.lineDs(car.near.s) - t.pit.boxDs) < 40, 'stands in the pit box');
    else if (mode === 'hard' && t.onPitLane(car.near) && t.lineDs(car.near.s) > t.pit.boxDs - 150 && t.lineDs(car.near.s) < t.pit.fastDs) log.fastest = Math.max(log.fastest || 0, car.speed);
  }
  for (let i = 0; i < 5; i++) {
    now += TICK;
    race.update();
  }
  return log;
}

const { checkLap } = await import('../supabase/functions/submit-lap/validate.js');
const { trackData, allTracks } = await import('../scripts/export-tracks.mjs');
const { makeGhost } = await import('../src/game/Ghost.js');
const { lapTrace } = await import('../src/multiplayer/Records.js');
const lapsChecked = [];
for (const def of TRACKS) {
  await test(`${def.name}: a driver who steers into the pits is held to the speed limit, stopped in the box and finishes`, () => {
    const log = soloRace(def.id, 'hard', 2, (race) => race.me.tracker.crossings === 1);
    assert.ok(log.finished, 'finished the race');
    assert.deepEqual(log.phases.filter((x, i, a) => x !== a[i - 1]), ['in', 'stopped', 'out', 'none']);
    assert.equal(log.race.me.pits, 1);
    assert.equal(log.pitLap, 1);
    assert.ok(log.stopMs >= PIT.MIN_STOP_MS - 20, `stood still for ${log.stopMs} ms`);
    assert.ok(log.fastest <= PIT.SPEED + 6, `speed limit held (${log.fastest.toFixed(0)})`);
    assert.equal(log.impacts, 0, 'no wall hit on the way through');
    console.log(`       (${def.name}: 2 laps with a stop ${(log.finished.time / 1000).toFixed(2)}s)`);
    // The online leaderboard's check accepts both real laps, the one with the stop included.
    const ct = log.race.me.tracker.crossTimes;
    const data = { [def.id]: trackData(log.track) };
    for (let k = 1; k < ct.length; k++) {
      const ms = Math.round(ct[k] - ct[k - 1]);
      const trace = lapTrace(makeGhost(log.race.recorder, log.track, ct[k - 1], ct[k], 'day'));
      const res = checkLap({ track: def.id, name: 'Test', lap_ms: ms, weather: 'day', assist: 'off', trace }, data);
      assert.ok(res.ok, `lap ${k}: ${res.reason}`);
      if (k === 2) lapsChecked.push({ id: def.id, ms, trace, data });
    }
  });
}
await test('normal mode: no pit stop is asked for or made', () => {
  const log = soloRace('suzuka', 'normal', 1);
  assert.ok(log.finished);
  assert.deepEqual(log.phases, []);
  assert.equal(log.race.me.pits, 0);
});
await test('there is no automatic pit stop: a driver who never steers in is never taken in', () => {
  const log = soloRace('suzuka', 'hard', 2, () => false, 150);
  assert.deepEqual(log.phases, [], 'the car was never touched');
  assert.equal(log.race.me.pits, 0);
  assert.equal(log.finished, null, 'and the finish does not count without the stop');
  assert.ok(log.race.me.tracker.crossings > 3, 'although the line was crossed after the final lap');
  assert.ok(log.race.mustPit);
});
await test('the stop may be made on the final lap', () => {
  const log = soloRace('suzuka', 'hard', 3, (race) => race.me.tracker.crossings === 3);
  assert.ok(log.finished);
  assert.equal(log.pitLap, 3, 'stopped on lap 3 of 3');
  assert.equal(log.race.me.tracker.crossings, 4, 'finished at the end of that lap');
});
await test('a driver who crosses the line without a stop can still pit on a later lap and then finishes', () => {
  const log = soloRace('suzuka', 'hard', 2, (race) => race.me.tracker.crossings >= 3);
  assert.ok(log.finished, 'classified after the late stop');
  assert.equal(log.pitLap, 3);
  assert.equal(log.race.me.tracker.crossings, 4);
});
await test('only one stop is served: driving through the pits again only costs time', () => {
  const log = soloRace('suzuka', 'hard', 3, () => true);
  assert.ok(log.finished);
  assert.equal(log.race.me.pits, 1);
  assert.equal(log.pitLap, 1);
  assert.equal(log.phases.filter((x) => x === 'stopped').length, 1);
});
await test('cars pass through each other on the pit road and collide on the track', async () => {
  const t = new Track('suzuka');
  const race = new RaceManager(t);
  let now = 9_000_000;
  race.clock = () => now;
  let hits = 0;
  race.on('impact', () => hits++);
  race.startSolo({ name: 'Solo', color: 'ferrari', design: 'arrow' }, 3, 'suzuka', 'hard');
  for (let i = 0; i < 400; i++) {
    now += TICK;
    race.update();
  }
  const p = t.pit;
  const me = race.me;
  me.pits = 1;
  const place = (car, ds, lat, v) => {
    const q = t.pointAt(t.length + ds);
    car.x = q.x - q.ty * lat;
    car.y = q.y + q.tx * lat;
    car.angle = Math.atan2(q.ty, q.tx);
    car.vx = q.tx * v;
    car.vy = q.ty * v;
    car.hint = q.idx;
    t.nearest(car.x, car.y, q.idx, car.near);
  };
  // A second car standing in the pit box, as another player would be.
  const other = new Car('o', 'Other', 'williams', 'arrow');
  const entry = { isMe: false, dnf: false, lagBase: 0, car: other, near: other.near, buf: [], tracker: { crossings: 1 } };
  race.entries.set('o', entry);
  for (const [lat, expectHit] of [[p.side * p.lane, false], [0, true]]) {
    place(other, p.boxDs, lat, 0);
    other.z = 0;
    place(me.car, p.boxDs - 60, lat, 150);
    let minGap = Infinity;
    for (let i = 0; i < 120; i++) {
      race.input = { throttle: 0.3, brake: 0, steer: 0, handbrake: false, boost: false };
      race._stepMe(now);
      now += 1000 / 120;
      place(other, p.boxDs, lat, 0);
      minGap = Math.min(minGap, Math.hypot(me.car.x - other.x, me.car.y - other.y));
    }
    if (expectHit) assert.ok(minGap > 20, `on the track the cars bounce off each other (gap ${minGap.toFixed(1)})`);
    else assert.ok(minGap < 6, `in the pits the car drives straight through the other one (gap ${minGap.toFixed(1)})`);
  }
  race.abort();
});
console.log('VS AI');
{
  const { AI_LEVELS, AI_IDS } = await import('../src/game/AIDriver.js');
  /** A race against five computer drivers; the player is driven by the test driver. */
  const aiRace = (map, mode, level, playerDrives = true, laps = 3) => {
    const t = new Track(map);
    const race = new RaceManager(t);
    let now = 3_000_000;
    race.clock = () => now;
    let results = null;
    race.on('end', (r) => (results = r));
    race.on('pit', (st) => st.phase === 'stopped' && race.pitDone());
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, laps, map, mode, level);
    const drive = makePitBot(race, t, () => true, 0.9);
    let worst = 0;
    for (let i = 0; i < 500 * 60 && !results; i++) {
      now += TICK;
      race.input = playerDrives ? drive() : { throttle: 0, brake: 0, steer: 0 };
      race.update();
      for (const e of race.entries.values()) {
        worst = Math.max(worst, e.car.near.dist - t.limitIdx(e.car.near.idx, e.car.near.lat >= 0 ? 1 : -1));
        assert.ok(Number.isFinite(e.car.x + e.car.y + e.car.vx + e.car.vy), 'car state stays finite');
      }
    }
    return { race, results, track: t, worst, ais: [...race.entries.values()].filter((e) => e.ai) };
  };
  await test('a VS AI race has the player and five computer drivers with different colours', () => {
    const t = new Track('suzuka');
    const race = new RaceManager(t);
    race.clock = () => 1;
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'suzuka', 'normal', 'hard');
    const all = [...race.entries.values()];
    assert.equal(all.length, 6);
    assert.equal(all.filter((e) => e.ai).length, 5);
    assert.equal(all.filter((e) => e.isMe).length, 1);
    assert.equal(new Set(all.map((e) => e.car.color)).size, 6, 'six different colours');
    assert.equal(new Set(all.map((e) => e.car.name)).size, 6, 'six different names');
    assert.equal(new Set(all.map((e) => e.slot)).size, 6);
    for (const e of all.filter((x) => x.ai)) assert.equal(e.ai.cfg.id, 'hard');
    race.abort();
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'suzuka', 'normal');
    assert.equal(race.entries.size, 1, 'practice is still one car');
    race.abort();
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'suzuka', 'normal', 'nonsense');
    assert.equal(race.entries.size, 1, 'an unknown level adds nobody');
  });
  await test('computer drivers cannot be added to an online race by the start message', async () => {
    const hubA = new Hub();
    const two = [0, 1].map((i) => makeClient(hubA, i));
    track.load('suzuka');
    const c = await two[0].room.create({ name: 'Arif', color: 'ferrari', design: 'arrow' });
    await run(hubA, two, 300);
    await two[1].room.join(c, { name: 'Amir', color: 'williams', design: 'viper' });
    await run(hubA, two, 1500);
    const grid = two[0].room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, design: p.design, ai: 'pro' }));
    two[0].room.send('start', { r: 'zzzzz', laps: 1, map: 'suzuka', mode: 'normal', at: T + 5000, grid });
    await run(hubA, two, 800);
    assert.ok(two[1].race.active, 'the race started');
    for (const e of two[1].race.entries.values()) assert.equal(e.ai, null);
    for (const k of two) k.race.abort();
  });
  const pace = {};
  for (const level of AI_IDS) {
    await test(`${level}: all five finish a clean 3-lap race on every circuit, with the player on track`, () => {
      pace[level] = [];
      for (const def of TRACKS) {
        const r = aiRace(def.id, 'normal', level);
        assert.ok(r.results, `${def.name}: race ended`);
        for (const e of r.ais) {
          assert.ok(e.finished, `${def.name}: ${e.car.name} finished`);
          assert.equal(e.ai.resets || 0, 0, `${def.name}: nobody had to be put back on the road`);
          const cap = e.ai.cfg.maxMistakes;
          if (cap !== null) assert.ok(e.ai.mistakes <= cap, `${e.car.name} made ${e.ai.mistakes} mistakes`);
        }
        assert.ok(r.worst < 1, `${def.name}: every car stayed inside the barriers (${r.worst.toFixed(1)})`);
        assert.equal(r.results.length, 6);
        assert.deepEqual(r.results.map((x) => x.pos), [1, 2, 3, 4, 5, 6]);
        pace[level].push(r.ais.reduce((a, e) => a + e.finishTime, 0) / 5);
      }
      console.log(`       (${level}: average race time ${pace[level].map((x) => (x / 1000).toFixed(1)).join(' / ')} s)`);
    });
  }
  await test('each level is quicker than the one below it, on every circuit', () => {
    for (let k = 1; k < AI_IDS.length; k++) {
      for (let c = 0; c < TRACKS.length; c++) {
        assert.ok(pace[AI_IDS[k]][c] < pace[AI_IDS[k - 1]][c] - 500, `${AI_IDS[k]} beats ${AI_IDS[k - 1]} on ${TRACKS[c].name}`);
      }
    }
    assert.equal(AI_LEVELS.find((l) => l.id === 'pro').maxMistakes, 0, 'an F1 Driver makes no mistakes');
  });
  await test('hard mode: every computer driver makes its pit stop and is classified', () => {
    for (const def of TRACKS) {
      const r = aiRace(def.id, 'hard', 'medium');
      assert.ok(r.results, `${def.name}: race ended`);
      for (const e of r.ais) {
        assert.equal(e.pits, 1, `${def.name}: ${e.car.name} pitted once`);
        assert.ok(e.finished);
      }
      assert.equal(r.race.me.pits, 1);
      assert.ok(r.race.me.finished, `${def.name}: the player finished too`);
    }
  });
  await test('pausing a VS AI race freezes every car and the clock; resuming counts 3-2-1 and carries on', () => {
    const tr = new Track();
    const race = new RaceManager(tr);
    race.input.throttle = 1;
    let now = 1000;
    race.clock = () => now;
    const seen = [];
    race.on('resumeCount', (c) => seen.push(c));
    race.on('resumed', () => seen.push('go'));
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'suzuka', 'normal', 'pro');
    const tick = (ms) => {
      for (let i = 0; i < ms; i += 16) {
        now += 16;
        race.update();
      }
    };
    tick(10000);
    assert.equal(race.phase, 'racing');
    const snap = () => [...race.entries.values()].map((e) => [e.car.x, e.car.y, e.car.speed].join(','));
    const before = snap();
    const rt = race.raceTime();
    assert.ok(race.pause());
    tick(20000);
    assert.deepEqual(snap(), before, 'nobody moved while paused');
    assert.equal(race.raceTime(), rt, 'the clock stood still');
    race.resume();
    tick(2900);
    assert.deepEqual(snap(), before, 'still frozen during the count');
    assert.deepEqual(seen, [3, 2, 1]);
    tick(200);
    assert.equal(seen.at(-1), 'go');
    assert.ok(race.raceTime() - rt < 200, 'the race time carries on from where it stopped');
    tick(2000);
    const after = snap();
    assert.ok(after.every((v, i) => v !== before[i]), 'everyone is driving again');
    const ai = [...race.entries.values()].find((e) => e.ai);
    assert.ok(ai.car.speed > 100, 'no jump or stall after the pause');
    race.abort();
  });
  await test('a race in a room cannot be paused', () => {
    const tr = new Track();
    const race = new RaceManager(tr);
    race.room = { send() {} };
    race.phase = 'racing';
    assert.equal(race.pause(), false);
  });
  /** A VS AI race on Monaco a few seconds after the start, with the player parked. */
  const contactRace = () => {
    const t = new Track('monaco');
    const race = new RaceManager(t);
    let now = 4_000_000;
    race.clock = () => now;
    const hits = [];
    race.on('impact', (v) => hits.push(v));
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'monaco', 'normal', 'pro');
    const step = (n, inp = { throttle: 0, brake: 0, steer: 0 }) => {
      for (let i = 0; i < n; i++) {
        now += TICK;
        race.input = inp;
        race.update();
      }
    };
    step(60 * 9); // countdown, then a few seconds of racing
    return { t, race, hits, step, me: race.me.car, other: [...race.entries.values()].find((e) => e.ai) };
  };
  await test('VS AI: a computer driver steers round a car standing in its path, it does not drive through it', () => {
    const { t, step, me, other } = contactRace();
    const c = other.car;
    assert.ok(c.speed > 150, 'the computer driver is at speed');
    // Park the player ahead of it, right on its line.
    const ux = c.vx / c.speed;
    const uy = c.vy / c.speed;
    me.x = c.x + ux * 160;
    me.y = c.y + uy * 160;
    me.vx = 0;
    me.vy = 0;
    me.angle = c.angle;
    t.nearest(me.x, me.y, c.hint, me.near);
    me.hint = me.near.idx;
    const x0 = me.x;
    const y0 = me.y;
    let closest = Infinity;
    for (let i = 0; i < 120; i++) {
      step(1);
      closest = Math.min(closest, Math.hypot(c.x - me.x, c.y - me.y));
    }
    assert.ok(closest >= PHYS.CAR_RADIUS * 2 - 1, `the cars never overlapped (closest ${closest.toFixed(1)})`);
    assert.ok((c.x - x0) * ux + (c.y - y0) * uy > 30, 'it got past');
    assert.ok(c.speed > 100, 'and kept going');
  });
  await test('VS AI: cars bump each other; both move, and the player feels the hit', () => {
    const { t, race, hits, step, me, other } = contactRace();
    const c = other.car;
    // Put the player alongside, then steer hard into it.
    const nx = -Math.sin(c.angle);
    const ny = Math.cos(c.angle);
    const lat = c.near.lat > 0 ? -1 : 1; // on the side with more road
    me.x = c.x + nx * 30 * lat;
    me.y = c.y + ny * 30 * lat;
    me.angle = c.angle - 0.5 * lat;
    me.vx = c.vx - nx * 120 * lat;
    me.vy = c.vy - ny * 120 * lat;
    t.nearest(me.x, me.y, c.hint, me.near);
    me.hint = me.near.idx;
    const v0 = c.vx * nx + c.vy * ny;
    step(12, { throttle: 1, brake: 0, steer: 0 });
    assert.ok(hits.length > 0 && hits[0] > 40, 'the player got an impact');
    assert.ok((c.vx * nx + c.vy * ny - v0) * lat < -20, 'the computer car was pushed sideways');
    for (const e of race.entries.values()) assert.ok(Number.isFinite(e.car.x + e.car.y), 'state stays finite');
    assert.ok(Math.hypot(c.x - me.x, c.y - me.y) > PHYS.CAR_RADIUS * 2 - 2, 'they do not stay inside each other');
  });
  await test('VS AI has car-to-car contact unless it is switched off', () => {
    assert.equal(new RaceManager(new Track('suzuka')).contact, true);
  });
  await test('VS AI: no contact in the pit lane or after the flag', () => {
    const { race, step, me, other } = contactRace();
    other.finished = true;
    me.x = other.car.x + 10;
    me.y = other.car.y;
    me.vx = other.car.vx;
    me.vy = other.car.vy;
    const x0 = other.car.x;
    step(1);
    assert.ok(Math.abs(other.car.x - x0 - other.car.vx * (1 / 60)) < 25, 'a finished car is a ghost');
  });
  await test('a player who never moves is classified last behind five finishers', () => {
    const r = aiRace('monaco', 'normal', 'pro', false);
    for (const e of r.ais) assert.ok(e.finished && (e.ai.resets || 0) === 0, `${e.car.name} finished`);
    assert.ok(!r.race.me.finished);
    assert.equal(r.results[5].isMe, true);
  });
}
console.log('Weather');
{
  const { WET } = await import('../src/utils/Constants.js');
  await test('rain: every car has less cornering grip and braking; night and day are dry; unknown conditions are a dry day', () => {
    const t = new Track('suzuka');
    const race = new RaceManager(t);
    race.clock = () => 1;
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'suzuka', 'normal', 'hard', 'rain');
    assert.equal(race.weather, 'rain');
    for (const e of race.entries.values()) {
      assert.ok(Math.abs(e.car.latK - WET.GRIP) < 1e-9, 'grip cut');
      assert.equal(e.car.brakeK, WET.BRAKE);
    }
    const ai = [...race.entries.values()].find((e) => e.ai);
    assert.ok(ai.ai.cfg.brake < 0.78, 'the computer driver plans for the longer braking');
    race.abort();
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'suzuka', 'normal', 'pro', 'rain');
    const pro = [...race.entries.values()].find((e) => e.ai);
    assert.ok(Math.abs(pro.car.latK - 1.7 * WET.GRIP) < 1e-9 || Math.abs(pro.car.latK - 1.5 * WET.GRIP) < 1e-9, 'the F1 Driver loses grip too');
    for (const w of ['night', 'day', 'snow', undefined]) {
      race.abort();
      race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'suzuka', 'normal', null, w);
      assert.equal(race.weather, w === 'night' ? 'night' : 'day');
      assert.equal(race.me.car.latK, 1);
      assert.equal(race.me.car.brakeK, 1);
    }
    race.abort();
  });
  await test('rain: the test driver needs longer to stop from top speed', () => {
    const t = new Track('suzuka');
    const stop = (brakeK) => {
      const car = new Car('x');
      car.place(t.gridSlot(0));
      car.brakeK = brakeK;
      car.vx = Math.cos(car.angle) * 600;
      car.vy = Math.sin(car.angle) * 600;
      car.derive();
      const x0 = car.x;
      const y0 = car.y;
      for (let i = 0; i < 600 && car.vf > 16; i++) stepCar(car, { throttle: 0, brake: 1, steer: 0 }, t, PHYS.FIXED_DT);
      return Math.hypot(car.x - x0, car.y - y0);
    };
    assert.ok(stop(WET.BRAKE) > stop(1) * 1.15, 'longer braking distance');
  });
  await test('rain: every computer level finishes a clean race on every circuit, slower than in the dry', () => {
    for (const def of TRACKS) {
      for (const level of ['easy', 'pro']) {
        const t = new Track(def.id);
        const times = {};
        for (const w of ['day', 'rain']) {
          const race = new RaceManager(t);
          let now = 5_000_000;
          race.clock = () => now;
          race.contact = false; // pace only
          race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 2, def.id, 'normal', level, w);
          const ais = [...race.entries.values()].filter((e) => e.ai);
          for (let i = 0; i < 400 * 60 && !ais.every((e) => e.finished); i++) {
            now += TICK;
            race.update();
          }
          for (const e of ais) {
            assert.ok(e.finished, `${def.name} ${level} ${w}: ${e.car.name} finished`);
            assert.equal(e.ai.resets || 0, 0, `${def.name} ${level} ${w}: nobody stuck`);
          }
          times[w] = ais.reduce((a, e) => a + e.finishTime, 0) / ais.length;
        }
        assert.ok(times.rain > times.day + 500, `${def.name} ${level}: slower in the rain (${(times.day / 1000).toFixed(1)} / ${(times.rain / 1000).toFixed(1)})`);
      }
    }
  });
  await test('a room: the host chooses the conditions, every player races in them', async () => {
    const hubW = new Hub();
    const two = [0, 1].map((i) => makeClient(hubW, i));
    track.load('suzuka');
    const code = await two[0].room.create({ name: 'Arif', color: 'ferrari', design: 'arrow', weather: 'night' });
    await run(hubW, two, 300);
    await two[1].room.join(code, { name: 'Amir', color: 'williams', design: 'viper', weather: 'rain' });
    await run(hubW, two, 1500);
    assert.equal(two[1].room.weather, 'night', 'the joiner takes the host\'s choice');
    two[1].room.setWeather('day');
    assert.equal(two[1].room.weather, 'night', 'only the host can change it');
    two[0].room.setWeather('rain');
    await run(hubW, two, 1500);
    assert.equal(two[1].room.weather, 'rain');
    two[0].race.hostStart(two[0].room.players, 1, 'suzuka', 'normal', two[0].room.weather);
    await run(hubW, two, 800);
    for (const k of two) {
      assert.equal(k.race.weather, 'rain');
      assert.ok(Math.abs(k.race.me.car.latK - WET.GRIP) < 1e-9);
    }
    for (const k of two) k.race.abort();
  });
}
// ---------------------------------------------------------------------------
console.log('Driving assist');
{
  const { assistInput, ASSIST_IDS } = await import('../src/game/Assist.js');
  // Throttle held, hands off: the assist alone has to get round.
  const handsOff = (id, level, weather, laps = 1) => {
    const t = new Track(id);
    const race = new RaceManager(t);
    let now = 6_000_000;
    race.clock = () => now;
    race.assist = level;
    const r = { hits: 0, hard: 0, grass: 0 };
    race.on('impact', (v) => {
      r.hits++;
      if (v > 150) r.hard++;
    });
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, laps, id, 'normal', null, weather);
    for (let i = 0; i < 150 * 60 * laps && !race.me.finished; i++) {
      now += TICK;
      race.input = { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false };
      race.update();
      if (race.me.car.offTrack) r.grass++;
    }
    r.finished = race.me.finished;
    return r;
  };
  await test('assist off, or a car standing still: the controls pass through unchanged', () => {
    const t = new Track('suzuka');
    const car = new Car('x');
    car.place(t.gridSlot(0));
    car.derive();
    t.nearest(car.x, car.y, -1, car.near);
    const inp = { throttle: 1, brake: 0, steer: 0.5 };
    assert.equal(assistInput(car, t, inp, 'off'), inp);
    assert.equal(assistInput(car, t, inp, 'full'), inp, 'standing still');
    assert.deepEqual(ASSIST_IDS, ['full', 'brake', 'off']);
  });
  await test('steering + braking assist: throttle only, a clean lap of every circuit, dry and wet', () => {
    for (const def of TRACKS) {
      for (const w of ['day', 'rain']) {
        const r = handsOff(def.id, 'full', w);
        assert.ok(r.finished, `${def.name} ${w}: finished`);
        assert.equal(r.hits, 0, `${def.name} ${w}: never touched a barrier`);
        assert.ok(r.grass < 20, `${def.name} ${w}: stayed on the road (${r.grass})`);
      }
    }
  });
  await test('with the assist on, the player still steers: a held key moves the car across the road', () => {
    const t = new Track('italy');
    const car = new Car('x');
    car.place(t.gridSlot(0));
    car.vx = Math.cos(car.angle) * 300;
    car.vy = Math.sin(car.angle) * 300;
    car.derive();
    t.nearest(car.x, car.y, -1, car.near);
    const left = assistInput(car, t, { throttle: 1, brake: 0, steer: -1 }, 'full').steer;
    const right = assistInput(car, t, { throttle: 1, brake: 0, steer: 1 }, 'full').steer;
    assert.ok(left < -0.2 && right > 0.2, `key leads (${left.toFixed(2)} / ${right.toFixed(2)})`);
  });
  await test('steering assist on: a keyboard driver still gets into the pit lane, stops and finishes, on every circuit', () => {
    for (const def of TRACKS) {
      const t = new Track(def.id);
      const race = new RaceManager(t);
      let now = 6_000_000;
      race.clock = () => now;
      race.assist = 'full';
      race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 2, def.id, 'hard', null, 'day');
      race.on('pit', (st) => {
        if (st.phase === 'stopped') race.pitDone();
      });
      const bot = makePitBot(race, t);
      let hits = 0;
      race.on('impact', () => hits++);
      for (let i = 0; i < 200 * 60 && !race.me.finished; i++) {
        now += TICK;
        const b = bot();
        const ds = t.lineDs(race.me.car.near.s);
        // Throttle held; near the pit the keys (full left, full right or none) follow the
        // test driver's steering; everywhere else hands off.
        const nearPit = ds > -t.pit.before - 400 && ds < t.pit.after + 300;
        race.input = { throttle: 1, brake: 0, steer: nearPit && Math.abs(b.steer) > 0.15 ? Math.sign(b.steer) : 0, handbrake: false, boost: false };
        race.update();
      }
      assert.ok(race.me.finished, `${def.name}: finished`);
      assert.equal(race.me.pits, 1, `${def.name}: made the stop`);
      assert.equal(hits, 0, `${def.name}: never touched a wall`);
    }
  });
  await test('braking assist: brakes for a corner arriving at top speed, leaves the steering alone; off it does not', () => {
    const t = new Track('suzuka');
    const r0 = t.cornerRanges.find((c) => c.r < 200);
    const i = (r0.start - 8 + t.n) % t.n; // just before a slow corner
    const car = new Car('x');
    car.x = t.px[i];
    car.y = t.py[i];
    car.angle = Math.atan2(t.ty[i], t.tx[i]);
    car.vx = t.tx[i] * 600;
    car.vy = t.ty[i] * 600;
    car.derive();
    t.nearest(car.x, car.y, -1, car.near);
    const inp = { throttle: 1, brake: 0, steer: 0.1 };
    const out = assistInput(car, t, inp, 'brake');
    assert.ok(out.brake > 0.3 && out.throttle === 0, 'brakes');
    assert.equal(out.steer, 0.1, 'steering is the player\'s');
    assert.equal(assistInput(car, t, inp, 'off').brake, 0);
  });
}
// ---------------------------------------------------------------------------
console.log('Controls');
{
  const { KeySteer, KEY_STEER } = await import('../src/game/Steering.js');
  const { stickCurve } = await import('../src/game/Input.js');
  const { brakeCue } = await import('../src/game/Assist.js');
  const { WET } = await import('../src/utils/Constants.js');
  await test('key steering: a tap at speed is part of the lock, holding builds to full lock, slow is full at once', () => {
    const k = new KeySteer();
    const first = k.update(1, 1 / 60, 500).steer;
    assert.ok(Math.abs(first - KEY_STEER.START) < 0.05, `tap ${first}`);
    let v = first;
    for (let t = 0; t < KEY_STEER.BUILD_S + 0.02; t += 1 / 60) v = k.update(1, 1 / 60, 500).steer;
    assert.equal(v, 1, 'held: full lock');
    assert.deepEqual(k.update(0, 1 / 60, 500), { steer: 0, quick: false }, 'released');
    assert.equal(k.update(-1, 1 / 60, 60).steer, -1, 'slow: full lock at once');
  });
  await test('key steering: from one side straight to the other is a quick swing, and the wheel moves faster', () => {
    const k = new KeySteer();
    for (let t = 0; t < 0.4; t += 1 / 60) k.update(1, 1 / 60, 500);
    const r = k.update(-1, 1 / 60, 500);
    assert.ok(r.quick && r.steer < -KEY_STEER.START, 'quick swing past the tap amount');
    const t = new Track('suzuka');
    const wheel = (quick) => {
      const car = new Car('x');
      car.place(t.gridSlot(0));
      car.steer = 1;
      car.derive();
      for (let i = 0; i < 12; i++) stepCar(car, { throttle: 0, brake: 0, steer: -1, quick }, t, PHYS.FIXED_DT);
      return car.steer;
    };
    assert.ok(wheel(true) < wheel(false) - 0.2, 'faster across');
  });
  await test('gamepad stick: a dead zone in the middle, full lock at the end, finer near the middle', () => {
    assert.equal(stickCurve(0.08), 0);
    assert.equal(stickCurve(1), 1);
    assert.equal(stickCurve(-1), -1);
    assert.ok(stickCurve(0.5) > 0 && stickCurve(0.5) < 0.5);
    for (let x = 0; x < 1; x += 0.05) assert.ok(stickCurve(x + 0.05) >= stickCurve(x), 'never decreases');
  });
  await test('braking marker: ahead of a slow corner at top speed, sooner in the rain, none when slow', () => {
    const t = new Track('suzuka');
    const r0 = t.cornerRanges.find((c) => c.r < 200);
    const at = (back, speed, wet) => {
      const i = (r0.start - back + t.n) % t.n;
      const car = new Car('x');
      car.x = t.px[i];
      car.y = t.py[i];
      car.angle = Math.atan2(t.ty[i], t.tx[i]);
      car.vx = t.tx[i] * speed;
      car.vy = t.ty[i] * speed;
      car.latK = wet ? WET.GRIP : 1;
      car.brakeK = wet ? WET.BRAKE : 1;
      car.derive();
      t.nearest(car.x, car.y, -1, car.near);
      return brakeCue(car, t);
    };
    const dry = at(60, 640, false);
    assert.ok(dry && dry.dist > 0 && dry.dist < 600, `in front of the corner (${dry && dry.dist})`);
    const wet = at(60, 640, true);
    assert.ok(wet && wet.dist < dry.dist, 'brake sooner in the rain');
    assert.equal(at(60, 100, false), null, 'slow: nothing to show');
  });
}
// ---------------------------------------------------------------------------
console.log('Corner names and quick chat');
{
  await test('every circuit names its main corners, in lap order, each on its own bend', () => {
    for (const def of TRACKS) {
      const t = new Track(def.id);
      assert.ok(t.cornerNames.length >= 4, `${def.name}: ${t.cornerNames.length} names`);
      const names = new Set(t.cornerNames.map((k) => k.name));
      assert.equal(names.size, t.cornerNames.length, `${def.name}: no name twice`);
      for (let i = 1; i < t.cornerNames.length; i++) assert.ok(t.cornerNames[i].s - t.cornerNames[i - 1].s > 150, `${def.name}: ${t.cornerNames[i].name} too close to the one before`);
      // Each name sits on a bend (curvature there), not on a straight.
      for (const k of t.cornerNames) assert.ok(Math.abs(t.curv[k.idx]) > 0, `${def.name}: ${k.name} on a bend`);
    }
    const t = new Track('belgium');
    const k = t.cornerNames.find((c) => c.name === 'Eau Rouge');
    assert.equal(t.nextCorner(k.s - 300, 900).name, 'Eau Rouge', 'shown on the way up to it');
    assert.equal(t.nextCorner(k.s + 100, 900).name, 'Raidillon', 'then the next one');
    assert.equal(t.nextCorner(4500, 900), null, 'nothing halfway down the Kemmel straight');
  });
  await test('quick chat: a message reaches the other player with the sender\'s name; spam and unknown messages are dropped', async () => {
    const hubC = new Hub();
    const two = [0, 1].map((i) => makeClient(hubC, i));
    const code = await two[0].room.create({ name: 'Host', color: 'ferrari', design: 'arrow' });
    await run(hubC, two, 300);
    await two[1].room.join(code, { name: 'Guest', color: 'williams', design: 'viper' });
    await run(hubC, two, 1500);
    const got = [[], []];
    two.forEach((k, i) => k.room.on('chat', (m) => got[i].push(m)));
    assert.equal(two[0].room.chat('gg'), true);
    assert.equal(two[0].room.chat('gl'), false, 'too soon after the last one');
    assert.equal(two[0].room.chat('not-a-message'), false);
    two[1].room.send('chat', { c: 'hacked text' });
    await run(hubC, two, 400);
    assert.deepEqual(got[1].map((m) => [m.name, m.text, m.mine]), [['Host', 'GG', false]]);
    assert.deepEqual(got[0].map((m) => [m.text, m.mine]), [['GG', true]], 'the sender sees their own message, and nothing invented');
    await run(hubC, two, 1600);
    assert.equal(two[0].room.chat('again'), true, 'allowed again after a moment');
    await run(hubC, two, 400);
    assert.equal(got[1].at(-1).text, 'Rematch?');
    for (const k of two) k.room.leave();
  });
}
// ---------------------------------------------------------------------------
console.log('Replay');
{
  const { ReplayPlayer, replayWindow, REPLAY } = await import('../src/game/Replay.js');
  await test('replay: a VS AI race is recorded; the last lap plays back where every car really was', () => {
    const t = new Track('suzuka');
    const race = new RaceManager(t);
    let now = 7_000_000;
    race.clock = () => now;
    race.assist = 'full';
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 2, 'suzuka', 'normal', 'medium', 'day');
    // Remember where the cars were at a few moments of the race, to compare.
    const seen = [];
    for (let i = 0; i < 200 * 60 && race.phase !== 'ended'; i++) {
      now += TICK;
      race.input = { throttle: 1, brake: 0, steer: 0 };
      const before = race.recorder.count;
      race.update();
      if (race.recorder.count > before && race.recorder.count % 37 === 0) seen.push({ t: race.recorder.lastT, cars: [...race.entries.values()].map((e) => [e.id, e.car.x, e.car.y]) });
    }
    assert.ok(race.me.finished, 'finished');
    const w = replayWindow(race.me, race.recorder);
    const ct = race.me.tracker.crossTimes;
    assert.equal(w.from, ct.at(-2), 'starts at the line, one lap before the finish');
    assert.equal(w.to, ct.at(-1) + REPLAY.AFTER_MS);
    const clip = race.recorder.clip(w.from, w.to);
    assert.ok(clip && clip.to - clip.from > 20000, 'a whole lap');
    assert.equal(clip.cars.length, 6, 'every car');
    const p = new ReplayPlayer(clip);
    let checked = 0;
    for (const s of seen) {
      if (s.t < clip.from || s.t > clip.to) continue;
      p.seek(s.t);
      for (const [id, x, y] of s.cars) {
        const r = p.cars.find((c) => c.info.id === id);
        assert.ok(Math.hypot(r.car.x - x, r.car.y - y) < 0.5, 'same place');
      }
      checked++;
    }
    assert.ok(checked >= 5, `compared ${checked} moments`);
    // Between two snapshots the cars move smoothly.
    p.seek(clip.from + 1000);
    const a = [p.me.x, p.me.y];
    p.seek(clip.from + 1025);
    assert.ok(Math.hypot(p.me.x - a[0], p.me.y - a[1]) < 25, 'no jumps');
    assert.ok(p.cars.every((c) => c.car !== race.entries.get(c.info.id).car), 'the race cars are left alone');
  });
  await test('replay: only the last couple of minutes are kept, however long the race', () => {
    const t = new Track('monaco');
    const race = new RaceManager(t);
    let now = 8_000_000;
    race.clock = () => now;
    race.assist = 'full';
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 10, 'monaco', 'normal', null, 'day');
    for (let i = 0; i < 260 * 60; i++) {
      now += TICK;
      race.input = { throttle: 1, brake: 0, steer: 0 };
      race.update();
    }
    const sp = race.recorder.span();
    assert.ok(sp.to - sp.from <= REPLAY.KEEP_S * 1000 + 100 && sp.to - sp.from > (REPLAY.KEEP_S - 5) * 1000, `kept ${(sp.to - sp.from) / 1000} s`);
    assert.ok(race.recorder.d.length <= REPLAY.HZ * REPLAY.KEEP_S * 8, 'fixed memory');
  });
}
// ---------------------------------------------------------------------------
console.log('Lap records');
{
  const R = await import('../src/multiplayer/Records.js');
  const memStore = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  };
  await test('records: impossible laps and bad values are refused; names are cleaned', () => {
    const t = new Track('suzuka');
    assert.equal(R.makeRecord({ track: t, name: 'Ann', lapMs: R.minLapMs(t) - 1, weather: 'day', assist: 'off' }), null, 'faster than possible');
    assert.equal(R.makeRecord({ track: t, name: 'Ann', lapMs: 700000, weather: 'day', assist: 'off' }), null, 'too slow');
    assert.equal(R.makeRecord({ track: t, name: 'Ann', lapMs: null, weather: 'day', assist: 'off' }), null, 'no lap');
    const r = R.makeRecord({ track: t, name: '  <b>Ann</b>  ', lapMs: 26431.7, weather: 'snow', assist: 'cheat' });
    assert.deepEqual(r, { track: 'suzuka', name: 'bAnn/b', lap_ms: 26432, weather: 'day', assist: 'off' });
  });
  await test('records: this browser keeps the ten best laps per circuit, quickest first', () => {
    const t = new Track('italy');
    const st = memStore();
    const places = [];
    for (let i = 0; i < 14; i++) places.push(R.saveLocal(R.makeRecord({ track: t, name: 'Me', lapMs: 30000 - i * 100, weather: 'day', assist: 'off' }), st, 1000 + i));
    assert.equal(places.at(-1), 1, 'each faster lap is the new best');
    const board = R.localBoard('italy', st);
    assert.equal(board.length, 10);
    assert.ok(board.every((b, i) => i === 0 || b.lap_ms >= board[i - 1].lap_ms), 'sorted');
    assert.equal(R.saveLocal(R.makeRecord({ track: t, name: 'Me', lapMs: 40000, weather: 'day', assist: 'off' }), st, 99), 0, 'a slow lap is not kept');
    assert.deepEqual(R.localBoard('monaco', st), []);
  });
  await test('records: the online board shows each driver once with their best lap; a missing table is reported', async () => {
    const rows = [
      { name: 'Ann', lap_ms: 27000 },
      { name: 'Bob', lap_ms: 26500 },
      { name: 'ann', lap_ms: 26000 },
      { name: 'Cy', lap_ms: 28000 },
    ];
    assert.deepEqual(R.bestPerDriver(rows).map((r) => [r.name, r.lap_ms]), [['ann', 26000], ['Bob', 26500], ['Cy', 28000]]);
    // A stand-in for the Supabase client: records the query, answers with rows or an error.
    const fake = (answer) => {
      const calls = [];
      const q = { eq: (...a) => (calls.push(['eq', ...a]), q), neq: (...a) => (calls.push(['neq', ...a]), q), order: () => q, limit: async () => answer, select: () => q, insert: async (rec) => (calls.push(['insert', rec]), answer) };
      return { calls, from: (tb) => (calls.push(['from', tb]), q) };
    };
    const ok = fake({ data: rows, error: null });
    assert.deepEqual((await R.fetchBoard(ok, 'suzuka', true)).rows.length, 3);
    assert.deepEqual(ok.calls.slice(0, 3), [['from', 'lap_records'], ['eq', 'track', 'suzuka'], ['eq', 'weather', 'rain']]);
    const missing = fake({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.lap_records' in the schema cache" } });
    assert.deepEqual(await R.fetchBoard(missing, 'suzuka'), { error: 'missing' });
    assert.equal(await R.sendRecord(missing, { track: 'suzuka' }), 'failed');
    assert.deepEqual(await R.fetchBoard(null, 'suzuka'), { error: 'offline' });
    const ins = fake({ error: null });
    assert.equal(await R.sendRecord(ins, { track: 'suzuka', lap_ms: 26000 }), 'stored');
    assert.deepEqual(ins.calls.at(-1), ['insert', { track: 'suzuka', lap_ms: 26000 }]);
    // With a path: to the Edge Function. Not deployed (404): straight into the table instead.
    const withFn = (status) => {
      const f = fake({ error: null });
      f.functions = {
        invoke: async (name, o) => {
          f.calls.push(['invoke', name, Object.keys(o.body).sort().join(',')]);
          if (!status) return { data: { ok: true }, error: null };
          return { data: null, error: { context: { status, json: async () => ({ reason: 'the car jumps' }) } } };
        },
      };
      return f;
    };
    const rec = { track: 'suzuka', lap_ms: 26000 };
    const a = withFn(0);
    assert.equal(await R.sendRecord(a, rec, [0, 1, 2]), 'stored');
    assert.deepEqual(a.calls, [['invoke', 'submit-lap', 'lap_ms,trace,track']], 'checked, not inserted by the browser');
    const b = withFn(404);
    assert.equal(await R.sendRecord(b, rec, [0, 1, 2]), 'stored');
    assert.deepEqual(b.calls.at(-1), ['insert', rec], 'no function yet: the table');
    const c = withFn(422);
    assert.equal(await R.sendRecord(c, rec, [0, 1, 2]), 'refused');
    assert.ok(!c.calls.some((x) => x[0] === 'insert'), 'a refused lap is not slipped into the table');
  });
  await test('records: best laps the leaderboard missed are sent later from their ghosts, once, and stop at the hourly limit', async () => {
    const mem = () => {
      const m = new Map();
      return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
    };
    const ghost = (track, weather, lapMs) => ({ v: 1, track, weather, lapMs, f: [0, 1, 2, 0, 0, 0, 100, 5, 6, 0, 0, 10] });
    // A fake Supabase: `online` laps are on the board, `answers` are the function's replies in turn.
    const board = (online, answers) => {
      const calls = [];
      let w = {};
      const q = {
        select: () => ((w = {}), q),
        eq: (k, v) => ((w[k] = v), q),
        lte: (k, v) => ((w.max = v), q),
        limit: async () => ({ data: online.filter((r) => r.track === w.track && r.name === w.name && r.weather === w.weather && r.lap_ms <= w.max), error: null }),
      };
      return {
        calls,
        from: () => q,
        functions: {
          invoke: async (name, o) => {
            calls.push([o.body.track, o.body.weather, o.body.lap_ms, o.body.assist, o.body.trace.length > 0]);
            const st = answers.shift() || 0;
            return st ? { data: null, error: { context: { status: st, json: async () => ({ reason: 'x' }) } } } : { data: { ok: true }, error: null };
          },
        },
      };
    };
    const store = mem();
    R.saveLocal({ track: 'usa', name: 'Ana', lap_ms: 25474, weather: 'day', assist: 'brake' }, store);
    const ghosts = [ghost('usa', 'day', 25474), ghost('suzuka', 'day', 24201), ghost('miami', 'rain', 30000)];
    const online = [{ track: 'suzuka', name: 'Ana', weather: 'day', lap_ms: 24201 }];
    const sb = board(online, [0, 0]);
    assert.deepEqual(await R.catchUpBests(sb, 'Ana', ghosts, store), { sent: 2, stop: null });
    assert.deepEqual(sb.calls, [['usa', 'day', 25474, 'brake', true], ['miami', 'rain', 30000, 'off', true]], 'only the missing ones, with the assist of the lap');
    const again = board([], []);
    assert.deepEqual(await R.catchUpBests(again, 'Ana', ghosts, store), { sent: 0, stop: null });
    assert.equal(again.calls.length, 0, 'nothing is sent twice');
    const busy = board([], [429]);
    assert.deepEqual(await R.catchUpBests(busy, 'Bo', ghosts, mem()), { sent: 0, stop: 'busy' });
    assert.equal(busy.calls.length, 1, 'stops at the hourly limit, for another time');
    const sbBusy = board([], [429]);
    assert.equal(await R.sendRecord(sbBusy, { track: 'usa', lap_ms: 25474 }, [0, 1, 2]), 'busy');
    assert.deepEqual(await R.catchUpBests(null, 'Ana', ghosts, store), { sent: 0, stop: null });
  });
  await test('records: every circuit id fits the table\'s format, and a real lap passes the speed check', () => {
    for (const def of TRACKS) {
      assert.match(def.id, /^[a-z]{3,16}$/);
      const t = new Track(def.id);
      assert.ok(R.minLapMs(t) > 10000, `${def.name}: the quickest possible lap is above the table's 10 s floor`);
    }
  });
}
// ---------------------------------------------------------------------------
console.log('Rejoining a race');
{
  // Three drivers in a room; a race at Suzuka.
  const setup = async (laps = 3) => {
    const h = new Hub();
    const cs = [0, 1, 2].map((i) => makeClient(h, i));
    track.load('suzuka');
    const code = await cs[0].room.create({ name: 'Host', color: 'ferrari', design: 'arrow' });
    await run(h, cs, 300);
    for (const c of cs.slice(1)) await c.room.join(code, { name: c.name, color: COLOR_IDS[c.i + 3], design: 'arrow' });
    await run(h, cs, 1500);
    cs[0].race.hostStart(cs[0].room.players, laps, 'suzuka', 'normal', 'day');
    return { h, cs, code };
  };
  await test('rejoin: a driver who drops out mid-race comes back with the same id, carries on from where they were, and finishes', async () => {
    const { h, cs, code } = await setup(3);
    await run(h, cs, 4500 + 40000); // countdown, then a good part of the race
    const gone = cs[2];
    const id = gone.room.id;
    const laps = gone.race.me.tracker.crossings;
    const where = { x: gone.race.me.car.x, y: gone.race.me.car.y };
    assert.ok(laps >= 2, `well into the race (${laps} crossings)`);
    // The page reloads: the connection goes (no goodbye), and a new page comes back 4 s later.
    gone.room.leave();
    const rest = cs.slice(0, 2);
    await run(h, rest, 4000);
    for (const c of rest) assert.equal(c.race.entries.get(id).dnf, false, 'not retired yet');
    const back = makeClient(h, 2);
    back.room = new RoomManager(() => h.transport(), id);
    back.room.clock = () => T;
    back.race.detachRoom();
    back.race.attachRoom(back.room);
    let rejoined = 0;
    back.race.on('rejoined', () => rejoined++);
    await back.room.join(code, { name: gone.name, color: 'mclaren', design: 'arrow' }, { rejoin: true, wait: async () => {} });
    back.race.askResume();
    const all = [...rest, back];
    await run(h, all, 3000, () => back.race.active);
    assert.ok(back.race.active, 'racing again');
    assert.equal(rejoined, 1);
    assert.equal(back.race.raceId, cs[0].race.raceId, 'the same race');
    assert.equal(back.race.me.tracker.crossings, laps, 'the laps already done are kept');
    assert.ok(Math.hypot(back.race.me.car.x - where.x, back.race.me.car.y - where.y) < 220, 'the car stands where it was last seen');
    await run(h, all, 120000, () => all.every((c) => c.results));
    for (const c of all) {
      const row = c.results.find((r) => r.id === id);
      assert.ok(row && row.finished && !row.dnf, `${c.name}: the driver who came back is classified as a finisher`);
    }
    for (const c of all) c.room.leave();
  });
  await test('rejoin: leaving on purpose retires the driver at once; dropping out for good retires them after the grace time', async () => {
    const { h, cs } = await setup(3);
    await run(h, cs, 4500 + 8000);
    const quitter = cs[1];
    const qid = quitter.room.id;
    quitter.race.sayBye();
    quitter.room.leave();
    const rest = [cs[0], cs[2]];
    await run(h, rest, 600);
    for (const c of rest) assert.equal(c.race.entries.get(qid).dnf, true, 'retired straight away');
    const dropped = cs[2];
    const did = dropped.room.id;
    dropped.room.leave();
    await run(h, [cs[0]], RACE.DC_GRACE_MS - 3000);
    assert.equal(cs[0].race.entries.get(did).dnf, false, 'still waiting for them');
    await run(h, [cs[0]], 4000);
    assert.equal(cs[0].race.entries.get(did).dnf, true, 'retired after the grace time');
    cs[0].room.leave();
  });
  await test('rejoin: nobody else can take over a car, and a resume for someone else is ignored', async () => {
    const { h, cs } = await setup(2);
    await run(h, cs, 4500 + 5000);
    const stranger = makeClient(h, 3);
    await stranger.room.join(cs[0].room.code, { name: 'Late', color: 'haas', design: 'arrow' });
    stranger.race.askResume();
    await run(h, [...cs, stranger], 5000);
    assert.equal(stranger.race.active, false, 'not on the grid: no race to resume');
    // A resume addressed to another player does nothing.
    stranger.race._onResume({ to: 'someone-else', start: cs[0].race.startMsg, now: T }, cs[0].room.id);
    assert.equal(stranger.race.active, false);
    for (const c of [...cs, stranger]) c.room.leave();
  });
}
// ---------------------------------------------------------------------------
console.log('Qualifying and the practice ghost');
{
  const { qualiLap } = await import('../src/multiplayer/RaceManager.js');
  const G = await import('../src/game/Ghost.js');
  await test('qualifying: an out lap and two timed laps, the grid in lap-time order, and the race starts from it', () => {
    const t = new Track('monaco');
    const race = new RaceManager(t);
    let now = 7_000_000;
    race.clock = () => now;
    let results = null;
    let impacts = 0;
    race.on('end', (r) => (results = r));
    race.on('impact', () => impacts++);
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 5, 'monaco', 'hard', 'hard', 'day', { quali: true });
    assert.equal(race.session, 'quali');
    assert.equal(race.laps, 3, 'three laps');
    assert.equal(race.mode, 'normal', 'no pit stop owed in qualifying');
    const drive = makePitBot(race, t, () => true, 0.9);
    for (let i = 0; i < 400 * 60 && !results; i++) {
      now += TICK;
      race.input = drive();
      race.update();
    }
    assert.ok(results, 'the session ended');
    assert.equal(results.length, 6);
    assert.equal(impacts, 0, 'the cars pass through each other');
    for (const r of results) {
      const e = race.entries.get(r.id);
      const ct = e.tracker.crossTimes;
      if (r.time === null) continue;
      // Only laps 2 and 3 count: the first is from the grid.
      const timed = ct.slice(2).map((x, i) => x - ct[i + 1]);
      assert.equal(r.time, Math.round(Math.min(...timed)), r.name);
      assert.equal(r.time, Math.round(qualiLap(e.tracker)));
    }
    const times = results.filter((r) => r.time !== null).map((r) => r.time);
    assert.ok(times.length >= 5, 'nearly everyone set a time');
    assert.deepEqual(times, times.slice().sort((a, b) => a - b), 'fastest first');
    assert.ok(results.find((r) => r.isMe).time > 0, 'my timed lap is there');
    const grid = race.qualifiedGrid();
    assert.deepEqual(grid.map((g) => g.id), results.map((r) => r.id));
    const names = new Map([...race.entries.values()].map((e) => [e.id, e.car.name]));
    // The race itself: same drivers, pole sitter in slot 0, and the mode asked for.
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'monaco', 'hard', 'hard', 'day', { grid });
    assert.equal(race.session, 'race');
    assert.equal(race.mode, 'hard');
    assert.equal(race.laps, 3);
    for (const e of race.entries.values()) {
      assert.equal(e.slot, grid.findIndex((g) => g.id === e.id), 'grid place');
      assert.equal(e.car.name, names.get(e.id));
      if (!e.isMe) assert.equal(e.ai.cfg.id, 'hard');
    }
    assert.equal(race.qualifiedGrid(), null, 'no grid from a race');
  });
  await test('qualifying waits for a slow driver: it ends when I have done my laps', () => {
    const t = new Track('monaco');
    const race = new RaceManager(t);
    let now = 8_000_000;
    race.clock = () => now;
    let results = null;
    race.on('end', (r) => (results = r));
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'monaco', 'normal', 'pro', 'day', { quali: true });
    const drive = makePitBot(race, t, () => true, 0.6);
    let firstAi = null;
    for (let i = 0; i < 600 * 60 && !results; i++) {
      now += TICK;
      race.input = drive();
      race.update();
      if (firstAi === null && race.firstFinish !== null && !race.me.finished) firstAi = race.raceTime();
    }
    assert.ok(results && race.me.finished, 'I finished my laps');
    assert.ok(firstAi !== null, 'a computer driver finished its laps first');
    console.log(`       (I finished ${((race.me.finishTime - firstAi) / 1000).toFixed(1)} s after the first computer driver)`);
    assert.ok(results.find((r) => r.isMe).time !== null);
  });

  // A practice session to take the ghost from.
  const log = soloRace('monaco', 'normal', 3);
  const race = log.race;
  const tr = log.track;
  const ct = race.me.tracker.crossTimes;
  const memStore = () => {
    const m = new Map();
    return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
  };
  await test('ghost: the best lap is kept compactly and driven again where the car really was', () => {
    assert.ok(ct.length >= 4);
    const from = ct[2];
    const to = ct[3];
    const g = G.makeGhost(race.recorder, tr, from, to, 'day');
    assert.ok(g && G.validGhost(g, 'monaco', 'day'));
    assert.equal(g.lapMs, Math.round(to - from));
    const frames = g.f.length / 6;
    assert.ok(Math.abs(frames - (to - from) / 100) < 4, `about ten positions a second (${frames})`);
    assert.ok(JSON.stringify(g).length < 30000, 'small enough to keep in the browser');
    // Against the recorder: the ghost car is where the real car was, at every moment of the lap.
    const clip = race.recorder.clip(from, to);
    const k = clip.cars.findIndex((c) => c.isMe);
    const p = new G.GhostPlayer(g);
    let worst = 0;
    for (let j = 0; j < clip.t.length; j++) {
      const ms = clip.t[j] - from;
      if (ms < 0 || ms > to - from) continue;
      assert.ok(p.at(ms));
      const o = (j * clip.cars.length + k) * 8;
      worst = Math.max(worst, Math.hypot(p.car.x - clip.d[o], p.car.y - clip.d[o + 1]));
    }
    assert.ok(worst < 16, `within 2 m of the real car (worst ${(worst / 8).toFixed(2)} m)`);
    assert.equal(p.at(to - from + 1000), false, 'gone after its lap');
    // Its own lap against itself is level all the way round.
    let off = 0;
    for (let j = 0; j < frames; j++) off = Math.max(off, Math.abs(p.timeAt(g.f[j * 6 + 5]) - g.f[j * 6]));
    assert.ok(off < 120, `gap to itself under 0.12 s (${off.toFixed(0)} ms)`);
    assert.ok(Math.abs(p.timeAt(tr.length) - g.lapMs) < 1, 'the full lap is its lap time');
  });
  await test('ghost: a faster lap replaces it, a slower one does not; damaged or foreign ghosts are not used', () => {
    const st = memStore();
    const laps = [1, 2, 3].map((i) => G.makeGhost(race.recorder, tr, ct[i - 1], ct[i], 'day')).filter(Boolean);
    assert.equal(laps.length, 3);
    const byTime = laps.slice().sort((a, b) => a.lapMs - b.lapMs);
    assert.ok(G.saveGhost(byTime[2], st));
    assert.ok(G.saveGhost(byTime[0], st), 'faster: kept');
    assert.equal(G.saveGhost(byTime[1], st), false, 'slower: not kept');
    assert.equal(G.loadGhost('monaco', 'day', st).lapMs, byTime[0].lapMs);
    assert.equal(G.loadGhost('monaco', 'rain', st), null, 'each condition has its own');
    assert.equal(G.loadGhost('suzuka', 'day', st), null);
    st.setItem(G.GHOST.KEY + 'monaco.day', '{"v":1,"track":"monaco","weather":"day","lapMs":5,"f":[1,2,"x"]}');
    assert.equal(G.loadGhost('monaco', 'day', st), null, 'damaged');
    st.setItem(G.GHOST.KEY + 'monaco.day', 'not json');
    assert.equal(G.loadGhost('monaco', 'day', st), null);
    // Storage full: the other ghosts make room.
    const full = memStore();
    full.setItem(G.GHOST.KEY + 'spa.day', 'x');
    const set = full.setItem;
    let fail = true;
    full.setItem = (k2, v) => {
      if (fail && k2.endsWith('monaco.day')) {
        fail = false;
        throw new Error('QuotaExceededError');
      }
      set(k2, v);
    };
    assert.ok(G.saveGhost(byTime[0], full));
    assert.equal(full.getItem(G.GHOST.KEY + 'spa.day'), null);
    assert.ok(G.loadGhost('monaco', 'day', full));
  });
}

console.log('Changing conditions');
{
  const { rainStart } = await import('../src/multiplayer/RaceManager.js');
  const { RAIN, WET } = await import('../src/utils/Constants.js');
  await test('changing conditions: the rain point is sent with the start, so every driver gets wet at the same moment', () => {
    const a = new RaceManager(new Track('suzuka'));
    a.clock = () => 1;
    a.startSolo({ name: 'A', color: 'teal', design: 'arrow' }, 5, 'monaco', 'normal', null, 'changing');
    const share = a.startMsg.rain;
    assert.ok(share >= RAIN.FROM && share <= RAIN.TO, `share ${share}`);
    assert.equal(a.rainAt, rainStart(share, 5, a.track.length), 'worked out on the circuit of the race (Monaco, not the one loaded before)');
    assert.equal(a.track.id, 'monaco');
    const b = new RaceManager(new Track('spa'));
    b.clock = () => 1;
    b._begin(a.startMsg, 5000, 'solo');
    assert.equal(b.rainAt, a.rainAt, 'same moment on another machine');
    assert.equal(b.wetness, 0, 'dry at the start');
    for (const w of ['day', 'night', 'rain']) {
      a.startSolo({ name: 'A', color: 'teal', design: 'arrow' }, 3, 'monaco', 'normal', null, w);
      assert.equal(a.rainAt, null, w);
      assert.equal(a.startMsg.rain, undefined);
    }
  });
  await test('changing conditions: dry, then the grip and brakes fall over 20 s; the rain comes mid-race and everyone finishes', () => {
    const t = new Track('monaco');
    const race = new RaceManager(t);
    let now = 9_000_000;
    race.clock = () => now;
    let results = null;
    let rains = 0;
    race.on('end', (r) => (results = r));
    race.on('rain', () => rains++);
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 3, 'monaco', 'normal', 'hard', 'changing');
    const drive = makePitBot(race, t, () => true, 0.9);
    const seen = [];
    let lastGrip = 1;
    let planWet = 0;
    for (let i = 0; i < 500 * 60 && !results; i++) {
      now += TICK;
      race.input = drive();
      race.update();
      if (race.phase !== 'racing') continue;
      const g = race.me.car.latK;
      assert.ok(g <= lastGrip + 1e-9, 'grip only falls');
      lastGrip = g;
      const st = race.simT;
      if (st < race.rainAt) assert.equal(g, 1);
      if (st > race.rainAt + RAIN.RAMP_MS + 50) assert.ok(Math.abs(g - WET.GRIP) < 1e-9);
      if (Math.abs(st - (race.rainAt + RAIN.RAMP_MS / 2)) < 10) seen.push(g);
      for (const e of race.entries.values()) if (e.ai && race.wetness >= 0.5) planWet += e.ai.cfg === e.ai.wet ? 1 : -1000;
    }
    assert.ok(results, 'the race ended');
    assert.equal(rains, 1, 'one rain message');
    assert.ok(seen.length && Math.abs(seen[0] - (1 + WET.GRIP) / 2) < 0.01, 'halfway wet halfway through');
    assert.ok(planWet > 0, 'computer drivers plan for the wet once it is wetter than dry');
    const ai = [...race.entries.values()].filter((e) => e.ai);
    for (const e of ai) assert.equal(e.car.latK, (e.ai.dry.lat || 1) * WET.GRIP, 'their own grip, cut for the rain');
    assert.ok(results.filter((r) => r.finished).length === 6, 'all six finish');
    const end = race.me.finishTime;
    console.log(`       (rain at ${(race.rainAt / 1000).toFixed(1)} s of a ${(end / 1000).toFixed(1)} s race)`);
    assert.ok(race.rainAt > end * 0.15 && race.rainAt < end * 0.8, 'the rain arrives during the race');
    assert.equal(race.sky, 'rain');
    assert.equal(race.lapWeather, 'rain');
  });
}

console.log('Season');
{
  const S = await import('../src/multiplayer/Season.js');
  const me = { name: 'Me', color: 'teal', design: 'arrow' };
  const memStore = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  await test('season: the 2026 calendar in order, night races under lights, and a forecast for every round', () => {
    const s = S.newSeason(me, { ai: 'hard', laps: 3, mode: 'hard', quali: true });
    assert.equal(s.rounds.length, 22);
    assert.equal(s.rounds[0], 'australia');
    assert.equal(s.rounds.at(-1), 'abudhabi');
    assert.ok(!s.rounds.includes('sepang') && !s.rounds.includes('nurburgring'));
    s.rounds.forEach((id, i) => assert.equal(s.weather[i] === 'night', S.SEASON.NIGHT.includes(id), id));
    assert.ok(s.weather.every((w) => ['day', 'night', 'rain', 'changing'].includes(w)));
    assert.equal(s.drivers.length, 6);
    assert.equal(new Set(s.drivers.map((d) => d.color)).size, 6, 'six colours');
    assert.equal(s.drivers[0].id, 'solo');
    assert.ok(S.validSeason(s));
    const short = S.calendar('short');
    assert.equal(short.length, 8);
    assert.equal(short[0], 'australia');
    assert.equal(short.at(-1), 'abudhabi');
    assert.equal(new Set(short).size, 8, 'no circuit twice');
    // Rough share of wet races over many seasons.
    let wet = 0;
    let n = 0;
    for (let k = 0; k < 200; k++) for (const w of S.forecast(S.calendar())) if (w !== 'night') (n++, (wet += w !== 'day'));
    assert.ok(wet / n > 0.22 && wet / n < 0.38, `about 30% of day races are wet or changing (${((wet / n) * 100).toFixed(0)}%)`);
  });
  await test('season: points 25-18-15-12-10-8, ties broken on wins, and a race counts once per round', () => {
    let s = S.newSeason(me, { ai: 'easy', laps: 1, length: 'short' });
    const ids = s.drivers.map((d) => d.id); // solo, ai1..ai5
    const race = (order) => order.map((id) => ({ id }));
    s = S.addResult(s, race(['ai1', 'solo', 'ai2', 'ai3', 'ai4', 'ai5']));
    s = S.addResult(s, race(['solo', 'ai1', 'ai3', 'ai2', 'ai5', 'ai4']));
    let t = S.standings(s);
    // 25 + 18 each for me and ai1, with one win and one second place each.
    assert.equal(t[0].points, 43);
    assert.equal(t[1].points, 43);
    s = S.addResult(s, race(['solo', 'ai2', 'ai1', 'ai3', 'ai4', 'ai5']));
    t = S.standings(s);
    assert.equal(t[0].id, 'solo');
    assert.equal(t[0].points, 68);
    assert.equal(t[0].wins, 2);
    assert.equal(t[0].podiums, 3);
    assert.equal(t[1].id, 'ai1');
    assert.equal(t[1].points, 58);
    assert.equal(t.reduce((a, r) => a + r.points, 0), 3 * 88, 'every race gives 88 points');
    // Tie on points: the driver with more wins is ahead.
    let u = S.newSeason(me, { length: 'short' });
    u = S.addResult(u, race(['ai1', 'ai5', 'ai4', 'ai3', 'ai2', 'solo'])); // ai1 25, solo 8
    u = S.addResult(u, race(['ai2', 'ai1', 'ai4', 'ai3', 'solo', 'ai5'])); // ai2 25+10=35... ai1 43
    u = S.addResult(u, race(['ai2', 'ai3', 'ai4', 'ai5', 'ai1', 'solo'])); // ai2 60, ai1 53
    const tt = S.standings(u);
    assert.deepEqual(tt.slice(0, 2).map((r) => r.id), ['ai2', 'ai1']);
    // Bad tables do not count; a finished season takes no more.
    assert.equal(S.addResult(s, race(['solo', 'ai1'])), s, 'not the whole field');
    assert.equal(S.addResult(s, race(['solo', 'solo', 'ai2', 'ai3', 'ai4', 'ai5'])), s, 'a driver twice');
    assert.equal(S.addResult(s, race(['x', 'ai1', 'ai2', 'ai3', 'ai4', 'ai5'])), s, 'a stranger');
    assert.equal(S.nextRound(s), 3);
    while (!S.seasonOver(s)) s = S.addResult(s, race(ids));
    assert.equal(s.results.length, 8);
    assert.equal(S.addResult(s, race(ids)), s);
    assert.equal(S.nextRound(s), null);
  });
  await test('season: kept in the browser; damaged data is not used', () => {
    const st = memStore();
    assert.equal(S.loadSeason(st), null);
    const s = S.addResult(S.newSeason(me, {}), ['solo', 'ai1', 'ai2', 'ai3', 'ai4', 'ai5'].map((id) => ({ id })));
    assert.ok(S.saveSeason(s, st));
    assert.deepEqual(S.loadSeason(st), s);
    S.saveSeason(null, st);
    assert.equal(S.loadSeason(st), null, 'abandoned');
    st.setItem(S.SEASON.KEY, JSON.stringify({ ...s, rounds: ['nowhere'] }));
    assert.equal(S.loadSeason(st), null);
    st.setItem(S.SEASON.KEY, JSON.stringify({ ...s, laps: 99 }));
    assert.equal(S.loadSeason(st), null);
    st.setItem(S.SEASON.KEY, '{oops');
    assert.equal(S.loadSeason(st), null);
  });
  await test('season: a round is raced with the season drivers, and qualifying works with them', () => {
    const s = S.newSeason(me, { ai: 'expert', laps: 2, mode: 'hard', quali: true });
    const race = new RaceManager(new Track('suzuka'));
    race.clock = () => 1;
    race.startSolo(me, s.laps, s.rounds[0], s.mode, s.ai, s.weather[0], { grid: s.drivers, quali: true });
    assert.equal(race.session, 'quali');
    assert.equal(race.track.id, 'australia');
    for (const d of s.drivers) {
      const e = race.entries.get(d.id);
      assert.ok(e, d.id);
      assert.equal(e.car.color, d.color);
      if (d.id !== 'solo') assert.equal(e.car.name, d.name);
      if (d.id !== 'solo') assert.equal(e.ai.cfg.id, 'expert');
    }
  });
}

console.log('Harder-to-cheat leaderboard');
{
  const fs = await import('node:fs');
  await test('leaderboard check: the track file sent to Supabase matches the circuits in the game', () => {
    const file = JSON.parse(fs.readFileSync(new URL('../supabase/functions/submit-lap/tracks.json', import.meta.url), 'utf8'));
    assert.deepEqual(file, allTracks(), 'run npm run export-tracks after changing a circuit');
  });
  await test('leaderboard check: made-up and doctored laps are refused', () => {
    const lap = lapsChecked.find((l) => l.id === 'monaco') || lapsChecked[0];
    const base = { track: lap.id, name: 'Cheat', lap_ms: lap.ms, weather: 'day', assist: 'off', trace: lap.trace };
    const check = (o) => checkLap({ ...base, ...o }, lap.data);
    assert.ok(check({}).ok, 'the real lap');
    assert.equal(check({}).row.name, 'Cheat');
    const f = lap.trace;
    const n = f.length / 3;
    const why = (o) => check(o).reason;
    // A quicker time on the real path: the path no longer matches the time.
    assert.equal(why({ lap_ms: lap.ms - 2000 }), 'path does not match the lap time');
    // The same path squeezed into less time: through the corners faster than the grip allows.
    const fast = f.map((v, i) => (i % 3 === 0 ? v * 0.75 : v));
    assert.equal(why({ trace: fast, lap_ms: Math.round(fast.at(-3)) }), 'corners faster than the car can');
    // A teleport: four seconds of the lap skipped while the clock runs on.
    const k = Math.floor(n / 2);
    const jump = [];
    for (let i = 0; i < n - 40; i++) jump.push(f[i * 3], f[(i < k ? i : i + 40) * 3 + 1], f[(i < k ? i : i + 40) * 3 + 2]);
    assert.equal(why({ trace: jump, lap_ms: Math.round(jump.at(-3)) }), 'the car jumps');
    // A shortcut: half the points left out (the gap is covered by a jump).
    const cut = [...f.slice(0, Math.floor(n * 0.3) * 3), ...f.slice(Math.floor(n * 0.6) * 3)].map((v, i, arr) => v);
    for (let i = Math.floor(n * 0.3) * 3; i < cut.length; i += 3) cut[i] -= f[Math.floor(n * 0.6) * 3] - f[Math.floor(n * 0.3) * 3 - 3] - 100;
    assert.ok(!check({ trace: cut, lap_ms: Math.round(cut.at(-3)) }).ok, 'shortcut refused');
    // Driving off through the scenery: points moved far outside the barriers.
    const off = f.slice();
    for (let i = Math.floor(n * 0.4); i < Math.floor(n * 0.5); i++) off[i * 3 + 1] += 900;
    assert.ok(!check({ trace: off }).ok, 'off the circuit refused');
    // Backwards round the lap.
    const back = [];
    for (let i = n - 1; i >= 0; i--) back.push(f[(n - 1) * 3] - f[i * 3], f[i * 3 + 1], f[i * 3 + 2]);
    assert.equal(why({ trace: back }), 'path does not go round the circuit in order');
    // Not from the line; no path; junk in it; time going backwards.
    assert.equal(why({ trace: f.map((v, i) => (i % 3 === 1 ? v + 2000 : v)) }), 'path does not start and end at the line');
    assert.equal(why({ trace: undefined }), 'no path');
    assert.equal(why({ trace: [...f.slice(0, -1), 'x'] }), 'bad path');
    const rev = f.slice();
    rev[30] = rev[27] - 5;
    assert.equal(why({ trace: rev }), 'gap in the path');
    // Fields: circuit, name, time, conditions.
    assert.equal(why({ track: 'nowhere' }), 'unknown circuit');
    assert.equal(why({ track: '__proto__' }), 'unknown circuit');
    assert.equal(why({ name: ' <> ' }), 'no name');
    assert.equal(check({ name: '  Max   <b>V</b>  ' }).row.name, 'Max bV/b');
    assert.equal(why({ lap_ms: 1000 }), 'faster than the car can go');
    assert.equal(why({ lap_ms: 33000.5 }), 'bad lap time');
    assert.equal(why({ weather: 'changing' }), 'bad conditions');
    assert.equal(why({ assist: 'auto' }), 'bad conditions');
    assert.equal(checkLap(null, lap.data).reason, 'no lap');
  });
}

console.log('Key bindings');
{
  const K = await import('../src/game/Keys.js');
  await test('keys: defaults; a key does one thing only; an action is never left without a key', () => {
    const d = K.normalizeKeys(undefined);
    assert.deepEqual(d.up, ['KeyW', 'ArrowUp']);
    assert.equal(K.keyMap(d).Space, 'handbrake');
    // Put W on boost: it leaves Accelerate, which keeps its arrow key.
    const k1 = K.assignKey(d, 'boost', 0, 'KeyW');
    assert.equal(K.keyMap(k1).KeyW, 'boost');
    assert.deepEqual(k1.up, [null, 'ArrowUp']);
    // Camera has one key; give C to Pause: Camera gets Pause's old key instead of none.
    const k2 = K.assignKey(d, 'pause', 0, 'KeyC');
    assert.equal(k2.pause[0], 'KeyC');
    assert.deepEqual(k2.camera, ['KeyP', null], 'swapped');
    // Every action still has a key and no key is used twice.
    for (const k of [k1, k2]) {
      const all = Object.values(k).flat().filter(Boolean);
      assert.equal(new Set(all).size, all.length);
      for (const id of K.ACTION_IDS) assert.ok(k[id][0] || k[id][1], id);
    }
  });
  await test('keys: reserved keys are refused, and broken saved settings fall back to the defaults', () => {
    const d = K.normalizeKeys({});
    for (const code of ['Escape', 'Tab', 'Digit3', 'F5', 'MetaLeft']) assert.equal(K.assignKey(d, 'up', 0, code), d, code);
    const bad = K.normalizeKeys({ up: ['Escape', 7], down: 'nope', left: ['KeyQ', 'KeyQ'] });
    assert.deepEqual(bad.up, ['KeyW', 'ArrowUp'], 'nothing usable: defaults');
    assert.deepEqual(bad.down, ['KeyS', 'ArrowDown']);
    assert.deepEqual(bad.left, ['KeyQ', null], 'no key twice');
    assert.equal(K.keyName('ArrowLeft'), '←');
    assert.equal(K.keyName('KeyQ'), 'Q');
  });
}
await test('a hard race is at least two laps', () => {
  const t = new Track('suzuka');
  const race = new RaceManager(t);
  race.clock = () => 1;
  race.startSolo({ name: 'Solo', color: 'ferrari', design: 'arrow' }, 1, 'suzuka', 'hard');
  assert.equal(race.laps, 2);
  race.abort();
  race.startSolo({ name: 'Solo', color: 'ferrari', design: 'arrow' }, 1, 'suzuka', 'normal');
  assert.equal(race.laps, 1);
});
await test('the bridge is a smooth ride: no steps in height, gentle gradient', () => {
  const t = new Track('suzuka');
  const near = {};
  const sf = {};
  let prev = null;
  let top = 0;
  let steepest = 0;
  for (let s = 0; s < t.length; s += 2) {
    const q = t.pointAt(s);
    t.nearest(q.x, q.y, q.idx, near);
    t.surfaceAt(near, sf);
    if (prev !== null) assert.ok(Math.abs(sf.z - prev) < 0.6, `height step of ${(sf.z - prev).toFixed(2)} at ${s}`);
    prev = sf.z;
    top = Math.max(top, sf.z);
    steepest = Math.max(steepest, Math.abs(sf.slope));
  }
  assert.ok(top > 60, 'high enough to clear the road below');
  assert.ok(steepest < 0.16, `steepest gradient ${(steepest * 100).toFixed(0)}%`);
});
await test('the new liveries are accepted like any other colour', () => {
  assert.equal(new Car('a', 'A', 'teal', 'arrow').color, 'teal');
  assert.equal(new Car('a', 'A', 'orange', 'viper').color, 'orange');
});

{
  const hub2 = new Hub();
  const three = [0, 1, 2].map((i) => makeClient(hub2, i, [0, 700, -1200][i]));
  await test('hard mode online: the host picks it, everyone pits and finishes with the same result', async () => {
    track.load('suzuka');
    const code2 = await three[0].room.create({ name: 'Arif', color: 'teal', design: 'arrow', mode: 'hard' });
    await run(hub2, three, 300);
    await three[1].room.join(code2, { name: 'Amir', color: 'orange', design: 'viper' });
    await three[2].room.join(code2, { name: 'Danish', color: 'ferrari', design: 'titan' });
    await run(hub2, three, 2500);
    for (const k of three) assert.equal(k.room.mode, 'hard');
    three[1].room.setMode('normal');
    await run(hub2, three, 400);
    for (const k of three) assert.equal(k.room.mode, 'hard', 'only the host can change the mode');
    for (const k of three) k.room.setReady(true);
    await run(hub2, three, 600);
    const host = three[0];
    three[0].room.setLaps(1);
    assert.equal(three[0].room.laps, 3, 'a 1-lap hard race cannot be chosen');
    three[0].room.setLaps(2);
    await run(hub2, three, 400);
    assert.ok(host.race.hostStart(gridCandidates(host.room.players), host.room.laps, host.room.map, host.room.mode));
    const done = await run(hub2, three, 200000, () => three.every((k) => k.results));
    assert.ok(done, 'race ended for everyone');
    for (const k of three) {
      assert.equal(k.race.mode, 'hard');
      assert.equal(k.race.me.pits, 1, `${k.name} made a stop`);
      assert.ok(k.results.every((r) => r.finished), 'all classified');
      assert.deepEqual(k.results.map((r) => r.id), host.results.map((r) => r.id), JSON.stringify(three.map((q) => q.results.map((r) => [r.name, r.time, r.finished]))));
    }
    for (const k of three) for (const e of k.race.entries.values()) if (!e.isMe) assert.ok(e.pitMs >= PIT.SEEN_STOP_MS, `stop of ${e.car.name} was seen (${e.pitMs} ms)`);
  });
  await test('hard mode online: a driver who skips the stop is not classified as a finisher', async () => {
    await run(hub2, three, 1500);
    const host = three[0];
    const cheater = three[2];
    for (const k of three) k.results = null;
    assert.ok(host.race.hostStart(gridCandidates(host.room.players), 1, host.room.map, 'hard'));
    await run(hub2, three, 300);
    cheater.race.mode = 'normal'; // a modified client that ignores the rule
    const honest = three.slice(0, 2);
    const done = await run(hub2, three, 200000, () => honest.every((k) => k.results));
    assert.ok(done);
    assert.equal(cheater.race.me.pits, 0);
    assert.ok(cheater.race.me.finished, 'the cheater thinks it finished');
    for (const k of honest) {
      const row = k.results.find((r) => r.id === cheater.room.id);
      assert.equal(row.finished, false, 'finish without a stop rejected');
      assert.equal(row.pos, 3);
    }
  });
}

console.log('Extreme mode');
{
  await test('laps per mode: 10 to 50 in extreme, the fixed choices otherwise', () => {
    assert.equal(fixLaps(3, 'extreme'), 10);
    assert.equal(fixLaps(27, 'extreme'), 27);
    assert.equal(fixLaps(80, 'extreme'), 50);
    assert.equal(fixLaps(undefined, 'extreme'), 10);
    assert.equal(fixLaps(27, 'normal'), 10);
    assert.equal(fixLaps(1, 'hard'), 2);
    assert.equal(fixLaps(5, 'normal'), 5);
    const t = new Track('suzuka');
    const race = new RaceManager(t);
    race.clock = () => 1;
    race.startSolo({ name: 'S', color: 'teal', design: 'arrow' }, 3, 'suzuka', 'extreme');
    assert.equal(race.mode, 'extreme');
    assert.equal(race.laps, 10, 'a short extreme race is lengthened');
    race.abort();
    race.startSolo({ name: 'S', color: 'teal', design: 'arrow' }, 50, 'suzuka', 'extreme');
    assert.equal(race.laps, 50);
    race.abort();
    race.startSolo({ name: 'S', color: 'teal', design: 'arrow' }, 50, 'suzuka', 'normal');
    assert.equal(race.laps, 10, 'the other modes keep their own choices');
  });

  // One car with the test driver; `wants(race)` says when to come in.
  const extremeRun = (wants, until, maxSeconds) => {
    const t = new Track('suzuka');
    const race = new RaceManager(t);
    let now = 7_000_000;
    race.clock = () => now;
    const log = { race, stops: [], wornTicks: 0, freshTop: 0, finished: null, k: {}, top: {}, ticks: {} };
    race.on('pit', (st) => {
      if (st.phase === 'stopped') {
        log.stops.push(race.me.tracker.crossings);
        race.pitDone();
      }
    });
    race.on('finish', (f) => (log.finished = f));
    race.startSolo({ name: 'S', color: 'teal', design: 'arrow' }, 15, 'suzuka', 'extreme');
    const drive = makePitBot(race, t, wants);
    for (let i = 0; i < maxSeconds * 60 && !until(log); i++) {
      now += TICK;
      race.input = drive();
      race.update();
      const car = race.me.car;
      const ty = race.tyres;
      if (ty.worn && !t.onPitLane(car.near)) {
        log.wornTicks++;
        // Per lap on the worn set: the share of top speed, and the speed reached once it has settled.
        const age = race.tyreAge(race.me);
        log.k[age] = car.tyreK;
        log.ticks[age] = (log.ticks[age] || 0) + 1;
        if (log.ticks[age] > 600) log.top[age] = Math.max(log.top[age] || 0, car.speed);
      } else if (!ty.worn) log.freshTop = Math.max(log.freshTop, car.speed);
    }
    return log;
  };

  await test('extreme: changing tyres every four laps, the car is never slowed and finishes 15 laps on three stops', () => {
    const log = extremeRun((r) => r.tyres.last, (l) => l.finished, 1200);
    assert.ok(log.finished, 'finished');
    assert.deepEqual(log.stops, [4, 8, 12], 'stops on laps 4, 8 and 12');
    assert.equal(log.race.me.pits, 3);
    assert.equal(log.wornTicks, 0, 'never on worn tyres');
    assert.equal(log.race.me.car.tyreK, 1);
  });

  await test('extreme: 90% of top speed on the fifth lap of a set, 85% on the sixth, 80% on the seventh; a stop restores it', () => {
    assert.deepEqual([0, 3, 4, 5, 6, 7, 19, 20, 21, 60].map((a) => Math.round(tyreSpeed(a) * 100)), [100, 100, 90, 85, 80, 75, 15, 10, 10, 10]);
    const log = extremeRun((r) => r.me.tracker.crossings === 7, (l) => l.stops.length && l.race.pit.phase === 'none' && l.race.me.tracker.crossings >= 9, 900);
    assert.deepEqual(log.stops, [7]);
    assert.deepEqual(Object.entries(log.k).map(([a, k]) => a + ':' + Math.round(k * 100)), ['4:90', '5:85', '6:80'], 'laps 5, 6 and 7 on the set');
    for (const [age, share] of [[4, 0.9], [5, 0.85], [6, 0.8]]) {
      assert.ok(log.top[age] <= PHYS.VTOP_BOOST * share + 2, `lap ${age + 1}: top speed ${log.top[age].toFixed(0)}`);
      assert.ok(log.top[age] > PHYS.VTOP * share - 30, `lap ${age + 1}: still reaches ${log.top[age].toFixed(0)}`);
    }
    assert.ok(log.top[4] > log.top[5] && log.top[5] > log.top[6], 'slower every lap');
    assert.equal(log.race.me.car.tyreK, 1, 'full speed again');
    assert.equal(log.race.tyres.worn, false);
    assert.ok(log.race.me.car.speed > 300, `back up to speed (${log.race.me.car.speed.toFixed(0)})`);
  });

  await test('F1 Driver at Sepang, in clean air: every lap between 30 and 33 seconds, never off the road, no mistakes', () => {
    const t = new Track('sepang');
    const race = new RaceManager(t);
    let now = 3_000_000;
    race.clock = () => now;
    race.contact = false; // pace on an empty track: no traffic
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 5, 'sepang', 'normal', 'pro');
    const ais = [...race.entries.values()].filter((e) => e.ai);
    let grass = 0;
    for (let i = 0; i < 400 * 60 && !ais.every((e) => e.finished); i++) {
      now += TICK;
      race.update();
      for (const e of ais) if (e.car.offTrack && !e.finished) grass++;
    }
    assert.ok(ais.every((e) => e.finished));
    assert.equal(grass, 0, 'no wheel on the grass');
    for (const e of ais) {
      assert.equal(e.ai.mistakes, 0);
      const ct = e.tracker.crossTimes;
      const flying = [];
      for (let k = 2; k < ct.length; k++) flying.push((ct[k] - ct[k - 1]) / 1000);
      const avg = flying.reduce((a, b) => a + b, 0) / flying.length;
      assert.ok(avg >= 30 && avg <= 33, `${e.car.name} averages ${avg.toFixed(2)} s`);
      assert.ok(flying.every((l) => l >= 30 && l <= 33), `${e.car.name} laps ${flying.map((l) => l.toFixed(1)).join(' ')}`);
    }
  });
  await test('F1 Driver at Suzuka, in clean air: every lap between 25.6 and 27 seconds, never off the road, no mistakes', () => {
    const t = new Track('suzuka');
    const race = new RaceManager(t);
    let now = 3_500_000;
    race.clock = () => now;
    race.contact = false; // pace on an empty track: no traffic
    race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 5, 'suzuka', 'normal', 'pro');
    const ais = [...race.entries.values()].filter((e) => e.ai);
    let grass = 0;
    for (let i = 0; i < 400 * 60 && !ais.every((e) => e.finished); i++) {
      now += TICK;
      race.update();
      for (const e of ais) if (e.car.offTrack && !e.finished) grass++;
    }
    assert.ok(ais.every((e) => e.finished));
    assert.equal(grass, 0, 'no wheel on the grass');
    for (const e of ais) {
      assert.equal(e.ai.mistakes, 0);
      const ct = e.tracker.crossTimes;
      const flying = [];
      for (let k = 2; k < ct.length; k++) flying.push((ct[k] - ct[k - 1]) / 1000);
      const avg = flying.reduce((a, b) => a + b, 0) / flying.length;
      assert.ok(avg >= 25.6 && avg <= 27, `${e.car.name} averages ${avg.toFixed(2)} s`);
      assert.ok(flying.every((l) => l >= 25.6 && l <= 27), `${e.car.name} laps ${flying.map((l) => l.toFixed(1)).join(' ')}`);
    }
  });
  await test('extreme: every pit lane visit is a stop, also on fresh tyres', () => {
    const log = extremeRun((r) => r.me.tracker.crossings >= 1 && r.me.tracker.crossings <= 2, (l) => l.race.me.tracker.crossings >= 4, 400);
    assert.deepEqual(log.stops, [1, 2]);
  });

  for (const level of ['easy', 'pro']) {
    await test(`extreme VS AI (${level}): the computer drivers change tyres in time and finish 15 laps`, () => {
      const t = new Track('suzuka');
      const race = new RaceManager(t);
      let now = 9_000_000;
      race.clock = () => now;
      race.startSolo({ name: 'Me', color: 'teal', design: 'arrow' }, 15, 'suzuka', 'extreme', level);
      const ais = [...race.entries.values()].filter((e) => e.ai);
      let worn = 0;
      for (let i = 0; i < 1500 * 60 && !ais.every((e) => e.finished); i++) {
        now += TICK;
        race.update();
        if (i % 30 === 0) for (const e of ais) if (e.car.tyreK < 1) worn++;
      }
      assert.ok(ais.every((e) => e.finished), 'all five finished: ' + ais.map((e) => e.tracker.crossings).join(','));
      assert.equal(worn, 0, 'none ran on worn tyres');
      for (const e of ais) assert.ok(e.pits >= 3 && e.pits <= 5, `${e.car.name} made ${e.pits} stops`);
      assert.ok(ais.every((e) => !e.ai.resets), 'nobody got stuck');
    });
  }

  await test('extreme in a room: the host gets 10 to 50 laps, and the fixed choices back in the other modes', async () => {
    const hubX = new Hub();
    const two = [0, 1].map((i) => makeClient(hubX, i));
    const code = await two[0].room.create({ name: 'Arif', color: 'teal', design: 'arrow', mode: 'extreme', laps: 22 });
    await run(hubX, two, 300);
    await two[1].room.join(code, { name: 'Amir', color: 'williams', design: 'viper' });
    await run(hubX, two, 1500);
    const [host, guest] = two.map((k) => k.room);
    assert.equal(host.mode, 'extreme');
    assert.equal(host.laps, 22);
    assert.equal(guest.laps, 22, 'the guest sees the host laps');
    host.setLaps(3);
    assert.equal(host.laps, 22, 'too few laps refused');
    host.setLaps(50);
    await run(hubX, two, 800);
    assert.equal(guest.laps, 50);
    host.setMode('normal');
    await run(hubX, two, 800);
    assert.equal(host.laps, 10);
    assert.equal(guest.laps, 10);
    assert.equal(guest.mode, 'normal');
    host.setMode('extreme');
    await run(hubX, two, 800);
    assert.equal(guest.laps, 10);
    two[1].room.setReady?.(true);
    await run(hubX, two, 500);
    assert.ok(two[0].race.hostStart(gridCandidates(host.players, host.hostId), host.laps, host.map, host.mode));
    await run(hubX, two, 800);
    for (const k of two) {
      assert.equal(k.race.mode, 'extreme');
      assert.equal(k.race.laps, 10);
    }
  });
}

console.log(`\n${passed} checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
