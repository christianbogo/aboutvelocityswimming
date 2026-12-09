-- Club and Masters careers are independent identities on the same roster athlete.
-- Existing Times links are unchanged; older writers omit Masters to preserve it.
alter table public.workshare_athletes
  add column masters_athlete_id text references public.masters_athletes(id) on delete set null;
create index workshare_athletes_masters_athlete_id_idx
  on public.workshare_athletes(masters_athlete_id) where masters_athlete_id is not null;
comment on column public.workshare_athletes.masters_athlete_id is
  'Optional Masters career identity. Independent of the club career in times_athlete_id.';

create or replace function private.workshare_account_snapshot(account_id text) returns jsonb language sql stable
security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'fullName', a.full_name, 'isArchived', a.is_archived,
    'requireWorkshare', a.require_workshare, 'workshareNote', a.workshare_note,
    'currentSeason', a.current_season,
    'generalHoursRequired', a.general_hours_required,
    'starlightHoursRequired', a.starlight_hours_required,
    'appleCapitalHoursRequired', a.apple_capital_hours_required,
    'updatedAt', a.updated_at,
    'emails', coalesce((select jsonb_agg(e.email order by e.email) from public.workshare_account_emails e where e.account_id = a.id), '[]'::jsonb),
    'athletes', coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'fullName', r.full_name, 'trainingGroup', r.training_group,
      'timesAthleteId', r.times_athlete_id, 'mastersAthleteId', r.masters_athlete_id, 'isArchived', r.is_archived
    ) order by r.full_name, r.id) from public.workshare_athletes r where r.account_id = a.id), '[]'::jsonb)
  ) from public.workshare_accounts a where a.id = account_id;
$$;

create or replace function private.save_workshare_account_legacy(input jsonb) returns jsonb language plpgsql
security invoker set search_path = '' as $$
#variable_conflict use_variable
declare
  account_id text;
  account_version timestamptz;
  athlete jsonb;
  athlete_id text;
  kept_ids text[] := array[]::text[];
  key text;
begin
  if current_user not in ('postgres', 'service_role') and not private.is_workshare_staff() then
    raise insufficient_privilege using message = 'Administrator access required';
  end if;
  if jsonb_typeof(input) is distinct from 'object' or input - array[
    'id','fullName','emails','athletes','currentSeason','generalHoursRequired',
    'starlightHoursRequired','appleCapitalHoursRequired','isArchived','updatedAt'
  ] <> '{}'::jsonb then
    raise check_violation using message = 'Invalid account fields';
  end if;
  if jsonb_typeof(input->'fullName') is distinct from 'string'
    or length(btrim(input->>'fullName')) not between 1 and 200
    or jsonb_typeof(input->'isArchived') is distinct from 'boolean'
    or jsonb_typeof(input->'emails') is distinct from 'array'
    or jsonb_typeof(input->'athletes') is distinct from 'array' then
    raise check_violation using message = 'Account name, emails, athletes and archive status are required';
  end if;
  if jsonb_array_length(input->'emails') > 100 or jsonb_array_length(input->'athletes') > 100 then
    raise check_violation using message = 'Use at most 100 emails and 100 athletes per account';
  end if;
  if exists(select 1 from jsonb_array_elements(input->'emails') e
    where jsonb_typeof(e) <> 'string' or length(btrim(e#>>'{}')) > 254
      or btrim(e#>>'{}') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise check_violation using message = 'Enter valid account emails';
  end if;
  if not input ? 'currentSeason' or jsonb_typeof(input->'currentSeason') not in ('null', 'string')
    or length(btrim(input->>'currentSeason')) > 100 then
    raise check_violation using message = 'Enter a season of at most 100 characters or null';
  end if;
  foreach key in array array['generalHoursRequired','starlightHoursRequired','appleCapitalHoursRequired'] loop
    if not input ? key or jsonb_typeof(input->key) not in ('null','number') then
      raise check_violation using message = 'Required hours must be a number or null';
    end if;
    if jsonb_typeof(input->key) = 'number' and (
      (input->>key)::numeric not between 0 and 10000
      or (input->>key)::numeric <> round((input->>key)::numeric, 2)
    ) then
      raise check_violation using message = 'Required hours must be between 0 and 10000 with at most two decimal places';
    end if;
  end loop;

  if input ? 'id' then
    if jsonb_typeof(input->'id') is distinct from 'string' or length(input->>'id') not between 1 and 1500
      or jsonb_typeof(input->'updatedAt') is distinct from 'string' or length(input->>'updatedAt') > 100 then
      raise check_violation using message = 'An existing account requires its ID and updatedAt version';
    end if;
    account_id := input->>'id';
    select a.updated_at into account_version from public.workshare_accounts a where a.id = account_id for update;
    if not found then raise no_data_found using message = 'Account no longer exists'; end if;
    if account_version is distinct from (input->>'updatedAt')::timestamptz then
      raise serialization_failure using message = 'This account changed. Reload it before saving.';
    end if;
    update public.workshare_accounts a set full_name = btrim(input->>'fullName'),
      is_archived = (input->>'isArchived')::boolean,
      current_season = nullif(btrim(input->>'currentSeason'), ''),
      general_hours_required = (input->>'generalHoursRequired')::numeric,
      starlight_hours_required = (input->>'starlightHoursRequired')::numeric,
      apple_capital_hours_required = (input->>'appleCapitalHoursRequired')::numeric
      where a.id = account_id;
  else
    if input ? 'updatedAt' then raise check_violation using message = 'New accounts cannot specify a version'; end if;
    insert into public.workshare_accounts(full_name,is_archived,current_season,general_hours_required,starlight_hours_required,apple_capital_hours_required)
    values(btrim(input->>'fullName'),(input->>'isArchived')::boolean,nullif(btrim(input->>'currentSeason'), ''),
      (input->>'generalHoursRequired')::numeric,(input->>'starlightHoursRequired')::numeric,(input->>'appleCapitalHoursRequired')::numeric)
    returning id into account_id;
  end if;

  delete from public.workshare_account_emails e where e.account_id = account_id;
  insert into public.workshare_account_emails(account_id,email)
    select distinct account_id, lower(btrim(e#>>'{}')) from jsonb_array_elements(input->'emails') e;

  for athlete in select value from jsonb_array_elements(input->'athletes') loop
    if jsonb_typeof(athlete) is distinct from 'object' or athlete - array[
      'id','fullName','trainingGroup','timesAthleteId','mastersAthleteId','isArchived'
    ] <> '{}'::jsonb or jsonb_typeof(athlete->'fullName') is distinct from 'string'
      or length(btrim(athlete->>'fullName')) not between 1 and 200
      or jsonb_typeof(athlete->'trainingGroup') is distinct from 'string'
      or length(btrim(athlete->>'trainingGroup')) > 100
      or jsonb_typeof(athlete->'isArchived') is distinct from 'boolean'
      or not athlete ? 'timesAthleteId' or jsonb_typeof(athlete->'timesAthleteId') not in ('null','string')
      or (jsonb_typeof(athlete->'timesAthleteId') = 'string' and length(btrim(athlete->>'timesAthleteId')) not between 1 and 1500)
      or (athlete ? 'mastersAthleteId' and jsonb_typeof(athlete->'mastersAthleteId') not in ('null','string'))
      or (jsonb_typeof(athlete->'mastersAthleteId') = 'string' and length(btrim(athlete->>'mastersAthleteId')) not between 1 and 1500) then
      raise check_violation using message = 'Invalid athlete fields';
    end if;
    if athlete ? 'id' then
      athlete_id := athlete->>'id';
      if jsonb_typeof(athlete->'id') is distinct from 'string' or length(athlete_id) not between 1 and 1500
        or athlete_id = any(kept_ids) then
        raise check_violation using message = 'Athlete IDs must be distinct valid IDs';
      end if;
      update public.workshare_athletes r set full_name = btrim(athlete->>'fullName'), training_group = btrim(athlete->>'trainingGroup'),
        times_athlete_id = athlete->>'timesAthleteId',
        masters_athlete_id = case when athlete ? 'mastersAthleteId' then athlete->>'mastersAthleteId' else r.masters_athlete_id end,
        is_archived = (athlete->>'isArchived')::boolean
        where r.id = athlete_id and r.account_id = account_id;
      if not found then raise check_violation using message = 'Athlete does not belong to this account'; end if;
    else
      insert into public.workshare_athletes(account_id,full_name,training_group,times_athlete_id,masters_athlete_id,is_archived)
        values(account_id,btrim(athlete->>'fullName'),btrim(athlete->>'trainingGroup'),athlete->>'timesAthleteId',athlete->>'mastersAthleteId',(athlete->>'isArchived')::boolean)
        returning id into athlete_id;
    end if;
    kept_ids := array_append(kept_ids, athlete_id);
  end loop;
  delete from public.workshare_athletes r where r.account_id = account_id and not r.id = any(kept_ids);
  return private.workshare_account_snapshot(account_id);
end;
$$;

notify pgrst, 'reload schema';
