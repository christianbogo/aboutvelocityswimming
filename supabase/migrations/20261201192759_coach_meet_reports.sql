-- Coach authority is independent of other staff grants. Only confirmed owner
-- and exact team-domain identities may read this private qualification input.
create function private.is_coach() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from auth.users u where u.id = auth.uid()
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous, false)
      and (lower(u.email) = 'christiancutter02@gmail.com'
        or lower(u.email) ~ '^[^@[:space:]]+@velocity-swimming[.]com$')
  );
$$;
revoke all on function private.is_coach() from public, anon;
grant execute on function private.is_coach() to authenticated;

create function private.coach_snapshot(meet_date date, qualification_start date default null, qualification_end date default null)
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
    select s.* from private.velocity_rankable_swims s
    where exists (select 1 from roster r where r.times_athlete_id = s.athlete_id)
      and s.time_ms > 0 and s.course in ('SCY','LCM') and s.gender in ('F','M')
      and s.race_date ~ '^\d{4}-\d{2}-\d{2}$'
      and pg_input_is_valid(s.race_date, 'date')
      and s.race_date <= ((current_timestamp at time zone 'America/Los_Angeles')::date)::text
  ), categories as (
    select athlete_id, case when count(distinct gender) = 1 then min(gender) end as gender
    from history group by athlete_id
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
      'age',r.age
    ) order by r.full_name,r.id) from roster r left join categories c on c.athlete_id = r.times_athlete_id),'[]'::jsonb),
    'swims', coalesce((select jsonb_agg(jsonb_build_object(
      'id',s.id, 'athleteId',s.athlete_id, 'eventCode',s.event_code,
      'gender',s.gender, 'timeMs',s.time_ms, 'date',s.race_date,
      'meetName',coalesce(s.data#>>'{meet,name}','Unknown meet'),
      'officialAssumed',coalesce(s.data#>>'{sourceObservation,officialStatusAssumed}','false') = 'true',
      'sourceUrl',coalesce(s.data#>>'{sourceObservation,url}',s.data#>>'{meet,sourceUrl}')
    ) order by s.athlete_id,s.event_code,s.gender) from bests s),'[]'::jsonb),
    'latestSwimDate',(select max(race_date) from history)
  ) into answer;
  return answer;
end $$;
revoke all on function private.coach_snapshot(date,date,date) from public, anon;
grant execute on function private.coach_snapshot(date,date,date) to authenticated;

create function public.coach_snapshot(meet_date date, qualification_start date default null, qualification_end date default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.coach_snapshot(meet_date, qualification_start, qualification_end);
$$;
revoke all on function public.coach_snapshot(date,date,date) from public, anon;
grant execute on function public.coach_snapshot(date,date,date) to authenticated;
comment on function public.coach_snapshot(date,date,date) is 'Private live Coach report input: confirmed owner/team-domain only; active competitive roster and unflagged rankable bests with provenance. No contacts or birthdays.';
notify pgrst, 'reload schema';
