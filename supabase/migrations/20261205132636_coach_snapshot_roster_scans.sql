-- Bound live Coach history reads to the current competitive roster.
-- Preserve qualification, provenance, age inference and authorization.
create or replace function private.coach_snapshot(meet_date date, qualification_start date default null, qualification_end date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare answer jsonb;
begin
  if auth.uid() is null or not private.is_coach() then
    raise exception 'Coach access required' using errcode = '42501';
  end if;
  if meet_date is null or (qualification_start is not null and qualification_end is not null and qualification_start > qualification_end) then
    raise exception 'Invalid meet dates' using errcode = '22023';
  end if;
  with roster as materialized (
    select r.id, r.full_name, r.training_group, r.times_athlete_id,
      a.data->>'gender' as gender,
      case when a.data->>'dob' ~ '^\d{4}-\d{2}-\d{2}$'
        and pg_input_is_valid(a.data->>'dob', 'date')
        then extract(year from age(meet_date, (a.data->>'dob')::date))::integer end as age
    from public.workshare_athletes r
    join public.workshare_accounts account on account.id = r.account_id
    left join public.athletes a on a.id = r.times_athlete_id
    where not r.is_archived and not account.is_archived
      and r.training_group in ('Prep', 'Age Groupers', 'Juniors', 'Seniors')
  ), history as materialized (
    -- Keep each read constrained to one linked athlete. Flattening this into
    -- a semi-join can scan/hash the whole archive before filtering the roster.
    -- Deduplicate links so one swimmer's history is never read more than once.
    select s.*
    from (select distinct times_athlete_id from roster where times_athlete_id is not null) r
    cross join lateral (
      select s.* from private.velocity_rankable_swims s
      where s.athlete_id = r.times_athlete_id
        and s.time_ms > 0 and s.course in ('SCY','SCM','LCM') and s.gender in ('F','M')
        and s.race_date ~ '^\d{4}-\d{2}-\d{2}$'
        and pg_input_is_valid(s.race_date, 'date')
        and s.race_date <= ((current_timestamp at time zone 'America/Los_Angeles')::date)::text
      offset 0 -- Preserve the parameterized athlete-index scan without limiting results.
    ) s
  ), categories as (
    select athlete_id, case when count(distinct gender) = 1 then min(gender) end as gender
    from history group by athlete_id
  ), meet_ages as (
    select distinct h.athlete_id, h.race_date::date as raced_on,
      case when h.data->>'ageAtSwim' ~ '^[1-9][0-9]?$'
        then (h.data->>'ageAtSwim')::integer end as recorded_age,
      case when pg_input_is_valid(md.starts_on,'date')
        and md.starts_on ~ '^\d{4}-\d{2}-\d{2}$'
        and md.starts_on <= h.race_date and h.race_date <= md.ends_on
        then md.starts_on::date end as started_on
    from history h
    join public.meets m on m.id = h.data#>>'{meet,id}'
    cross join lateral (select coalesce(m.data->>'startsOn',m.data->>'startDate') as starts_on,
      coalesce(m.data->>'endsOn',m.data->>'endDate') as ends_on) md
  ), birth_bounds as (
    -- Imported ages may describe meet day one or the actual race day.
    -- Their combined interval conservatively includes either convention.
    select athlete_id,
      max((started_on - make_interval(years => recorded_age + 1))::date + 1) as earliest,
      min((raced_on - make_interval(years => recorded_age))::date) as latest
    from meet_ages where recorded_age is not null and started_on is not null
    group by athlete_id
  ), age_bounds as (
    select athlete_id, extract(year from age(meet_date, latest))::integer as youngest,
      extract(year from age(meet_date, earliest))::integer as oldest
    from birth_bounds where earliest <= latest and latest <= meet_date
  ), bests as (
    select distinct on (s.athlete_id, s.event_code, s.gender) s.*
    from history s
    where (qualification_start is null or s.race_date >= qualification_start::text)
      and (qualification_end is null or s.race_date <= qualification_end::text)
    order by s.athlete_id, s.event_code, s.gender, s.time_ms, s.race_date desc, s.id
  )
  select jsonb_build_object(
    'athletes', coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id, 'athleteId',r.times_athlete_id, 'name',r.full_name, 'group',r.training_group,
      'gender',case when r.gender in ('F','M') then r.gender else c.gender end,
      'age',coalesce(r.age,case when ab.youngest = ab.oldest then ab.youngest end),
      'ageMin',coalesce(r.age,ab.youngest), 'ageMax',coalesce(r.age,ab.oldest)
    ) order by r.full_name,r.id) from roster r
    left join categories c on c.athlete_id = r.times_athlete_id
    left join age_bounds ab on ab.athlete_id = r.times_athlete_id),'[]'::jsonb),
    'swims', coalesce((select jsonb_agg(jsonb_build_object(
      'id',s.id, 'athleteId',s.athlete_id, 'eventCode',s.event_code,
      'gender',s.gender, 'timeMs',s.time_ms, 'date',s.race_date,
      'meetName',coalesce(s.data#>>'{meet,name}','Unknown meet'),
      'officialAssumed',coalesce(s.data#>>'{sourceObservation,officialStatusAssumed}','false') = 'true',
      'sourceUrl',coalesce(s.data#>>'{sourceObservation,evidenceUrl}',s.data#>>'{sourceObservation,sourceUrl}',s.data#>>'{sourceObservation,url}',s.data#>>'{meet,sourceUrl}')
    ) order by s.athlete_id,s.event_code,s.gender) from bests s),'[]'::jsonb),
    'latestSwimDate',(select max(race_date) from history)
  ) into answer;
  return answer;
end $$;
