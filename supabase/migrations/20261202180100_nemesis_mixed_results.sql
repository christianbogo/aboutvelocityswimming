-- An X result (e.g. a mixed event) can coexist with a swimmer's F or M results.
-- Keep each swim's recorded category. When there is one known F/M category, use
-- its races; X alone is also a valid cohort. Conflicting F and M remain unresolved.
select pg_advisory_xact_lock(hashtext('velocity-athlete-comparisons'));

do $migration$
declare
  definition text := pg_get_functiondef('private.refresh_athlete_comparisons(integer)'::regprocedure);
  old_join text := $old$join (select athlete_id from pg_temp.nemesis_batch_races group by athlete_id having min(gender) = max(gender)) eligible using(athlete_id)$old$;
  new_join text := $new$join (
        select athlete_id, coalesce(min(gender) filter (where gender in ('F','M')), 'X') as gender
        from pg_temp.nemesis_batch_races
        group by athlete_id
        having count(distinct gender) filter (where gender in ('F','M')) <= 1
      ) eligible using(athlete_id, gender)$new$;
begin
  if strpos(definition, old_join) = 0 then
    raise exception 'Nemesis profile selection changed. Review its cohort join before applying.';
  end if;
  execute replace(definition, old_join, new_join);
end
$migration$;

-- Rebuild only swimmers affected by the previous cohort rule. The worker
-- propagates their newly available bests to other swimmers in the same events.
with affected as materialized (
  select s.athlete_id
  from public.unflagged_times_swims s
  join public.public_athletes a on a.id = s.athlete_id
  join public.public_times_teams t on t.id = s.times_team
  where s.times_status = 'OK' and s.times_time > 0
    and not s.times_relay and s.times_leg is null and not s.times_split
    and s.times_course in ('SCY','LCM','SCM') and s.times_event !~ '^25_'
    and s.times_gender in ('F','M','X') and private.comparison_age_group(s.times_age) is not null
    and s.swim_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
    and s.swim_date < ((current_timestamp at time zone 'America/Los_Angeles')::date + 1)::text
  group by s.athlete_id
  having bool_or(s.times_gender = 'X')
    and count(distinct s.times_gender) filter (where s.times_gender in ('F','M')) = 1
), enqueue as (
  insert into private.athlete_comparison_dirty(athlete_id)
  select athlete_id from affected on conflict do nothing
)
delete from public.athlete_comparison_snapshots s
using affected a where s.athlete_id = a.athlete_id;
