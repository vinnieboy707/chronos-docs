-- Row level security check for the Secretary tables, run against the real database.
-- Everything happens inside one DO block that always ends by raising an exception, so every
-- test row is rolled back. The exception message carries the results as JSON:
--   RLS_RESULTS {"passed": n, "failed": [...]}
do $rls$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  loop_a uuid;
  n int;
  passed int := 0;
  failed text[] := '{}';
  ok boolean;
begin
  insert into public.sec_allowed_emails(email) values ('rls-a@example.test'), ('rls-b@example.test');
  insert into auth.users(id, instance_id, aud, role, email) values
    (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rls-a@example.test'),
    (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rls-b@example.test');

  -- 1. the allowlist gate blocks other addresses
  ok := false;
  begin
    insert into auth.users(id, instance_id, aud, role, email)
      values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'intruder@example.test');
  exception when others then
    ok := sqlerrm like 'Sign-ups are closed%';
  end;
  if ok then passed := passed + 1; else failed := failed || 'gate did not block an unlisted address'; end if;

  -- 2. enrolment trigger made members and profiles
  select count(*) into n from public.sec_members where user_id in (a, b);
  if n = 2 then passed := passed + 1; else failed := failed || 'members not enrolled'; end if;

  -- 3. user A writes a loop and a ledger row
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.sec_loops(name, tier, schedule, action_type) values ('RLS test loop', 1, '{"type":"monthly","day":1}', 'submit_docs') returning id into loop_a;
  insert into public.sec_ledger(occurred_on, kind, enc) values (current_date, 'saving', '{"v":1,"iv":"x","ct":"y"}');
  select count(*) into n from public.sec_loops;
  if n = 1 then passed := passed + 1; else failed := failed || 'owner cannot read own loop'; end if;

  -- 4. user B sees nothing of A's and cannot change or claim it
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select count(*) into n from public.sec_loops;
  if n = 0 then passed := passed + 1; else failed := failed || 'other user can read loops'; end if;
  select count(*) into n from public.sec_ledger;
  if n = 0 then passed := passed + 1; else failed := failed || 'other user can read ledger'; end if;
  update public.sec_loops set name = 'hijacked' where id = loop_a;
  get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed || 'other user can update loop'; end if;
  delete from public.sec_loops where id = loop_a;
  get diagnostics n = row_count;
  if n = 0 then passed := passed + 1; else failed := failed || 'other user can delete loop'; end if;
  ok := false;
  begin
    insert into public.sec_loops(user_id, name, tier, schedule, action_type) values (a, 'forged', 1, '{"type":"monthly","day":1}', 'x');
  exception when others then ok := true;
  end;
  if ok then passed := passed + 1; else failed := failed || 'other user can insert rows owned by A'; end if;
  select count(*) into n from public.sec_audit;
  if n = 0 then passed := passed + 1; else failed := failed || 'other user can read audit'; end if;

  -- 5. audit ledger is read-only for its owner
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select count(*) into n from public.sec_audit where entity = 'sec_loops';
  if n >= 1 then passed := passed + 1; else failed := failed || 'audit row missing for owner'; end if;
  ok := false;
  begin
    insert into public.sec_audit(user_id, action, entity) values (a, 'insert', 'forged');
  exception when others then ok := true;
  end;
  if ok then passed := passed + 1; else failed := failed || 'owner can write audit'; end if;

  -- 6. anonymous visitors read nothing and can't use the cron functions without the secret
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  ok := false;
  begin
    select count(*) into n from public.sec_loops;
  exception when others then ok := true;
  end;
  if ok then passed := passed + 1; else failed := failed || 'anon can query sec_loops'; end if;
  if public.sec_feed('not-a-real-token-but-long-enough-0123456789') is null then passed := passed + 1; else failed := failed || 'feed answered a bad token'; end if;
  ok := false;
  begin
    perform public.sec_push_targets('wrong-secret');
  exception when others then ok := true;
  end;
  if ok then passed := passed + 1; else failed := failed || 'push targets answered a wrong secret'; end if;

  perform set_config('role', 'postgres', true);
  raise exception 'RLS_RESULTS %', json_build_object('passed', passed, 'failed', failed);
end
$rls$;
