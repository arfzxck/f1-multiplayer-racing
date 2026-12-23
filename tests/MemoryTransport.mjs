// In-memory realtime hub for tests: presence + broadcast with simulated latency on a virtual clock.
import { now } from '../src/utils/Helpers.js';

export class Hub {
  constructor(latency = () => 40 + Math.random() * 60) {
    this.latency = latency;
    this.rooms = new Map();
    this.queue = [];
  }
  room(code) {
    if (!this.rooms.has(code)) this.rooms.set(code, new Set());
    return this.rooms.get(code);
  }
  later(fn) {
    this.queue.push({ at: now() + this.latency(), fn });
  }
  flush() {
    const t = now();
    const due = this.queue.filter((q) => q.at <= t).sort((a, b) => a.at - b.at);
    this.queue = this.queue.filter((q) => q.at > t);
    for (const q of due) q.fn();
  }
  notify(code) {
    for (const tr of this.room(code)) if (tr.online) this.later(() => tr.online && tr.handlers.onPresence());
  }
  transport() {
    return new MemoryTransport(this);
  }
}

class MemoryTransport {
  constructor(hub) {
    this.hub = hub;
    this.online = false;
    this.meta = null;
  }
  async connect(code, key, handlers) {
    this.code = code;
    this.key = key;
    this.handlers = handlers;
    this.online = true;
    this.hub.room(code).add(this);
  }
  async initialPresence() {
    return this.presence();
  }
  presence() {
    const out = {};
    for (const tr of this.hub.room(this.code)) if (tr.online && tr.meta) out[tr.key] = tr.meta;
    return out;
  }
  async track(meta) {
    this.meta = meta;
    this.hub.notify(this.code);
  }
  send(message) {
    if (!this.online) return;
    const copy = JSON.parse(JSON.stringify(message));
    for (const tr of this.hub.room(this.code)) {
      if (tr !== this) this.hub.later(() => tr.online && tr.handlers.onMessage(copy));
    }
  }
  leave() {
    this.online = false;
    this.hub.room(this.code).delete(this);
    this.hub.notify(this.code);
  }
  // Test helpers: simulate a dropped connection and a reconnect.
  drop() {
    this.online = false;
    this.hub.notify(this.code);
    this.handlers.onStatus('disconnected');
  }
  restore() {
    this.online = true;
    this.handlers.onStatus('reconnected');
    this.hub.notify(this.code);
  }
}
