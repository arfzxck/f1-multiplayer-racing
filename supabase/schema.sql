-- F1 Multiplayer Racing: optional persistence.
--
-- The game itself only needs Supabase Realtime (Broadcast + Presence), which works
-- without any tables. Run this file once in the Supabase SQL editor if you also want
-- a record of rooms created and race results.
--
-- Security model: the website uses the public (publishable / anon) key, so anyone can
-- call the API. Row Level Security below allows inserting and reading rows only.
-- Nobody can update or delete through the API, and every column is constrained so the
-- tables cannot be filled with arbitrary data.

create table if not exists public.rooms (
  id          bigint generated always as identity primary key,
  code        text        not null check (code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  host_name   text        not null check (char_length(host_name) between 1 and 14),
  laps        smallint    not null check (laps between 1 and 10),
  created_at  timestamptz not null default now()
);

create table if not exists public.race_results (
  id          bigint generated always as identity primary key,
  room_code   text        not null check (room_code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  race_id     text        not null check (race_id ~ '^[a-z0-9]{1,12}$'),
  laps        smallint    not null check (laps between 1 and 10),
  results     jsonb       not null check (
                jsonb_typeof(results) = 'array'
                and jsonb_array_length(results) between 1 and 6
                and pg_column_size(results) < 4000
              ),
  created_at  timestamptz not null default now()
);

create index if not exists race_results_room_idx on public.race_results (room_code, created_at desc);

alter table public.rooms        enable row level security;
alter table public.race_results enable row level security;

drop policy if exists "rooms: anyone can add"   on public.rooms;
drop policy if exists "rooms: anyone can read"  on public.rooms;
drop policy if exists "results: anyone can add"  on public.race_results;
drop policy if exists "results: anyone can read" on public.race_results;

create policy "rooms: anyone can add"   on public.rooms        for insert to anon, authenticated with check (true);
create policy "rooms: anyone can read"  on public.rooms        for select to anon, authenticated using (true);
create policy "results: anyone can add"  on public.race_results for insert to anon, authenticated with check (true);
create policy "results: anyone can read" on public.race_results for select to anon, authenticated using (true);

-- No update or delete policies are defined on purpose.

-- Optional housekeeping, run by hand whenever you like:
--   delete from public.rooms        where created_at < now() - interval '30 days';
--   delete from public.race_results where created_at < now() - interval '90 days';
