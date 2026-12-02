-- Public calendar contents persist independently of Next's request/cache lifetime.
-- Only the scheduled worker can replace a complete, validated snapshot.
create schema if not exists private;
create table private.calendar_snapshot (
  id text primary key default 'team' check (id = 'team'),
  compressed text not null check (length(compressed) > 0),
  revision text not null check (revision ~ '^[a-f0-9]{64}$'),
  months jsonb not null check (jsonb_typeof(months) = 'object'),
  synced_at timestamptz not null,
  etag text,
  last_modified text
);
create table private.calendar_sync_state (
  id text primary key default 'team' check (id = 'team'),
  lease_token uuid,
  lease_until timestamptz,
  next_attempt_at timestamptz not null default now(),
  failures integer not null default 0 check (failures >= 0),
  last_error text,
  last_attempt_at timestamptz,
  check ((lease_token is null) = (lease_until is null))
);
insert into private.calendar_sync_state(id) values ('team');
alter table private.calendar_snapshot enable row level security;
alter table private.calendar_sync_state enable row level security;
revoke all on private.calendar_snapshot, private.calendar_sync_state from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, insert, update on private.calendar_snapshot, private.calendar_sync_state to service_role;

-- A tightly scoped public-data reader is the only definer function. Anonymous
-- access is intentional: this contains only the existing public Google feed.
-- It exposes no lease, error, or credential information and permits no writes.
create function private.calendar_read_month(p_month text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if p_month is null or p_month !~ '^(19|20)[0-9]{2}-(0[1-9]|1[0-2])$' then
    raise invalid_parameter_value using message = 'Choose a valid calendar month.';
  end if;
  select jsonb_build_object(
    'events', s.months -> p_month,
    'compressed', case when s.months ? p_month then null else s.compressed end,
    'revision', s.revision,
    'syncedAt', s.synced_at
  ) into result from private.calendar_snapshot s where s.id = 'team';
  return result;
end; $$;
revoke all on function private.calendar_read_month(text) from public;
grant usage on schema private to anon, authenticated;
grant execute on function private.calendar_read_month(text) to anon, authenticated, service_role;
create function public.calendar_read_month(p_month text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.calendar_read_month(p_month);
$$;
revoke all on function public.calendar_read_month(text) from public;
grant execute on function public.calendar_read_month(text) to anon, authenticated, service_role;

-- UPDATE's row lock makes claiming atomic across overlapping cron deliveries.
create function public.calendar_claim_sync() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare token uuid := gen_random_uuid(); result jsonb;
begin
  update private.calendar_sync_state
  set lease_token = token, lease_until = clock_timestamp() + interval '4 minutes',
      last_attempt_at = clock_timestamp()
  where id = 'team' and next_attempt_at <= clock_timestamp()
    and (lease_until is null or lease_until <= clock_timestamp());
  if not found then return null; end if;
  select jsonb_build_object(
    'token', token, 'revision', s.revision, 'compressed', s.compressed,
    'syncedAt', s.synced_at, 'etag', s.etag, 'lastModified', s.last_modified
  ) into result from (select 1) seed left join private.calendar_snapshot s on s.id = 'team';
  return result;
end; $$;
revoke all on function public.calendar_claim_sync() from public, anon, authenticated;
grant execute on function public.calendar_claim_sync() to service_role;

-- Snapshot replacement and lease release share one transaction. Fencing prevents
-- a worker that exceeded its lease from overwriting a newer worker's result.
create function public.calendar_publish_sync(p_token uuid, p_snapshot jsonb) returns timestamptz
language plpgsql security invoker set search_path = '' as $$
declare synced timestamptz := clock_timestamp(); started timestamptz;
begin
  select last_attempt_at into started from private.calendar_sync_state
  where id = 'team' and lease_token = p_token and lease_until > clock_timestamp() for update;
  if not found then raise exception 'Calendar sync lease expired or was replaced.' using errcode = '55000'; end if;
  if jsonb_typeof(p_snapshot -> 'months') is distinct from 'object'
    or nullif(p_snapshot ->> 'compressed', '') is null
    or coalesce(p_snapshot ->> 'revision', '') !~ '^[a-f0-9]{64}$' then
    raise invalid_parameter_value using message = 'Invalid calendar snapshot.';
  end if;
  if exists (select 1 from jsonb_each(p_snapshot -> 'months') m
    where m.key !~ '^(19|20)[0-9]{2}-(0[1-9]|1[0-2])$' or jsonb_typeof(m.value) <> 'array') then
    raise invalid_parameter_value using message = 'Invalid calendar month snapshot.';
  end if;
  insert into private.calendar_snapshot(id, compressed, revision, months, synced_at, etag, last_modified)
  values ('team', p_snapshot ->> 'compressed', p_snapshot ->> 'revision', p_snapshot -> 'months',
    synced, p_snapshot ->> 'etag', p_snapshot ->> 'lastModified')
  on conflict (id) do update set compressed = excluded.compressed, revision = excluded.revision,
    months = excluded.months, synced_at = excluded.synced_at, etag = excluded.etag, last_modified = excluded.last_modified;
  update private.calendar_sync_state set lease_token = null, lease_until = null,
    next_attempt_at = started + interval '4 minutes', failures = 0, last_error = null where id = 'team';
  return synced;
end; $$;
revoke all on function public.calendar_publish_sync(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.calendar_publish_sync(uuid, jsonb) to service_role;

create function public.calendar_fail_sync(p_token uuid, p_error text) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  update private.calendar_sync_state set lease_token = null, lease_until = null,
    next_attempt_at = clock_timestamp() + make_interval(mins => least(60, 5 * (2 ^ least(failures, 4))::integer)),
    failures = failures + 1, last_error = left(p_error, 500)
  where id = 'team' and lease_token = p_token and lease_until > clock_timestamp();
  return found;
end; $$;
revoke all on function public.calendar_fail_sync(uuid, text) from public, anon, authenticated;
grant execute on function public.calendar_fail_sync(uuid, text) to service_role;
