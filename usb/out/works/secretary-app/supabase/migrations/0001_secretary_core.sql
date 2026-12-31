-- Secretary app: core schema, row level security and audit ledger.
-- All tables are prefixed sec_ because they share a Postgres database with other apps.
-- Sensitive values (vault, money amounts, notes, document contents) are encrypted in the
-- browser before they reach this database; the columns named enc hold ciphertext only.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- allowlist and membership
create table if not exists public.sec_allowed_emails (
  email text primary key check (email = lower(email)),
  added_at timestamptz not null default now()
);
alter table public.sec_allowed_emails enable row level security;
-- no policies: only the database owner and security definer functions can read it.

create table if not exists public.sec_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now()
);
alter table public.sec_members enable row level security;

create or replace function public.sec_is_member()
returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.sec_members m where m.user_id = (select auth.uid())) $$;
revoke all on function public.sec_is_member() from public;
grant execute on function public.sec_is_member() to authenticated;

-- Block sign-ups from any address that is not on the allowlist, and enrol allowed ones.
create or replace function public.sec_gate_signup()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.email is null or not exists (
    select 1 from public.sec_allowed_emails a where a.email = lower(new.email)
  ) then
    raise exception 'Sign-ups are closed for this app.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function public.sec_enrol_member()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.sec_members(user_id) values (new.id) on conflict do nothing;
  insert into public.sec_profile(user_id) values (new.id) on conflict do nothing;
  return new;
end $$;

-- ---------------------------------------------------------------- profile and keyring
create table if not exists public.sec_profile (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  timezone text not null default 'America/Los_Angeles',
  intro_seen_at timestamptz,
  onboarded_at timestamptz,
  onboarding_step text,
  prefs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create or replace trigger sec_gate_signup before insert on auth.users
  for each row execute function public.sec_gate_signup();
create or replace trigger sec_enrol_member after insert on auth.users
  for each row execute function public.sec_enrol_member();

-- Wrapped data key. The key that unwraps it is derived from a passphrase the server never sees.
create table if not exists public.sec_keyring (
  user_id uuid primary key references auth.users(id) on delete cascade,
  kdf jsonb not null,                -- {"name":"PBKDF2","hash":"SHA-256","iterations":600000}
  salt text not null,                -- base64
  wrapped_key jsonb not null,        -- {"v":1,"iv":"..","ct":".."}
  check_value jsonb not null,        -- known plaintext encrypted with the data key
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sec_vault (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enc jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- loops and checkpoints
create table if not exists public.sec_loops (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  template_id text,
  name text not null check (char_length(name) between 1 and 120),
  tier smallint not null check (tier between 1 and 6),
  schedule jsonb not null,
  start_time text not null default '09:00' check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  minutes smallint not null default 10 check (minutes between 1 and 240),
  action_type text not null,
  contact_email text check (contact_email is null or char_length(contact_email) <= 254),
  alert_days smallint[] not null default '{2,1,0}',
  status text not null default 'active' check (status in ('active','paused','ended')),
  started_on date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sec_loops_user on public.sec_loops(user_id);

create table if not exists public.sec_checkpoints (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  loop_id uuid not null references public.sec_loops(id) on delete cascade,
  due_on date not null,
  status text not null check (status in ('done','skipped','snoozed')),
  snoozed_to date,
  done_at timestamptz not null default now(),
  note_enc jsonb,
  unique (loop_id, due_on)
);
create index if not exists sec_checkpoints_user on public.sec_checkpoints(user_id, due_on);

-- Trial windows, insurance terms and other clocks with a hard end.
create table if not exists public.sec_cycles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  provider_name text not null check (char_length(provider_name) between 1 and 120),
  parent_network text,
  tier smallint not null check (tier between 1 and 6),
  start_on date not null,
  hard_expire_on date not null,
  overlap_days smallint not null default 3 check (overlap_days between 0 and 60),
  cooldown_days smallint not null default 0 check (cooldown_days between 0 and 1095),
  zero_lapse boolean not null default false,
  status text not null default 'planned' check (status in ('planned','active','completed','expired')),
  notes_enc jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (hard_expire_on >= start_on)
);
create index if not exists sec_cycles_user on public.sec_cycles(user_id);

-- ---------------------------------------------------------------- money, documents, submissions
create table if not exists public.sec_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  occurred_on date not null,
  kind text not null check (kind in ('income','expense','saving','refund','grant_award','fee')),
  category text not null default 'general' check (char_length(category) <= 60),
  loop_id uuid references public.sec_loops(id) on delete set null,
  submission_id uuid,
  enc jsonb not null,               -- amount, counterparty, memo
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sec_ledger_user on public.sec_ledger(user_id, occurred_on);

create table if not exists public.sec_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('grant','loan_application','insurance_claim','credit_dispute','benefit_application','other')),
  title text not null check (char_length(title) between 1 and 160),
  organization text check (char_length(organization) <= 160),
  status text not null default 'draft' check (status in ('draft','ready','submitted','awaiting','approved','denied','withdrawn')),
  due_on date,
  submitted_on date,
  decision_on date,
  portal_url text check (portal_url is null or portal_url ~ '^https://'),
  enc jsonb,                        -- amount requested, reference numbers, notes
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sec_submissions_user on public.sec_submissions(user_id, status);
alter table public.sec_ledger add constraint sec_ledger_submission_fk
  foreign key (submission_id) references public.sec_submissions(id) on delete set null;

create table if not exists public.sec_submission_events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  submission_id uuid not null references public.sec_submissions(id) on delete cascade,
  from_status text,
  to_status text not null,
  at timestamptz not null default now()
);

create table if not exists public.sec_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  storage_path text not null unique,
  doc_type text not null default 'other' check (doc_type in ('id','income','bank','tax','insurance','vehicle','housing','business','form','filled_form','letter','receipt','other')),
  size_bytes integer not null check (size_bytes between 1 and 26214400),
  submission_id uuid references public.sec_submissions(id) on delete set null,
  enc jsonb not null,               -- file name, mime type, notes
  created_at timestamptz not null default now()
);
create index if not exists sec_documents_user on public.sec_documents(user_id);

-- ---------------------------------------------------------------- actions, push, calendar feed
create table if not exists public.sec_action_status (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  action_key text not null check (char_length(action_key) <= 80),
  done_at timestamptz,
  dismissed boolean not null default false,
  primary key (user_id, action_key)
);

create table if not exists public.sec_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://'),
  p256dh text not null,
  auth_key text not null,
  device_label text check (char_length(device_label) <= 80),
  created_at timestamptz not null default now()
);

create table if not exists public.sec_calendar_feeds (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique,  -- sha256 hex of the secret feed token
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- audit ledger (append only)
create table if not exists public.sec_audit (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  at timestamptz not null default now(),
  action text not null check (action in ('insert','update','delete')),
  entity text not null,
  entity_id text
);
create index if not exists sec_audit_user on public.sec_audit(user_id, at desc);

create or replace function public.sec_audit_row()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  uid uuid;
  eid text;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  uid := (to_jsonb(r) ->> 'user_id')::uuid;
  eid := coalesce(to_jsonb(r) ->> 'id', to_jsonb(r) ->> 'action_key', to_jsonb(r) ->> 'user_id');
  insert into public.sec_audit(user_id, action, entity, entity_id)
    values (uid, lower(tg_op), tg_table_name, eid);
  return null;
end $$;

create or replace function public.sec_touch()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['sec_profile','sec_keyring','sec_vault','sec_loops','sec_checkpoints','sec_cycles',
    'sec_ledger','sec_submissions','sec_documents','sec_action_status','sec_push_subscriptions','sec_calendar_feeds']
  loop
    execute format('create or replace trigger %I after insert or update or delete on public.%I for each row execute function public.sec_audit_row()', t || '_audit', t);
  end loop;
  foreach t in array array['sec_profile','sec_keyring','sec_vault','sec_loops','sec_cycles','sec_ledger','sec_submissions']
  loop
    execute format('create or replace trigger %I before update on public.%I for each row execute function public.sec_touch()', t || '_touch', t);
  end loop;
end $$;

-- Record every status change of a submission in its own timeline.
create or replace function public.sec_submission_timeline()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.sec_submission_events(user_id, submission_id, from_status, to_status)
    values (new.user_id, new.id, case when tg_op = 'INSERT' then null else old.status end, new.status);
  end if;
  return null;
end $$;
create or replace trigger sec_submission_timeline after insert or update on public.sec_submissions
  for each row execute function public.sec_submission_timeline();

-- ---------------------------------------------------------------- row level security
do $$
declare t text;
begin
  foreach t in array array['sec_profile','sec_keyring','sec_vault','sec_loops','sec_checkpoints','sec_cycles',
    'sec_ledger','sec_submissions','sec_submission_events','sec_documents','sec_action_status',
    'sec_push_subscriptions','sec_calendar_feeds','sec_audit']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()) and (select public.sec_is_member()))', t || '_owner_select', t);
  end loop;
  -- full read/write for the owner on ordinary tables
  foreach t in array array['sec_profile','sec_keyring','sec_vault','sec_loops','sec_checkpoints','sec_cycles',
    'sec_ledger','sec_submissions','sec_documents','sec_action_status','sec_push_subscriptions','sec_calendar_feeds']
  loop
    execute format('create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()) and (select public.sec_is_member()))', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (user_id = (select auth.uid()) and (select public.sec_is_member())) with check (user_id = (select auth.uid()))', t || '_owner_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()) and (select public.sec_is_member()))', t || '_owner_delete', t);
  end loop;
end $$;
-- sec_audit and sec_submission_events: read-only to the owner, written only by triggers.

revoke all on public.sec_allowed_emails, public.sec_members from anon, authenticated;
revoke all on public.sec_audit, public.sec_submission_events from anon;
revoke insert, update, delete on public.sec_audit, public.sec_submission_events from authenticated;
do $$
declare t text;
begin
  foreach t in array array['sec_profile','sec_keyring','sec_vault','sec_loops','sec_checkpoints','sec_cycles',
    'sec_ledger','sec_submissions','sec_documents','sec_action_status','sec_push_subscriptions','sec_calendar_feeds']
  loop
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- encrypted document storage
insert into storage.buckets (id, name, public, file_size_limit)
values ('sec-docs', 'sec-docs', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = 26214400;

create policy sec_docs_select on storage.objects for select to authenticated
  using (bucket_id = 'sec-docs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.sec_is_member()));
create policy sec_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'sec-docs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.sec_is_member()));
create policy sec_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'sec-docs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.sec_is_member()));

-- ---------------------------------------------------------------- server functions
-- Calendar feed: the token is a secret in the feed URL. Returns only names, dates and times.
create or replace function public.sec_feed(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  uid uuid;
begin
  if p_token is null or char_length(p_token) < 32 then return null; end if;
  select f.user_id into uid from public.sec_calendar_feeds f
   where f.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  if uid is null then return null; end if;
  return jsonb_build_object(
    'timezone', (select p.timezone from public.sec_profile p where p.user_id = uid),
    'loops', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'tier', l.tier,
        'schedule', l.schedule, 'start_time', l.start_time, 'minutes', l.minutes, 'alert_days', l.alert_days,
        'started_on', l.started_on))
      from public.sec_loops l where l.user_id = uid and l.status = 'active'), '[]'::jsonb),
    'cycles', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'provider_name', c.provider_name,
        'start_on', c.start_on, 'hard_expire_on', c.hard_expire_on, 'overlap_days', c.overlap_days, 'zero_lapse', c.zero_lapse))
      from public.sec_cycles c where c.user_id = uid and c.status in ('planned','active')), '[]'::jsonb),
    'submissions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'due_on', s.due_on))
      from public.sec_submissions s where s.user_id = uid and s.due_on is not null
        and s.status in ('draft','ready')), '[]'::jsonb)
  );
end $$;
revoke all on function public.sec_feed(text) from public;
grant execute on function public.sec_feed(text) to anon, authenticated;

-- Daily reminders: holds the hash of the cron secret; only security definer code reads it.
create table if not exists public.sec_server_config (
  key text primary key,
  value text not null
);
alter table public.sec_server_config enable row level security;
revoke all on public.sec_server_config from anon, authenticated;

create or replace function public.sec_push_targets(p_secret text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  expected text;
begin
  select value into expected from public.sec_server_config where key = 'cron_secret_sha256';
  if expected is null or p_secret is null
     or encode(extensions.digest(p_secret, 'sha256'), 'hex') <> expected then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'user_id', m.user_id,
      'timezone', (select p.timezone from public.sec_profile p where p.user_id = m.user_id),
      'subscriptions', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_key))
          from public.sec_push_subscriptions s where s.user_id = m.user_id), '[]'::jsonb),
      'loops', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'schedule', l.schedule, 'alert_days', l.alert_days, 'started_on', l.started_on))
          from public.sec_loops l where l.user_id = m.user_id and l.status = 'active'), '[]'::jsonb),
      'done', coalesce((select jsonb_agg(jsonb_build_object('loop_id', c.loop_id, 'due_on', c.due_on))
          from public.sec_checkpoints c where c.user_id = m.user_id and c.due_on >= current_date - 1), '[]'::jsonb),
      'cycles', coalesce((select jsonb_agg(jsonb_build_object('start_on', c.start_on, 'hard_expire_on', c.hard_expire_on, 'overlap_days', c.overlap_days))
          from public.sec_cycles c where c.user_id = m.user_id and c.status in ('planned','active')), '[]'::jsonb),
      'submissions', coalesce((select jsonb_agg(jsonb_build_object('due_on', s.due_on))
          from public.sec_submissions s where s.user_id = m.user_id and s.due_on is not null and s.status in ('draft','ready')), '[]'::jsonb)
    )) from public.sec_members m
    where exists (select 1 from public.sec_push_subscriptions s where s.user_id = m.user_id)), '[]'::jsonb);
end $$;
revoke all on function public.sec_push_targets(text) from public;
grant execute on function public.sec_push_targets(text) to anon;

create or replace function public.sec_push_drop(p_secret text, p_endpoint text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare expected text;
begin
  select value into expected from public.sec_server_config where key = 'cron_secret_sha256';
  if expected is null or p_secret is null
     or encode(extensions.digest(p_secret, 'sha256'), 'hex') <> expected then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.sec_push_subscriptions where endpoint = p_endpoint;
end $$;
revoke all on function public.sec_push_drop(text, text) from public;
grant execute on function public.sec_push_drop(text, text) to anon;
