import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { localDatabaseContainer } from "../scripts/local-supabase.mjs";

const container = localDatabaseContainer();

function query(sql) {
  const label = execFileSync("docker", ["inspect", "--format", '{{index .Config.Labels "com.supabase.cli.project"}}', container], { encoding: "utf8", timeout: 20000 }).trim();
  assert.ok(label && label !== "<no value>", "Calendar fixtures require a labeled local Supabase container.");
  return execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], {
    input: sql, encoding: "utf8", timeout: 60000,
  });
}

test("calendar snapshot permissions, leases, atomic replacement, and retry backoff", () => {
  const output = query(`
begin;
truncate private.calendar_snapshot, private.calendar_sync_state;
insert into private.calendar_sync_state(id) values ('team');
create temp table calendar_test_claim (token uuid, old_token uuid);
insert into calendar_test_claim values (null, null);
grant all on calendar_test_claim to service_role;

set local role anon;
do $$ begin
  assert public.calendar_read_month('2026-12') is null, 'An unseeded calendar must not look like an empty schedule';
  assert not has_table_privilege(current_user, 'private.calendar_sync_state', 'SELECT');
  assert not has_table_privilege(current_user, 'private.calendar_snapshot', 'UPDATE');
  assert not has_function_privilege(current_user, 'public.calendar_claim_sync()', 'EXECUTE');
  begin
    perform public.calendar_claim_sync();
    raise exception 'Anonymous writes unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin
    perform public.calendar_read_month('2026-99');
    raise exception 'Invalid calendar month unexpectedly accepted';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
set local role authenticated;
do $$ begin
  assert public.calendar_read_month('2026-12') is null;
  assert not has_function_privilege(current_user, 'public.calendar_publish_sync(uuid,jsonb)', 'EXECUTE');
  assert not has_function_privilege(current_user, 'public.calendar_fail_sync(uuid,text)', 'EXECUTE');
end $$;
reset role;

set local role service_role;
update calendar_test_claim set token = (public.calendar_claim_sync()->>'token')::uuid;
do $$ begin
  assert (select token is not null from calendar_test_claim), 'A worker must acquire the initial lease';
  assert public.calendar_claim_sync() is null, 'An overlapping delivery must not acquire the lease';
end $$;
select public.calendar_publish_sync(token, jsonb_build_object(
  'compressed','first-feed','revision',repeat('a',64),'etag','etag-1',
  'months',jsonb_build_object('2026-12',jsonb_build_array(jsonb_build_object('id','original')))
)) from calendar_test_claim;
do $$ begin
  assert public.calendar_claim_sync() is null, 'Successful sync cooldown prevents duplicate fetches';
  assert (select failures = 0 and lease_token is null from private.calendar_sync_state);
end $$;
reset role;

set local role anon;
do $$ declare value jsonb; begin
  value := public.calendar_read_month('2026-12');
  assert value#>>'{events,0,id}' = 'original';
  assert value->>'compressed' is null, 'Warm months should never transfer the entire feed';
  assert value->>'syncedAt' is not null;
  assert not value ? 'leaseToken' and not value ? 'lastError';
  value := public.calendar_read_month('1999-01');
  assert value->>'events' is null and value->>'compressed' = 'first-feed', 'Historic reads use the saved feed';
end $$;
reset role;

-- Each failed attempt backs off while leaving the last successful data intact.
do $$ declare n integer; expected integer; acquired jsonb; delay_minutes numeric; begin
  for n in 1..6 loop
    update private.calendar_sync_state set next_attempt_at = clock_timestamp() - interval '1 second';
    set local role service_role;
    acquired := public.calendar_claim_sync();
    assert acquired->>'etag' = 'etag-1' and acquired->>'compressed' = 'first-feed';
    assert public.calendar_fail_sync((acquired->>'token')::uuid, 'upstream timed out');
    assert public.calendar_claim_sync() is null, 'Failure cooldown should stop immediate retries';
    assert public.calendar_read_month('2026-12')#>>'{events,0,id}' = 'original';
    reset role;
    select extract(epoch from next_attempt_at - clock_timestamp()) / 60 into delay_minutes from private.calendar_sync_state;
    expected := least(60, 5 * (2 ^ (n - 1))::integer);
    assert delay_minutes between expected - 0.1 and expected, 'Unexpected exponential backoff';
  end loop;
end $$;

-- A timed-out worker cannot publish or fail a replacement worker's lease.
update private.calendar_sync_state set next_attempt_at = clock_timestamp() - interval '1 second';
set local role service_role;
update calendar_test_claim set old_token = (public.calendar_claim_sync()->>'token')::uuid;
reset role;
update private.calendar_sync_state set lease_until = clock_timestamp() - interval '1 second';
set local role service_role;
update calendar_test_claim set token = (public.calendar_claim_sync()->>'token')::uuid;
do $$ begin
  assert (select token <> old_token from calendar_test_claim);
  assert not public.calendar_fail_sync((select old_token from calendar_test_claim), 'late error');
  begin
    perform public.calendar_publish_sync((select old_token from calendar_test_claim), '{}'::jsonb);
    raise exception 'Expired worker unexpectedly published';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    perform public.calendar_publish_sync((select token from calendar_test_claim), jsonb_build_object('revision',repeat('b',64),'compressed','bad','months',jsonb_build_object('2026-12','wrong')));
    raise exception 'Invalid snapshot unexpectedly published';
  exception when invalid_parameter_value then null; end;
  assert public.calendar_read_month('2026-12')#>>'{events,0,id}' = 'original', 'Invalid publish must preserve last successful snapshot';
end $$;
select public.calendar_publish_sync(token, jsonb_build_object(
  'compressed','second-feed','revision',repeat('b',64),
  'months',jsonb_build_object('2026-12','[]'::jsonb)
)) from calendar_test_claim;
do $$ begin
  assert public.calendar_read_month('2026-12')->'events' = '[]'::jsonb, 'Deleted events must disappear after atomic replacement';
  assert public.calendar_read_month('1999-01')->>'compressed' = 'second-feed';
  assert (select failures = 0 and last_error is null and lease_token is null from private.calendar_sync_state);
end $$;
reset role;
rollback;
select 'Calendar storage checks passed';
`);
  assert.match(output, /Calendar storage checks passed/);
});
