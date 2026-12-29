// Supabase Edge Function: the online leaderboard's door. The game sends a lap with the path
// the car drove; the lap is stored only when validate.js finds the path believable. The
// table itself no longer accepts laps from the website (supabase/lap-records-lock.sql), so
// this is the only way in.
//
// Deploy (see the README, "Harder-to-cheat leaderboard"):
//   supabase functions deploy submit-lap --no-verify-jwt --project-ref <your project ref>
// Supabase provides SUPABASE_URL and the project's server keys inside the function: the new
// secret key (SUPABASE_SECRET_KEYS) or, on older projects, SUPABASE_SERVICE_ROLE_KEY. They
// never leave Supabase's servers and are not in this repository.
import { createClient } from 'npm:@supabase/supabase-js@2';
import tracks from './tracks.json' with { type: 'json' };
import { checkLap } from './validate.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const MAX_BODY = 200_000; // bytes: a lap of several minutes is well under this
const PER_HOUR = 30; // laps one name may add in an hour

/** The project's server key: the new secret key when there is one, else the legacy service key. */
function serverKey(): string {
  const raw = Deno.env.get('SUPABASE_SECRET_KEYS') || '';
  if (raw.startsWith('sb_secret_')) return raw;
  try {
    const all = JSON.parse(raw);
    const k = all?.default ?? Object.values(all ?? {})[0];
    if (typeof k === 'string' && k) return k;
  } catch {
    /* not set, or not JSON */
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
}

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { ok: false, reason: 'POST only' });
  const text = await req.text();
  if (text.length > MAX_BODY) return reply(413, { ok: false, reason: 'too large' });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return reply(400, { ok: false, reason: 'not JSON' });
  }
  const res = checkLap(body, tracks);
  if (!res.ok) return reply(422, res);

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, serverKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count, error: countError, status } = await sb
    .from('lap_records')
    .select('id', { count: 'exact' })
    .eq('name', res.row.name)
    .gte('created_at', since)
    .limit(1);
  if (countError) {
    console.error('count failed', status, countError.code, countError.message);
    return reply(500, { ok: false, reason: 'could not check' });
  }
  if ((count ?? 0) >= PER_HOUR) return reply(429, { ok: false, reason: 'too many laps this hour' });
  const { error } = await sb.from('lap_records').insert(res.row);
  if (error) {
    console.error('insert failed', error.message, error.code);
    return reply(500, { ok: false, reason: 'could not store' });
  }
  return reply(200, { ok: true });
});
