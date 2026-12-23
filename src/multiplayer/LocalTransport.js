/**
 * Test transport: connects browser tabs on the SAME device and browser through
 * BroadcastChannel. It exists so the lobby and race flow can be tried before
 * Supabase is configured. It is not online multiplayer and is only used when the
 * page is opened with ?local=1.
 */
const BEAT_MS = 1000;
const TIMEOUT_MS = 6000;

export class LocalTransport {
  constructor() {
    this.peers = new Map();
    this.meta = null;
  }

  async connect(code, playerId, handlers) {
    this.key = playerId;
    this.handlers = handlers;
    this.bc = new BroadcastChannel(`f1mp-local-${code}`);
    this.bc.onmessage = (ev) => this._recv(ev.data);
    this._post({ k: 'hello' });
    this.timer = setInterval(() => this._beat(), BEAT_MS);
    this._bye = () => this._post({ k: 'bye' });
    window.addEventListener('pagehide', this._bye);
  }

  initialPresence() {
    return new Promise((resolve) => setTimeout(() => resolve(this.presence()), 400));
  }

  presence() {
    const out = {};
    for (const [id, p] of this.peers) if (p.meta) out[id] = p.meta;
    if (this.meta) out[this.key] = this.meta;
    return out;
  }

  async track(meta) {
    this.meta = meta;
    this._post({ k: 'p', meta });
    this.handlers.onPresence();
  }

  send(message) {
    this._post({ k: 'm', m: message });
  }

  leave() {
    if (!this.bc) return;
    this._post({ k: 'bye' });
    clearInterval(this.timer);
    window.removeEventListener('pagehide', this._bye);
    this.bc.close();
    this.bc = null;
  }

  _post(o) {
    if (!this.bc) return;
    o.from = this.key;
    this.bc.postMessage(o);
  }

  _recv(m) {
    if (!m || typeof m.from !== 'string') return;
    if (m.from === this.key) {
      // Another tab with my identity. Report it so the room can pick a new one.
      if (m.k === 'p' && !this.meta) this.peers.set(m.from, { meta: m.meta, seen: Date.now() });
      return;
    }
    switch (m.k) {
      case 'hello':
        if (this.meta) this._post({ k: 'p', meta: this.meta });
        break;
      case 'p':
        this.peers.set(m.from, { meta: m.meta, seen: Date.now() });
        this.handlers.onPresence();
        break;
      case 'beat': {
        const p = this.peers.get(m.from);
        if (p) p.seen = Date.now();
        else this._post({ k: 'hello' });
        break;
      }
      case 'bye':
        if (this.peers.delete(m.from)) this.handlers.onPresence();
        break;
      case 'm':
        this.handlers.onMessage(m.m);
        break;
      default:
    }
  }

  _beat() {
    this._post({ k: 'beat' });
    const cutoff = Date.now() - TIMEOUT_MS;
    let changed = false;
    for (const [id, p] of this.peers) {
      if (p.seen < cutoff) {
        this.peers.delete(id);
        changed = true;
      }
    }
    if (changed) this.handlers.onPresence();
  }
}
