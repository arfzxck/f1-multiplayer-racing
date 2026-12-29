import { DEFAULT_LAPS, MAX_PLAYERS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, COLOR_IDS, DESIGN_IDS } from '../utils/Constants.js';
import { Emitter, now, randomId, sanitizeName } from '../utils/Helpers.js';
import { comparePlayers, freeColor, isValidCode, normalizeCode, sortPlayers } from './PlayerManager.js';
import { DEFAULT_TRACK, TRACK_IDS } from '../game/Tracks.js';
import { CHAT_GAP_MS, MODE_IDS, QUICK_CHAT, WEATHER_IDS, fixLaps } from '../utils/Constants.js';

export class RoomError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

export const newPlayerId = () => randomId(10);

/**
 * One multiplayer room.
 *
 * There is no server-side room object. The room is the set of players present on a
 * realtime channel named after the room code:
 *   - the roster is the channel's presence state,
 *   - the host is the player who joined first (everyone computes this the same way,
 *     so when the host drops out the next player becomes host with no hand-over message),
 *   - room settings travel in the host's presence entry.
 */
export class RoomManager extends Emitter {
  constructor(makeTransport, playerId) {
    super();
    this.makeTransport = makeTransport;
    this.id = playerId || newPlayerId();
    this.clock = now;
    this.transport = null;
    this.active = false;
    this.online = false;
    this.code = null;
    this.me = null;
    this.players = [];
    this.hostId = null;
    this.isHost = false;
    this.laps = DEFAULT_LAPS;
    this.map = DEFAULT_TRACK;
    this.mode = MODE_IDS[0];
    this.weather = WEATHER_IDS[0];
    this.offset = 0; // host clock minus my clock, in ms
    this.rtt = null;
    this._handlers = new Map();
    this._pingsLeft = 0;
    this._nextPingAt = 0;
    this._bestRtt = Infinity;
    this.onMsg('ping', (d, from) => {
      if (this.isHost && d && d.to === this.id) this.send('pong', { t: d.t, h: this.clock(), to: from });
    });
    // Quick chat: an id from QUICK_CHAT, at most one message per CHAT_GAP_MS per player.
    this._chatAt = new Map();
    this._leftAt = new Map(); // when each player left the roster
    this.onMsg('chat', (d, from) => {
      const msg = QUICK_CHAT.find((q) => q.id === d?.c);
      const p = this.players.find((q) => q.id === from);
      if (!msg || !p) return;
      const t = this.clock();
      if (t - (this._chatAt.get(from) ?? -Infinity) < CHAT_GAP_MS - 200) return;
      this._chatAt.set(from, t);
      this.emit('chat', { from, name: p.name, color: p.color, text: msg.text, mine: false });
    });
    this.onMsg('pong', (d, from) => {
      if (!d || d.to !== this.id || from !== this.hostId || typeof d.t !== 'number' || typeof d.h !== 'number') return;
      const rtt = this.clock() - d.t;
      if (rtt < 0 || rtt > 5000) return;
      if (rtt < this._bestRtt) {
        this._bestRtt = rtt;
        this.rtt = rtt;
        this.offset = d.h - (d.t + rtt / 2);
      }
    });
  }

  async create(profile) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = randomId(ROOM_CODE_LENGTH, ROOM_CODE_ALPHABET);
      const state = await this._connect(code);
      if (Object.keys(state).length === 0) {
        await this._enter(code, profile, []);
        return code;
      }
      this._drop(); // code already in use, try another
    }
    throw new RoomError('create_failed', 'Could not create a room. Please try again.');
  }

  /**
   * `rejoin`: coming back to a race after dropping out, with the same player id. The old
   * connection may still be listed for a few seconds, so wait for it to go before
   * deciding this is a second tab.
   */
  async join(rawCode, profile, { rejoin = false, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    const code = normalizeCode(rawCode);
    if (!isValidCode(code)) throw new RoomError('bad_code', 'Room codes are 6 letters or digits.');
    let state = await this._connect(code);
    for (let i = 0; rejoin && state[this.id] && i < 5; i++) {
      this._drop();
      await wait(2500);
      state = await this._connect(code);
    }
    if (state[this.id]) {
      // Same identity already in the room (for example a duplicated browser tab).
      this._drop();
      this.id = newPlayerId();
      this.emit('identity', this.id);
      state = await this._connect(code);
    }
    const list = sortPlayers(state);
    if (list.length === 0) {
      this._drop();
      throw new RoomError('not_found', `Room ${code} was not found. Check the code with your host.`);
    }
    if (list.length >= MAX_PLAYERS) {
      this._drop();
      throw new RoomError('full', `Room ${code} is full (${MAX_PLAYERS}/${MAX_PLAYERS}).`);
    }
    await this._enter(code, profile, list);
    return code;
  }

  async _connect(code) {
    this.transport = this.makeTransport();
    await this.transport.connect(code, this.id, {
      onPresence: () => this._onPresence(),
      onMessage: (m) => this._onMessage(m),
      onStatus: (s) => this._onStatus(s),
    });
    return (await this.transport.initialPresence()) || {};
  }

  _drop() {
    try {
      this.transport?.leave();
    } catch {
      /* already closed */
    }
    this.transport = null;
  }

  async _enter(code, profile, list) {
    const maxJoined = list.reduce((m, p) => Math.max(m, p.joinedAt), 0);
    let color = COLOR_IDS.includes(profile.color) ? profile.color : COLOR_IDS[0];
    if (list.some((p) => p.color === color)) color = freeColor(list, this.id) || color;
    if (list.length && list[0].laps) this.laps = list[0].laps;
    if (list.length && TRACK_IDS.includes(list[0].map)) this.map = list[0].map;
    else if (!list.length && TRACK_IDS.includes(profile.map)) this.map = profile.map;
    if (list.length && MODE_IDS.includes(list[0].mode)) this.mode = list[0].mode;
    else if (!list.length && MODE_IDS.includes(profile.mode)) this.mode = profile.mode;
    if (list.length && WEATHER_IDS.includes(list[0].weather)) this.weather = list[0].weather;
    else if (!list.length && WEATHER_IDS.includes(profile.weather)) this.weather = profile.weather;
    if (!list.length) this.laps = fixLaps(Number.isInteger(profile.laps) ? profile.laps : this.laps, this.mode);
    this.me = {
      id: this.id,
      name: sanitizeName(profile.name),
      color,
      design: DESIGN_IDS.includes(profile.design) ? profile.design : DESIGN_IDS[0],
      ready: false,
      // Later than everyone already here, whatever my wall clock says: join order decides the host.
      joinedAt: Math.max(Date.now(), maxJoined + 1),
      status: 'lobby',
      laps: this.laps,
      map: this.map,
      mode: this.mode,
      weather: this.weather,
    };
    this.code = code;
    this.active = true;
    this.online = true;
    this.players = [];
    this.hostId = null;
    await this.transport.track({ ...this.me });
    this._onPresence();
  }

  leave() {
    if (!this.transport) return;
    this.active = false;
    this.online = false;
    this._drop();
    this.players = [];
    this.code = null;
    this.hostId = null;
    this.isHost = false;
  }

  /** Call regularly (every frame is fine). Drives the clock-sync pings. */
  update() {
    if (!this.active || this.isHost || this._pingsLeft <= 0) return;
    const t = this.clock();
    if (t < this._nextPingAt) return;
    this._pingsLeft--;
    this._nextPingAt = t + 300;
    this.send('ping', { t, to: this.hostId });
  }

  _syncClock() {
    this._bestRtt = Infinity;
    if (this.isHost) {
      this.offset = 0;
      this.rtt = 0;
      this._pingsLeft = 0;
      return;
    }
    this._pingsLeft = 6;
    this._nextPingAt = this.clock() + 100;
  }

  // --- presence -----------------------------------------------------------

  _onPresence() {
    if (!this.active || !this.transport) return;
    const list = sortPlayers(this.transport.presence());
    if (!list.some((p) => p.id === this.id)) {
      // My own entry has not echoed back yet (or I am reconnecting): keep myself in the roster.
      list.push({ ...this.me });
      list.sort(comparePlayers);
    }
    if (list.findIndex((p) => p.id === this.id) >= MAX_PLAYERS) {
      // Two people took the last seat at the same moment; the later one steps back.
      this.leave();
      this.emit('kicked', 'full');
      return;
    }
    const previous = this.players;
    this.players = list.slice(0, MAX_PLAYERS);

    const hostId = this.players[0].id;
    if (hostId !== this.hostId) {
      const prev = this.hostId;
      this.hostId = hostId;
      this.isHost = hostId === this.id;
      this._syncClock();
      if (this.isHost) {
        this.me.laps = this.laps;
        this.me.map = this.map;
        this.me.mode = this.mode;
        this.me.weather = this.weather;
        if (prev !== null) this._publish();
      }
      this.emit('host', hostId, prev);
    }
    const host = this.players[0];
    if (!this.isHost && host.laps && host.laps !== this.laps) {
      this.laps = host.laps;
      this.me.laps = host.laps;
      this.emit('laps', this.laps);
    }
    if (!this.isHost && TRACK_IDS.includes(host.map) && host.map !== this.map) {
      this.map = host.map;
      this.me.map = host.map;
      this.emit('map', this.map);
    }
    if (!this.isHost && MODE_IDS.includes(host.mode) && host.mode !== this.mode) {
      this.mode = host.mode;
      this.me.mode = host.mode;
      this.emit('mode', this.mode);
    }
    if (!this.isHost && WEATHER_IDS.includes(host.weather) && host.weather !== this.weather) {
      this.weather = host.weather;
      this.me.weather = host.weather;
      this.emit('weather', this.weather);
    }

    // Colours must be unique. If two players hold the same one, the later joiner moves.
    const clash = this.players.find((p) => p.id !== this.id && p.color === this.me.color && comparePlayers(p, this.me) < 0);
    if (clash) {
      const free = freeColor(this.players, this.id);
      if (free) {
        this.me.color = free;
        const mine = this.players.find((p) => p.id === this.id);
        if (mine) mine.color = free;
        this._publish();
        this.emit('colorChanged', free);
      }
    }

    for (const p of this.players) if (!previous.some((q) => q.id === p.id)) this.emit('joined', p);
    for (const p of previous) {
      if (this.players.some((q) => q.id === p.id)) continue;
      this._leftAt.set(p.id, this.clock());
      this.emit('left', p);
    }
    this.emit('players', this.players);
  }

  _publish() {
    if (!this.active || !this.transport) return;
    Promise.resolve(this.transport.track({ ...this.me })).catch((err) => console.warn('presence update failed', err));
  }

  _update(patch) {
    Object.assign(this.me, patch);
    const mine = this.players.find((p) => p.id === this.id);
    if (mine) Object.assign(mine, patch);
    this._publish();
    this.emit('players', this.players);
  }

  setReady(ready) {
    if (this.me && this.me.ready !== !!ready) this._update({ ready: !!ready });
  }

  setStatus(status, ready = this.me?.ready) {
    if (this.me && (this.me.status !== status || this.me.ready !== ready)) this._update({ status, ready });
  }

  setDesign(design) {
    if (this.me && DESIGN_IDS.includes(design)) this._update({ design });
  }

  /** Returns false when another player already has that colour. */
  setColor(color) {
    if (!this.me || !COLOR_IDS.includes(color)) return false;
    if (this.players.some((p) => p.id !== this.id && p.color === color)) return false;
    this._update({ color });
    return true;
  }

  setLaps(laps) {
    if (!this.isHost || fixLaps(laps, this.mode) !== laps) return; // each mode has its own range of laps
    this.laps = laps;
    this._update({ laps });
    this.emit('laps', laps);
  }

  /** Host only: choose the circuit for the next race. */
  setMap(map) {
    if (!this.isHost || !TRACK_IDS.includes(map)) return;
    this.map = map;
    this._update({ map });
    this.emit('map', map);
  }

  /** Host only: normal race, hard mode (compulsory pit stop) or extreme mode (tyre wear, long race). */
  setMode(mode) {
    if (!this.isHost || !MODE_IDS.includes(mode)) return;
    this.mode = mode;
    this._update({ mode });
    this.emit('mode', mode);
    const laps = fixLaps(this.laps, mode);
    if (laps !== this.laps) this.setLaps(laps);
  }

  /** Host only: day, night or rain. */
  setWeather(weather) {
    if (!this.isHost || !WEATHER_IDS.includes(weather)) return;
    this.weather = weather;
    this._update({ weather });
    this.emit('weather', weather);
  }

  // --- messages -----------------------------------------------------------

  /** Send a quick chat message by its id. Returns false if it is too soon after the last one. */
  chat(id) {
    const msg = QUICK_CHAT.find((q) => q.id === id);
    if (!msg || !this.active || !this.me) return false;
    const t = this.clock();
    if (t - (this._chatAt.get(this.id) ?? -Infinity) < CHAT_GAP_MS) return false;
    this._chatAt.set(this.id, t);
    this.send('chat', { c: id });
    this.emit('chat', { from: this.id, name: this.me.name, color: this.me.color, text: msg.text, mine: true });
    return true;
  }

  onMsg(type, fn) {
    if (!this._handlers.has(type)) this._handlers.set(type, new Set());
    this._handlers.get(type).add(fn);
    return () => this._handlers.get(type)?.delete(fn);
  }

  send(type, data) {
    if (!this.active || !this.transport) return;
    this.transport.send({ e: type, d: data, f: this.id });
  }

  _onMessage(m) {
    if (!this.active || !m || typeof m.e !== 'string' || typeof m.f !== 'string') return;
    if (m.f === this.id) return;
    // Only players in the roster may talk to the room; a goodbye may arrive just after
    // its sender has left the roster.
    const listed = this.players.some((p) => p.id === m.f);
    if (!listed && !(m.e === 'bye' && this.clock() - (this._leftAt.get(m.f) ?? -Infinity) < 5000)) return;
    const set = this._handlers.get(m.e);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(m.d, m.f);
      } catch (err) {
        console.error(`message handler "${m.e}" failed`, err);
      }
    }
  }

  _onStatus(status) {
    if (!this.active) return;
    if (status === 'reconnected') {
      this.online = true;
      this._publish();
      this._syncClock();
      this.emit('conn', true);
    } else if (status === 'disconnected') {
      this.online = false;
      this.emit('conn', false);
    }
  }
}
