-- PURPOSE: Operator script that runs onboarding progress for chronos-docs.
-- 2026-12-28 onboarding progress for the Chronos onboarding page (/app/onboarding.html).
-- Applied to Supabase project cgahfflzotplqsanetbb on 2026-12-27 5:35 PM PST.
-- One row per done step, keyed by the stable step id. Rows are shared across devices: a new device reads the same
-- rows and marks those steps done. The page uses only the public publishable key (role anon), so row level security
-- allows select, insert and update of onboarding rows only: no delete, no other table, no secret key.
-- Safe to run again; it changes nothing except re-asserting the table, grants and policies.

create table if not exists public.onboarding_progress (
  step_id text primary key,
  done boolean not null default true,
  device text not null default 'unknown',
  updated_at timestamptz not null default now(),
  constraint onboarding_progress_step_len check (char_length(step_id) between 1 and 64),
  constraint onboarding_progress_device_len check (char_length(device) between 1 and 64),
  constraint onboarding_progress_done_true check (done = true)
);
alter table public.onboarding_progress enable row level security;
revoke all on public.onboarding_progress from public;
revoke all on public.onboarding_progress from authenticated;
grant select, insert, update on public.onboarding_progress to anon;
drop policy if exists onboarding_progress_read on public.onboarding_progress;
create policy onboarding_progress_read on public.onboarding_progress for select to anon using (true);
drop policy if exists onboarding_progress_insert on public.onboarding_progress;
create policy onboarding_progress_insert on public.onboarding_progress for insert to anon with check (done = true);
drop policy if exists onboarding_progress_update on public.onboarding_progress;
create policy onboarding_progress_update on public.onboarding_progress for update to anon using (true) with check (done = true);
notify pgrst, 'reload schema';
