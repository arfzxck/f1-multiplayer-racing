-- Run this AFTER the submit-lap Edge Function is deployed and working.
-- From then on the website can no longer add laps to the table directly: only the
-- function (which checks the path of every lap) can. Reading the leaderboard is unchanged.
drop policy if exists "laps: anyone can add" on public.lap_records;
revoke insert on public.lap_records from anon, authenticated;

-- To undo (let the website add laps directly again):
--   grant insert on public.lap_records to anon, authenticated;
--   create policy "laps: anyone can add" on public.lap_records for insert to anon, authenticated with check (true);
