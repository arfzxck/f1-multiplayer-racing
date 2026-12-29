import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase.config.js';

const env = import.meta.env || {};
const url = (env.VITE_SUPABASE_URL || SUPABASE_URL || '').trim();
const key = (env.VITE_SUPABASE_ANON_KEY || SUPABASE_ANON_KEY || '').trim();

/** Why the configuration cannot be used, or null when it looks fine. */
export function supabaseConfigProblem() {
  if (!url || !key) return 'missing';
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(url) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(url)) return 'bad_url';
  // A service-role / secret key must never ship in a web page. Refuse to use one.
  if (key.startsWith('sb_secret_')) return 'secret_key';
  try {
    const payload = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload && payload.role === 'service_role') return 'secret_key';
  } catch {
    /* not a JWT (publishable keys are not): fine */
  }
  return null;
}

export const isSupabaseConfigured = () => supabaseConfigProblem() === null;

// The Supabase library is loaded the first time it is needed (or in the background once
// the menu is up), so it does not hold up the first start of the game.
let client = null;
export async function getSupabase() {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    client = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        realtime: { params: { eventsPerSecond: 30 } },
      }),
    );
    client.catch(() => (client = null)); // a failed download can be tried again
  }
  return client;
}

/**
 * Realtime transport for one room: a Supabase channel using Broadcast for game
 * messages and Presence for the roster.
 */
export class SupabaseTransport {
  constructor() {
    this.channel = null;
    this.joined = false;
    this._syncWaiters = [];
    this._synced = false;
  }

  async connect(code, playerId, handlers) {
    const sb = await getSupabase();
    if (!sb) return Promise.reject(new Error('Supabase is not configured'));
    this.handlers = handlers;
    this.channel = sb.channel(`f1mp:${code}`, {
      config: { broadcast: { self: false, ack: false }, presence: { key: playerId } },
    });
    const onPresence = () => {
      this._synced = true;
      for (const w of this._syncWaiters.splice(0)) w();
      handlers.onPresence();
    };
    this.channel
      .on('presence', { event: 'sync' }, onPresence)
      .on('broadcast', { event: 'm' }, ({ payload }) => handlers.onMessage(payload));

    return new Promise((resolve, reject) => {
      let first = true;
      const timer = setTimeout(() => {
        if (first) {
          first = false;
          reject(new Error('Timed out connecting to the multiplayer server.'));
        }
      }, 12000);
      this.channel.subscribe((status, err) => {
        if (status === 'SUBSCRIBED') {
          const wasJoined = this.joined;
          this.joined = true;
          if (first) {
            first = false;
            clearTimeout(timer);
            resolve();
          } else if (!wasJoined) {
            handlers.onStatus('reconnected');
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          this.joined = false;
          if (first) {
            if (status === 'CLOSED') return;
            first = false;
            clearTimeout(timer);
            reject(new Error(err?.message || 'Could not connect to the multiplayer server.'));
          } else if (!this._left) {
            handlers.onStatus('disconnected');
          }
        }
      });
    });
  }

  /** Roster as seen right after joining. Resolves on the first presence sync. */
  initialPresence() {
    return new Promise((resolve) => {
      if (this._synced) return resolve(this.presence());
      const timer = setTimeout(() => resolve(this.presence()), 2500);
      this._syncWaiters.push(() => {
        clearTimeout(timer);
        resolve(this.presence());
      });
    });
  }

  presence() {
    const out = {};
    if (!this.channel) return out;
    const state = this.channel.presenceState();
    for (const id of Object.keys(state)) {
      const metas = state[id];
      if (Array.isArray(metas) && metas.length) out[id] = metas[metas.length - 1];
    }
    return out;
  }

  async track(meta) {
    if (!this.channel) return;
    await this.channel.track(meta);
  }

  send(message) {
    // Only send over the live socket. (When not joined, supabase-js would fall back
    // to one HTTP request per message, which is useless for position updates.)
    if (!this.channel || !this.joined) return;
    this.channel.send({ type: 'broadcast', event: 'm', payload: message });
  }

  leave() {
    this._left = true;
    this.joined = false;
    const ch = this.channel;
    this.channel = null;
    if (!ch) return;
    Promise.resolve(ch.untrack())
      .catch(() => {})
      .finally(() => getSupabase().then((sb) => sb?.removeChannel(ch)));
  }
}

/** Optional persistence. Failures are reported but never interrupt the game. */
export async function saveRoom(code, hostName, laps) {
  const sb = await getSupabase();
  if (!sb) return;
  const { error } = await sb.from('rooms').insert({ code, host_name: hostName, laps });
  if (error) console.info('[supabase] room not recorded (the optional tables may not be set up):', error.message);
}

export async function saveResults(code, raceId, laps, results) {
  const sb = await getSupabase();
  if (!sb) return;
  const rows = results.map((r) => ({ pos: r.pos, name: r.name, color: r.color, time: r.time, laps: r.laps, dnf: !!r.dnf }));
  const { error } = await sb.from('race_results').insert({ room_code: code, race_id: raceId, laps, results: rows });
  if (error) console.info('[supabase] results not recorded (the optional tables may not be set up):', error.message);
}
