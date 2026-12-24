// Automated tests. Run with: npm test
// Everything runs on a virtual clock, so a full multiplayer race takes a second or two.
import assert from 'node:assert/strict';
import { setClock, wrapAngle } from '../src/utils/Helpers.js';
import { PHYS, RACE, MAX_PLAYERS, COLOR_IDS } from '../src/utils/Constants.js';
import { Track } from '../src/game/Track.js';
import { TRACKS } from '../src/game/Tracks.js';
import { Car } from '../src/game/Car.js';
import { stepCar } from '../src/game/Physics.js';
import { LapTracker } from '../src/game/LapManager.js';
import { PIT } from '../src/utils/Constants.js';
import { RoomManager } from '../src/multiplayer/RoomManager.js';
import { RaceManager } from '../src/multiplayer/RaceManager.js';
import { gridCandidates, raceInProgress, isValidCode } from '../src/multiplayer/PlayerManager.js';
import { encodeState, decodeState } from '../src/multiplayer/NetworkSync.js';
import { Hub } from './MemoryTransport.mjs';
import { botInput } from './bot.mjs';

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
  const car = new Car('t', 'T', 'red', 'arrow');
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
    for (const c of t.cornerGeometry) assert.ok(c.t <= c.l1 + 0.5 && c.t <= c.l2 + 0.5, 'corner fits its edges');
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
          const d = t.nearest(r.x + (r.w * u) / 16, r.y + (r.h * v) / 16, -1, tmp).dist;
          assert.ok(d > t.limit + 10, `${r.label || 'scenery'} is on the road`);
        }
      }
    }
    assert.equal(t.grandstands.length, 6, 'six name banners');
    for (let i = 0; i < 6; i++) assert.ok(t.nearest(t.gridSlot(i).x, t.gridSlot(i).y).dist < t.half - 15, 'grid slot on asphalt');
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
        c.race.input = c.cheat ? { throttle: 0 } : botInput(c.race.me.car, track, c.skill);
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
  code = await c.room.create({ name: c.name, color: 'red', design: 'arrow' });
  await run(hub, clients, 300);
  assert.ok(isValidCode(code), `code ${code}`);
  assert.equal(c.room.players.length, 1);
  assert.ok(c.room.isHost);
});
await test('2. a second player joins and both see the same lobby', async () => {
  const c = makeClient(hub, 1, 1800); // clock 1.8 s ahead of the host
  clients.push(c);
  await c.room.join(code.toLowerCase(), { name: c.name, color: 'blue', design: 'viper' });
  await run(hub, clients, 2500);
  for (const k of clients) assert.deepEqual(k.room.players.map((p) => p.name), ['Arif', 'Amir']);
  assert.ok(!c.room.isHost && c.room.hostId === clients[0].room.id);
  assert.ok(Math.abs(c.room.offset - -1800) < 60, `clock offset estimated: ${c.room.offset}`);
});
await test('joining an unknown room fails with a clear error', async () => {
  const c = makeClient(hub, 6);
  await assert.rejects(() => c.room.join('ZZZZZZ', { name: 'X', color: 'red', design: 'arrow' }), (e) => e.code === 'not_found');
  await assert.rejects(() => c.room.join('12', { name: 'X', color: 'red', design: 'arrow' }), (e) => e.code === 'bad_code');
});
await test('3. six players join; a seventh is refused', async () => {
  const skews = [0, 0, -900, 350, 5000, -4000];
  for (let i = 2; i < 6; i++) {
    const c = makeClient(hub, i, skews[i]);
    clients.push(c);
    await c.room.join(code, { name: c.name, color: 'red', design: 'titan' }); // everyone asks for red
    await run(hub, clients, 400);
  }
  await run(hub, clients, 2500);
  for (const k of clients) assert.equal(k.room.players.length, MAX_PLAYERS);
  const seventh = makeClient(hub, 6);
  await assert.rejects(() => seventh.room.join(code, { name: 'Zul', color: 'red', design: 'arrow' }), (e) => e.code === 'full');
});
await test('4. every player ends up with a different car colour', async () => {
  for (const k of clients) {
    const colors = k.room.players.map((p) => p.color);
    assert.equal(new Set(colors).size, MAX_PLAYERS, colors.join(','));
    assert.ok(colors.every((c) => COLOR_IDS.includes(c)));
  }
  assert.equal(clients[0].room.me.color, 'red', 'the first to pick keeps it');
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
  solo.startSolo({ name: 'Solo', color: 'red', design: 'arrow' }, 1, 'monaco');
  assert.equal(t.id, 'monaco');
  assert.ok(t.nearest(solo.me.car.x, solo.me.car.y).dist < t.half - 15, 'car is on the Monaco grid');
  solo.abort();
});
await test('5. ready states propagate; start needs two ready players', async () => {
  assert.equal(gridCandidates(clients[0].room.players).length, 0);
  clients[1].room.setReady(true);
  await run(hub, clients, 400);
  assert.equal(gridCandidates(clients[0].room.players).length, 1);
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
  assert.ok(host.race.hostStart(gridCandidates(host.room.players), 1));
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
  await late.room.join(code, { name: 'Zul', color: 'red', design: 'arrow' });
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
    assert.ok(p.wallDs < p.boxDs - 60 && p.wallDs > -p.before + p.turn + 80, 'the wall starts between the entry and the box');
    for (let ds = p.wallDs + p.nose + 10; ds <= p.after - p.turn - 20; ds += 40) {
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
      const car = new Car('w', 'W', 'red', 'arrow');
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
function soloRace(map, mode, laps, onLap, fromGo = false) {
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
  race.on('lap', (l) => onLap && onLap(race, l));
  race.on('go', () => fromGo && onLap(race));
  race.on('finish', (f) => (log.finished = f));
  race.startSolo({ name: 'Solo', color: 'teal', design: 'arrow' }, laps, map, mode);
  for (let i = 0; i < 400 * 60 && !log.finished; i++) {
    now += TICK;
    race.input = botInput(race.me.car, t, 1);
    race.update();
  }
  for (let i = 0; i < 5; i++) {
    now += TICK;
    race.update();
  }
  return log;
}

for (const def of TRACKS) {
  await test(`${def.name}: a driver who has not stopped is taken into the pits on the lap before the last, then finishes`, () => {
    const log = soloRace(def.id, 'hard', 2);
    assert.ok(log.finished, 'finished the race');
    assert.deepEqual(log.phases.filter((x, i, a) => x !== a[i - 1]), ['in', 'stopped', 'out', 'none']);
    assert.equal(log.race.me.pits, 1);
    assert.equal(log.pitLap, 1, 'stopped on lap 1 of 2, not on the final lap');
    assert.ok(log.stopMs >= PIT.MIN_STOP_MS - 20, `stood still for ${log.stopMs} ms`);
    assert.equal(log.impacts, 0, 'the autopilot did not hit a wall');
    console.log(`       (${def.name}: 2 laps with a stop ${(log.finished.time / 1000).toFixed(2)}s)`);
  });
}
await test('normal mode: no pit stop is asked for or made', () => {
  const log = soloRace('suzuka', 'normal', 1);
  assert.ok(log.finished);
  assert.deepEqual(log.phases, []);
  assert.equal(log.race.me.pits, 0);
});
await test('asking for a stop on lap 1 of 5 works; only one stop is ever made', () => {
  const log = soloRace('suzuka', 'hard', 5, (race) => race.requestPit(true), true);
  assert.ok(log.finished);
  assert.equal(log.race.me.pits, 1, 'exactly one stop, although a stop was asked for on every lap');
  assert.equal(log.pitLap, 1, 'made on the lap it was asked for');
  assert.equal(log.phases.filter((x) => x === 'stopped').length, 1);
  assert.equal(log.race.pit.request, false, 'later requests are ignored');
});
await test('no pit stop on the final lap, even for a driver who steers into the pit lane', () => {
  const t = new Track('suzuka');
  const race = new RaceManager(t);
  let now = 9_000_000;
  race.clock = () => now;
  const phases = [];
  race.on('pit', (st) => phases.push(st.phase));
  race.startSolo({ name: 'Solo', color: 'red', design: 'arrow' }, 2, 'suzuka', 'hard');
  for (let i = 0; i < 400; i++) {
    now += TICK;
    race.update();
  }
  const me = race.me;
  me.pits = 1; // stop already made
  me.tracker.crossings = 2; // final lap
  assert.equal(race.canPit, false);
  race.requestPit(true);
  assert.equal(race.pit.request, false);
  // Put the car on the pit lane ahead of the box and drive along it.
  const p = t.pit;
  const q = t.pointAt(t.length + p.boxDs - 200);
  me.car.x = q.x - q.ty * p.side * p.lane;
  me.car.y = q.y + q.tx * p.side * p.lane;
  me.car.angle = Math.atan2(q.ty, q.tx);
  me.car.hint = q.idx;
  for (let i = 0; i < 240; i++) {
    now += TICK;
    race.input = { throttle: 1, brake: 0, steer: 0 };
    race.update();
  }
  assert.deepEqual(phases, [], 'the pit lane did nothing');
  assert.ok(me.car.speed > 250, 'the car was not slowed or stopped');
});
await test('a car that misses the pit entry is given back to the driver and pits on the next lap', () => {
  const t = new Track('suzuka');
  const race = new RaceManager(t);
  let now = 7_000_000;
  race.clock = () => now;
  const phases = [];
  race.on('pit', (st) => {
    phases.push(st.phase);
    if (st.phase === 'stopped') race.pitDone();
  });
  let finished = null;
  race.on('finish', (f) => (finished = f));
  race.startSolo({ name: 'Solo', color: 'red', design: 'arrow' }, 4, 'suzuka', 'hard');
  const p = t.pit;
  const me = race.me;
  let forced = false;
  let missedAt = null;
  for (let i = 0; i < 500 * 60 && !finished; i++) {
    now += TICK;
    race.input = botInput(me.car, t, 1);
    const ds = t.lineDs(me.car.near.s);
    // Lap 1: the car is already past the start of the pit wall, on the track, when the stop starts.
    if (!forced && me.tracker.crossings === 1 && ds > p.wallDs + 5 && ds < 0) {
      forced = true;
      race.pit.phase = 'in';
    }
    race.update();
    if (forced && missedAt === null && race.pit.phase === 'none') missedAt = t.lineDs(me.car.near.s);
  }
  assert.ok(forced && missedAt !== null && missedAt < p.boxDs, `handed back before the box (at ${missedAt})`);
  assert.ok(finished, 'finished the race');
  assert.equal(me.pits, 1, 'made the stop on a later lap');
  assert.equal(phases.filter((x) => x === 'stopped').length, 1, 'never stopped on the track');
});
await test('the car does not take over when the stop is asked for too late to reach the entry', () => {
  const t = new Track('suzuka');
  const race = new RaceManager(t);
  let now = 8_000_000;
  race.clock = () => now;
  let stops = 0;
  let stopLap = 0;
  race.on('pit', (st) => {
    if (st.phase === 'stopped') {
      stops++;
      stopLap = race.me.tracker.crossings;
      assert.ok(t.onPitLane(race.me.car.near), 'stopped on the pit road');
      race.pitDone();
    }
  });
  let finished = null;
  race.on('finish', (f) => (finished = f));
  race.startSolo({ name: 'Solo', color: 'red', design: 'arrow' }, 4, 'suzuka', 'hard');
  const p = t.pit;
  let asked = false;
  for (let i = 0; i < 500 * 60 && !finished; i++) {
    now += TICK;
    race.input = botInput(race.me.car, t, 1);
    const ds = t.lineDs(race.me.car.near.s);
    if (!asked && race.me.tracker.crossings === 1 && ds > -p.before + 20 && ds < 0) {
      asked = true;
      race.requestPit(true);
    }
    race.update();
  }
  assert.ok(asked && finished);
  assert.equal(stops, 1);
  assert.equal(stopLap, 2, 'stopped a lap later');
});
for (const def of TRACKS) {
  await test(`${def.name}: the autopilot reaches the pit road from the far side of the track at full speed`, () => {
    for (const v0 of [300, 520, 680, 820]) {
      const t = new Track(def.id);
      const race = new RaceManager(t);
      let now = 6_000_000;
      race.clock = () => now;
      const phases = [];
      race.on('pit', (st) => phases.push(st.phase));
      race.startSolo({ name: 'Solo', color: 'red', design: 'arrow' }, 3, def.id, 'hard');
      for (let i = 0; i < 400; i++) {
        now += TICK;
        race.update();
      }
      assert.equal(race.phase, 'racing');
      const p = t.pit;
      const me = race.me;
      me.tracker.crossings = 1;
      // Latest moment the car may take over, on the far edge of the asphalt, flat out.
      const room = 40 + Math.max(0, v0 * v0 - PIT.ENTRY_SPEED ** 2) / (2 * PIT.ENTRY_BRAKE);
      assert.ok(room < PIT.APPROACH, 'a forced stop always has room');
      const q = t.pointAt(t.length - p.before - room);
      const lat = -p.side * (t.half - 14);
      me.car.x = q.x - q.ty * lat;
      me.car.y = q.y + q.tx * lat;
      me.car.angle = Math.atan2(q.ty, q.tx);
      me.car.vx = q.tx * v0;
      me.car.vy = q.ty * v0;
      me.car.hint = q.idx;
      race.requestPit(true);
      for (let i = 0; i < 60 * 12 && race.pit.phase !== 'stopped'; i++) {
        now += TICK;
        race.input = { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false };
        race.update();
      }
      assert.equal(race.pit.phase, 'stopped', `reached the box from ${v0} (phases ${phases.join(',')})`);
      assert.ok(t.onPitLane(me.car.near), 'standing on the pit road');
    }
  });
}
await test('a car still in the middle of the track past the start of the entry is steered across the open apron to the pit box', () => {
  for (const def of TRACKS) {
    const t = new Track(def.id);
    const race = new RaceManager(t);
    let now = 6_500_000;
    race.clock = () => now;
    race.startSolo({ name: 'Solo', color: 'red', design: 'arrow' }, 3, def.id, 'hard');
    for (let i = 0; i < 400; i++) {
      now += TICK;
      race.update();
    }
    const p = t.pit;
    const me = race.me;
    me.tracker.crossings = 1;
    const q = t.pointAt(t.length - p.before + p.turn - 120);
    me.car.x = q.x;
    me.car.y = q.y;
    me.car.angle = Math.atan2(q.ty, q.tx);
    me.car.vx = q.tx * 200;
    me.car.vy = q.ty * 200;
    me.car.hint = q.idx;
    t.nearest(me.car.x, me.car.y, q.idx, me.car.near);
    race.pit.phase = 'in';
    for (let i = 0; i < 60 * 12 && race.pit.phase === 'in'; i++) {
      now += TICK;
      race.update();
    }
    assert.equal(race.pit.phase, 'stopped', `${def.name}: reached the box`);
    assert.ok(t.onPitLane(me.car.near), 'standing on the pit road');
  }
});
await test('a hard race is at least two laps', () => {
  const t = new Track('suzuka');
  const race = new RaceManager(t);
  race.clock = () => 1;
  race.startSolo({ name: 'Solo', color: 'red', design: 'arrow' }, 1, 'suzuka', 'hard');
  assert.equal(race.laps, 2);
  race.abort();
  race.startSolo({ name: 'Solo', color: 'red', design: 'arrow' }, 1, 'suzuka', 'normal');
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
    await three[2].room.join(code2, { name: 'Danish', color: 'red', design: 'titan' });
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

console.log(`\n${passed} checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
