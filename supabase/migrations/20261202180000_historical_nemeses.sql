-- Version 2 uses every published season. Never serve time-windowed v1 snapshots
-- during the backfill. The existing minute worker and transaction lock are reused.
select pg_advisory_xact_lock(hashtext('velocity-athlete-comparisons'));
drop policy eligible_snapshot on public.athlete_comparison_snapshots;
truncate public.athlete_comparison_snapshots, private.athlete_comparison_bests;
alter table public.athlete_comparison_snapshots
  drop column similar_matches, drop column window_start, drop column window_end,
  alter column algorithm_version set default 2,
  add column top_events jsonb not null default '[]';
create index athlete_comparison_snapshot_dependencies
  on public.athlete_comparison_snapshots using gin(athlete_revisions);
alter table private.athlete_comparison_bests
  drop constraint athlete_comparison_bests_pkey,
  add primary key (athlete_id, course, event, gender, age_group),
  add column swim_id text not null, add column swim_date text not null, add column age integer not null;
drop table private.athlete_comparison_starts;
drop index private.athlete_comparison_nearest;
create index athlete_comparison_event_peers
  on private.athlete_comparison_bests(course, event, gender, age_group, time_ms, athlete_id);
alter table public.athlete_comparison_state add column rebuilding_all boolean not null default false;

create policy eligible_snapshot on public.athlete_comparison_snapshots for select to anon,authenticated using (
  algorithm_version = 2
  and visibility_revision = (select visibility_revision from public.athlete_comparison_state where id)
  and exists(select 1 from public.public_athletes a where a.id = athlete_comparison_snapshots.athlete_id)
  and not exists (
    select 1 from jsonb_each_text(athlete_revisions) v
    left join public.athlete_comparison_revisions r on r.athlete_id = v.key
    where coalesce(r.revision, 0) <> v.value::bigint
  )
  and not exists (
    select 1 from jsonb_array_elements(nemeses) m
    where not exists (select 1 from public.public_athletes a where a.id = m->>'athleteId')
  )
);

-- Cut edits affect event selection but do not require rereading swims.
create trigger invalidate_nemesis_standards after insert or update or delete or truncate on public.standards
  for each statement execute function private.invalidate_comparisons('rankings');
create trigger invalidate_nemesis_cuts after insert or update or delete or truncate on public.standard_cuts
  for each statement execute function private.invalidate_comparisons('rankings');

-- Lock an existing queue entry on republication. A concurrent worker deleting it
-- must finish first, or it observes the new source rows after our commit.
create or replace function private.queue_comparison_athlete() returns trigger
language plpgsql security definer set search_path='' as $$
declare old_id text; new_id text;
begin
  if tg_op <> 'INSERT' then
    if tg_table_name = 'public_swims' then old_id := old.athlete_id; else old_id := old.id; end if;
    perform private.bump_comparison_revision(old_id);
  end if;
  if tg_op <> 'DELETE' then
    if tg_table_name = 'public_swims' then new_id := new.athlete_id; else new_id := new.id; end if;
    if old_id is not null and old_id <> new_id then perform private.bump_comparison_revision(new_id); end if;
  end if;
  insert into private.athlete_comparison_dirty
    select distinct id from unnest(array[old_id, new_id]) id where id is not null order by id
    on conflict (athlete_id) do update set athlete_id = excluded.athlete_id;
  return null;
end $$;

-- An athlete's career best in each event/course can come from any year.
-- Rank those performances across distances using the standard in force on race day.
create or replace function private.calculate_athlete_comparisons(target text, selected_course text)
returns jsonb language sql stable security invoker set search_path = '' as $$
with career_bests as materialized (
  select distinct on (b.course, b.event) b.*
  from private.athlete_comparison_bests b
  where b.athlete_id = target and (selected_course = 'ALL' or b.course = selected_course)
  order by b.course, b.event, b.time_ms, b.swim_date desc, b.swim_id
), strengths as (
  select b.*, achieved.tier_strength, achieved.margin,
    (1 + peers.faster)::numeric / (1 + peers.total) as cohort_standing
  from career_bests b
  left join lateral (
    select array_position(array['B','BB','A','AA','AAA','AAAA'], c.tier) as tier_strength,
      (c.time_ms - b.time_ms)::numeric / c.time_ms as margin
    from public.standards s join public.standard_cuts c on c.standard_id = s.id
    where s.data->>'governingBody' = 'USA_Swimming' and s.data->>'category' = 'motivational'
      and coalesce(s.data->>'standardType','age-group') = 'age-group'
      and coalesce(s.data->>'name','') !~* 'open water'
      and b.swim_date between s.data->>'effectiveDate' and s.data->>'expirationDate'
      and c.course = b.course and c.event_code = b.event || '_' || b.course and c.gender = b.gender
      and c.age_group <> 'Open' and public.ies_times_age_range(c.age_group) @> b.age
      and c.time_ms >= b.time_ms and c.tier in ('B','BB','A','AA','AAA','AAAA')
    order by tier_strength desc, s.data->>'effectiveDate' desc, s.id, c.time_ms desc
    limit 1
  ) achieved on true
  cross join lateral (
    select count(*) as total, count(*) filter (where p.time_ms < b.time_ms) as faster
    from private.athlete_comparison_bests p
    where p.event = b.event and p.course = b.course and p.gender = b.gender and p.age_group = b.age_group
  ) peers
), top_events as materialized (
  select s.*, row_number() over (
    order by tier_strength desc nulls last, margin desc nulls last, cohort_standing,
      substring(event from '^[0-9]+')::integer, event, course
  ) as position
  from strengths s
  order by position limit 3
), matches as (
  select p.athlete_id, e.event, e.course, e.time_ms as your_time, p.time_ms as their_time,
    100 * abs(p.time_ms - e.time_ms)::numeric / e.time_ms as gap
  from top_events e join private.athlete_comparison_bests p
    on p.event = e.event and p.course = e.course and p.gender = e.gender and p.age_group = e.age_group
  where p.athlete_id <> target
), scored as (
  select athlete_id, count(*) as shared_events, avg(gap) as average_gap,
    sum(100 / (1 + gap / 5)) / (select count(*) from top_events) as quality,
    (array_agg(jsonb_build_object('event',event,'course',course,'yourTime',your_time,'theirTime',their_time)
      order by gap, event, course))[1] as closest
  from matches group by athlete_id
), winners as (
  select s.*, row_number() over (order by quality desc, shared_events desc, average_gap, athlete_id) as position
  from scored s order by position limit 5
)
select jsonb_build_object(
  'topEvents', coalesce((select jsonb_agg(jsonb_build_object('event',event,'course',course) order by position)
    from top_events), '[]'::jsonb),
  'nemeses', coalesce((select jsonb_agg(jsonb_build_object('athleteId',athlete_id,'qualityScore',round(quality,1),
    'sharedEvents',shared_events,'averageGapPercent',round(average_gap,2),'closestEvent',closest) order by position)
    from winners), '[]'::jsonb)
);
$$;
revoke all on function private.calculate_athlete_comparisons(text,text) from public, anon, authenticated;

create or replace function private.refresh_athlete_comparisons(batch_size integer default 25) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  today date := (current_timestamp at time zone 'America/Los_Angeles')::date;
  last_day date; revision bigint; consumed bigint[]; rebuild boolean; full_backfill boolean;
  ids text[]; aid text; comparison_course text; result jsonb;
  snapshots integer := 0;
begin
  if batch_size is null or batch_size not between 1 and 100 then raise exception 'Batch size must be between 1 and 100'; end if;
  if not pg_try_advisory_xact_lock(hashtext('velocity-athlete-comparisons')) then return jsonb_build_object('busy',true); end if;
  perform set_config('velocity.comparison_invalidated', '', true);
  -- Read the revision and its committed changes in one statement snapshot.
  select s.visibility_revision, s.profile_day, s.rebuilding_all, c.transactions, c.rebuild
    into revision, last_day, full_backfill, consumed, rebuild
    from public.athlete_comparison_state s cross join (
      select array_agg(transaction_id) as transactions, bool_or(rebuild_features) as rebuild
      from private.athlete_comparison_changes
    ) c where s.id;

  if rebuild then
    -- Initial population, moderation and broad visibility changes. Include old
    -- profiles so withdrawn athletes are cleaned up, even after a truncation.
    insert into private.athlete_comparison_dirty
      select distinct athlete_id from public.public_swims
      union select athlete_id from private.athlete_comparison_profiles
      union select athlete_id from public.athlete_comparison_snapshots on conflict do nothing;
    full_backfill := true;
    update public.athlete_comparison_state set rebuilding_all = true where id;
  end if;
  if consumed is not null then
    insert into private.athlete_comparison_jobs
      select athlete_id from private.athlete_comparison_profiles
      union select athlete_id from private.athlete_comparison_dirty
      union select athlete_id from public.athlete_comparison_snapshots on conflict do nothing;
    delete from private.athlete_comparison_changes where transaction_id = any(consumed);
  end if;

  -- Previously future-dated results can become eligible without a source edit.
  -- Only these athletes need refresh, even if the worker was offline for days.
  if last_day is distinct from today then
    if last_day < today and not coalesce(rebuild, false) then
      insert into private.athlete_comparison_dirty
        select distinct athlete_id from public.public_swims
        where swim_date >= (last_day + 1)::text and swim_date < (today + 1)::text on conflict do nothing;
    end if;
    update public.athlete_comparison_state set profile_day = today where id;
  end if;

  with taken as (
    delete from private.athlete_comparison_dirty where athlete_id in (
      select athlete_id from private.athlete_comparison_dirty order by athlete_id limit batch_size for update
    ) returning athlete_id
  ) select array_agg(athlete_id) into ids from taken;
  if ids is not null then
    if not full_backfill then
      create temporary table if not exists nemesis_previous_bests (
        athlete_id text, course text, event text, gender text, age_group text, time_ms bigint
      ) on commit drop;
      truncate pg_temp.nemesis_previous_bests;
      insert into pg_temp.nemesis_previous_bests
        select athlete_id, course, event, gender, age_group, time_ms
        from private.athlete_comparison_bests where athlete_id = any(ids);
    end if;
    insert into private.athlete_comparison_versions
      select target_id, coalesce(r.revision,0) from unnest(ids) target_id
      left join public.athlete_comparison_revisions r on r.athlete_id = target_id
      on conflict(athlete_id) do update set revision = excluded.revision;
    delete from private.athlete_comparison_bests where athlete_id = any(ids);
    delete from private.athlete_comparison_profiles where athlete_id = any(ids);

    create temporary table if not exists nemesis_batch_races (
      athlete_id text, course text, event text, gender text, age_group text,
      age integer, swim_id text, swim_date text, time_ms bigint
    ) on commit drop;
    truncate pg_temp.nemesis_batch_races;
    insert into pg_temp.nemesis_batch_races
      select s.athlete_id, s.times_course, s.times_event, s.times_gender, private.comparison_age_group(s.times_age),
        s.times_age, s.id, left(s.swim_date,10), s.times_time
      from public.public_swims s join public.public_athletes a on a.id = s.athlete_id
      join public.public_times_teams t on t.id = s.times_team
      where s.athlete_id = any(ids) and s.times_status = 'OK' and s.times_time > 0
        and not s.times_relay and s.times_leg is null and not s.times_split
        and s.times_course in ('SCY','LCM','SCM') and s.times_event !~ '^25_'
        and s.times_gender in ('F','M','X') and private.comparison_age_group(s.times_age) is not null
        and s.swim_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' and s.swim_date < (today + 1)::text
        and not exists (select 1 from public.result_moderation m where m.result_type = 'swim' and m.result_id = s.id and m.flagged)
        and not exists (select 1 from public.result_moderation m where m.result_type = 'relay' and m.result_id = s.data->>'parentRelayResultId' and m.flagged);
    insert into private.athlete_comparison_profiles
      select distinct on (r.athlete_id) r.athlete_id, r.gender, r.age_group
      from pg_temp.nemesis_batch_races r
      join (select athlete_id from pg_temp.nemesis_batch_races group by athlete_id having min(gender) = max(gender)) eligible using(athlete_id)
      order by r.athlete_id, r.swim_date desc, r.age desc, r.swim_id;
    insert into private.athlete_comparison_bests(athlete_id,course,event,gender,age_group,time_ms,swim_id,swim_date,age)
      select distinct on (r.athlete_id,r.course,r.event,r.gender,r.age_group)
        r.athlete_id, r.course, r.event, r.gender, r.age_group, r.time_ms, r.swim_id, r.swim_date, r.age
      from pg_temp.nemesis_batch_races r join private.athlete_comparison_profiles p using(athlete_id,gender)
      order by r.athlete_id, r.course, r.event, r.gender, r.age_group, r.time_ms, r.swim_date desc, r.swim_id;

    if not full_backfill then
      -- Only an added, removed or changed cohort best alters another swimmer's
      -- field of competitors, percentile standing or time gaps.
      with current_bests as (
        select * from private.athlete_comparison_bests where athlete_id = any(ids)
      ), changed as (
        select distinct course, event, gender, age_group
        from pg_temp.nemesis_previous_bests prev full join current_bests curr
          using(athlete_id,course,event,gender,age_group)
        where prev.time_ms is distinct from curr.time_ms
      )
      insert into private.athlete_comparison_jobs
        select distinct b.athlete_id from private.athlete_comparison_bests b
        join changed using(course,event,gender,age_group)
        union
        -- A corrected source revision also invalidates snapshots listing this
        -- athlete, even when the corrected swim did not set an event best.
        select s.athlete_id from public.athlete_comparison_snapshots s
        where s.athlete_revisions ?| ids on conflict do nothing;
    end if;
    insert into private.athlete_comparison_jobs select unnest(ids) on conflict do nothing;
  end if;
  if exists(select 1 from private.athlete_comparison_dirty) or exists(select 1 from private.athlete_comparison_changes) then
    return jsonb_build_object('features', coalesce(cardinality(ids),0), 'snapshots',0,'pending',true);
  end if;
  if full_backfill then update public.athlete_comparison_state set rebuilding_all = false where id; end if;

  for aid in select athlete_id from private.athlete_comparison_jobs order by athlete_id limit batch_size for update loop
    if not exists(select 1 from public.public_athletes where id = aid) then
      delete from public.athlete_comparison_snapshots where athlete_id = aid;
    else
      foreach comparison_course in array array['SCY','LCM','SCM','ALL'] loop
        result := private.calculate_athlete_comparisons(aid, comparison_course);
        insert into public.athlete_comparison_snapshots(
          athlete_id,course,visibility_revision,athlete_revisions,updated_at,top_events,nemeses
        ) values (
          aid, comparison_course, revision, (
            select jsonb_object_agg(d.athlete_id,coalesce(v.revision,0))
            from (select aid as athlete_id union select m->>'athleteId' from jsonb_array_elements(result->'nemeses') m) d
            left join private.athlete_comparison_versions v using(athlete_id)
          ), clock_timestamp(), result->'topEvents', result->'nemeses'
        ) on conflict(athlete_id,course) do update set
          visibility_revision = excluded.visibility_revision, athlete_revisions = excluded.athlete_revisions,
          algorithm_version = excluded.algorithm_version, updated_at = excluded.updated_at,
          top_events = excluded.top_events, nemeses = excluded.nemeses;
      end loop;
    end if;
    delete from private.athlete_comparison_jobs where athlete_id = aid;
    snapshots := snapshots + 1;
  end loop;
  return jsonb_build_object('features',coalesce(cardinality(ids),0),'snapshots',snapshots,
    'pending',exists(select 1 from private.athlete_comparison_jobs));
end $$;

create or replace function public.athlete_comparisons(athlete_id text, selected_course text default 'ALL') returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare snapshot public.athlete_comparison_snapshots;
begin
  if length(athlete_id)>1500 or coalesce(athlete_id,'')='' or coalesce(selected_course,'') not in ('SCY','LCM','SCM','ALL') then
    raise exception 'Invalid comparison selection';
  end if;
  -- Check eligibility explicitly too, including for callers who bypass RLS.
  select s.* into snapshot from public.athlete_comparison_snapshots s
    where s.athlete_id = athlete_comparisons.athlete_id and s.course = selected_course
      and s.algorithm_version = 2
      and s.visibility_revision = (select visibility_revision from public.athlete_comparison_state where id)
      and exists(select 1 from public.public_athletes a where a.id = s.athlete_id)
      and not exists(select 1 from jsonb_each_text(s.athlete_revisions) v
        left join public.athlete_comparison_revisions r on r.athlete_id = v.key
        where coalesce(r.revision,0) <> v.value::bigint)
      and not exists(select 1 from jsonb_array_elements(s.nemeses) m
        where not exists(select 1 from public.public_athletes a where a.id = m->>'athleteId'));
  return jsonb_build_object('athleteId',athlete_id,'course',selected_course,
    'status',case when snapshot.athlete_id is not null then 'ready'
      when exists (select 1 from public.public_swims s join public.public_athletes a on a.id = s.athlete_id
        where s.athlete_id = athlete_comparisons.athlete_id) then 'pending' else 'ready' end,
    'updatedAt',snapshot.updated_at,'topEvents',coalesce(snapshot.top_events,'[]'),
    'nemeses',coalesce((
      select jsonb_agg(m.value || jsonb_build_object(
        'name',coalesce(nullif(trim(concat_ws(' ',a.data#>>'{name,first}',a.data#>>'{name,last}')),''),a.id)
      ) order by m.ordinality)
      from jsonb_array_elements(snapshot.nemeses) with ordinality m
      join public.public_athletes a on a.id = m.value->>'athleteId'
    ),'[]'));
end $$;

-- Full historical population runs off the request path.
insert into private.athlete_comparison_changes values(txid_current(),true)
  on conflict(transaction_id) do update set rebuild_features = true;
notify pgrst,'reload schema';
