-- Similar athletes are a background projection, never calculated on a request.
-- Only recent, published individual performances enter this private index.
create table private.athlete_comparison_dirty (athlete_id text primary key);
create table private.athlete_comparison_jobs (athlete_id text primary key);
create table private.athlete_comparison_changes (
  transaction_id bigint primary key,
  rebuild_features boolean not null default false
);
create table private.athlete_comparison_versions (athlete_id text primary key, revision bigint not null);
create table public.athlete_comparison_revisions (athlete_id text primary key, revision bigint not null default 1);
create table private.athlete_comparison_profiles (
  athlete_id text primary key, gender text not null, age_group text not null
);
create index athlete_comparison_profiles_cohort on private.athlete_comparison_profiles(gender,age_group,athlete_id);
create table private.athlete_comparison_bests (
  athlete_id text not null, course text not null, event text not null,
  gender text not null, age_group text not null, time_ms bigint not null,
  primary key (athlete_id,course,event)
);
create index athlete_comparison_nearest on private.athlete_comparison_bests(gender,age_group,course,event,time_ms,athlete_id);
create table private.athlete_comparison_starts (
  athlete_id text not null, course text not null, event text not null,
  meet_id text not null, swim_date text not null, round text not null,
  time_ms bigint not null,
  primary key (athlete_id,course,event,meet_id,swim_date,round)
);
create index athlete_comparison_shared_start on private.athlete_comparison_starts(meet_id,swim_date,course,event,round,athlete_id);

-- Actor revisions suppress corrected/withdrawn dependencies immediately. A
-- global revision also covers broad moderation/team changes before cron runs.
create table public.athlete_comparison_state (
  id boolean primary key default true check(id),
  visibility_revision bigint not null default 1,
  profile_day date
);
insert into public.athlete_comparison_state(id) values(true);
create table public.athlete_comparison_snapshots (
  athlete_id text not null, course text not null check(course in ('SCY','LCM','SCM','ALL')),
  visibility_revision bigint not null, athlete_revisions jsonb not null default '{}', algorithm_version integer not null default 1,
  window_start date not null, window_end date not null,
  updated_at timestamptz not null,
  similar_matches jsonb not null default '[]', nemeses jsonb not null default '[]',
  primary key(athlete_id,course)
);

alter table private.athlete_comparison_versions enable row level security;
alter table public.athlete_comparison_revisions enable row level security;
revoke all on private.athlete_comparison_versions from public,anon,authenticated;
revoke all on public.athlete_comparison_revisions from public,anon,authenticated;
grant select on public.athlete_comparison_revisions to anon,authenticated;
create policy public_read on public.athlete_comparison_revisions for select to anon,authenticated
  using(exists(select 1 from public.public_athletes a where a.id=athlete_id));
alter table private.athlete_comparison_dirty enable row level security;
alter table private.athlete_comparison_jobs enable row level security;
alter table private.athlete_comparison_changes enable row level security;
alter table private.athlete_comparison_profiles enable row level security;
alter table private.athlete_comparison_bests enable row level security;
alter table private.athlete_comparison_starts enable row level security;
revoke all on private.athlete_comparison_dirty, private.athlete_comparison_jobs,
  private.athlete_comparison_changes, private.athlete_comparison_profiles,
  private.athlete_comparison_bests, private.athlete_comparison_starts from public,anon,authenticated;
alter table public.athlete_comparison_state enable row level security;
alter table public.athlete_comparison_snapshots enable row level security;
revoke all on public.athlete_comparison_state,public.athlete_comparison_snapshots from public,anon,authenticated;
grant select on public.athlete_comparison_state,public.athlete_comparison_snapshots to anon,authenticated;
create policy public_read on public.athlete_comparison_state for select to anon,authenticated using(true);
create policy eligible_snapshot on public.athlete_comparison_snapshots for select to anon,authenticated using (
  algorithm_version=1
  and window_end >= ((current_timestamp at time zone 'America/Los_Angeles')::date-1)
  and visibility_revision=(select s.visibility_revision from public.athlete_comparison_state s where s.id)
  and not exists(select 1 from jsonb_each_text(athlete_revisions) v
    left join public.athlete_comparison_revisions r on r.athlete_id=v.key
    where coalesce(r.revision,0)<>v.value::bigint)
  and exists(select 1 from public.public_athletes a where a.id=athlete_id)
  and not exists(select 1 from jsonb_array_elements(similar_matches||nemeses) m
    where (select true from public.public_athletes a where a.id=m->>'athleteId') is distinct from true)
);

create function private.comparison_age_group(age integer) returns text
language sql immutable security invoker set search_path='' as $$
  select case when age between 0 and 8 then '8&U' when age between 9 and 10 then '9-10'
    when age between 11 and 12 then '11-12' when age between 13 and 14 then '13-14'
    when age between 15 and 16 then '15-16' when age between 17 and 18 then '17-18'
    when age between 19 and 100 then '19&O' end;
$$;
revoke all on function private.comparison_age_group(integer) from public,anon,authenticated;

create function private.bump_comparison_revision(aid text) returns void
language sql security invoker set search_path='' as $$
  insert into public.athlete_comparison_revisions values(aid,1) on conflict(athlete_id)
    do update set revision=athlete_comparison_revisions.revision+1;
$$;
revoke all on function private.bump_comparison_revision(text) from public,anon,authenticated;

create function private.queue_comparison_athlete() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='public_swims' then
    if tg_op<>'INSERT' then perform private.bump_comparison_revision(old.athlete_id); end if;
    if tg_op='UPDATE' and old.athlete_id<>new.athlete_id then perform private.bump_comparison_revision(new.athlete_id); end if;
    if tg_op<>'INSERT' then insert into private.athlete_comparison_dirty values(old.athlete_id) on conflict do nothing; end if;
    if tg_op<>'DELETE' then insert into private.athlete_comparison_dirty values(new.athlete_id) on conflict do nothing; end if;
  else
    if tg_op<>'INSERT' then perform private.bump_comparison_revision(old.id); end if;
    if tg_op='UPDATE' and old.id<>new.id then perform private.bump_comparison_revision(new.id); end if;
    if tg_op<>'INSERT' then insert into private.athlete_comparison_dirty values(old.id) on conflict do nothing; end if;
    if tg_op<>'DELETE' then insert into private.athlete_comparison_dirty values(new.id) on conflict do nothing; end if;
  end if;
  return null;
end $$;
revoke all on function private.queue_comparison_athlete() from public,anon,authenticated;

create function private.invalidate_comparisons() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- One revision per transaction, even for imports that issue many statements.
  if current_setting('velocity.comparison_invalidated',true) is distinct from txid_current()::text then
    update public.athlete_comparison_state set visibility_revision=visibility_revision+1 where id;
    perform set_config('velocity.comparison_invalidated',txid_current()::text,true);
  end if;
  insert into private.athlete_comparison_changes values(txid_current(),tg_argv[0]='all')
    on conflict(transaction_id) do update set rebuild_features=athlete_comparison_changes.rebuild_features or excluded.rebuild_features;
  return null;
end $$;
revoke all on function private.invalidate_comparisons() from public,anon,authenticated;
create trigger queue_comparison_athlete after insert or update or delete on public.public_swims
  for each row execute function private.queue_comparison_athlete();
create trigger queue_comparison_athlete after insert or update or delete on public.public_athletes
  for each row execute function private.queue_comparison_athlete();
create trigger truncate_comparisons after truncate on public.public_swims
  for each statement execute function private.invalidate_comparisons('all');
create trigger truncate_comparisons after truncate on public.public_athletes
  for each statement execute function private.invalidate_comparisons('all');
create trigger invalidate_comparisons after insert or update or delete or truncate on public.result_moderation
  for each statement execute function private.invalidate_comparisons('all');
create trigger invalidate_comparisons after insert or update or delete or truncate on public.public_times_teams
  for each statement execute function private.invalidate_comparisons('all');
create trigger invalidate_comparisons after insert or update or delete or truncate on public.public_relay_results
  for each statement execute function private.invalidate_comparisons('all');

create function private.calculate_athlete_comparisons(target text, selected_course text) returns jsonb
language sql stable security invoker set search_path='' as $$
with mine as materialized (
  select * from private.athlete_comparison_bests where athlete_id=target
    and (selected_course='ALL' or course=selected_course)
), nearest as materialized (
  -- Two bounded index scans per event, instead of all-athletes x all-athletes.
  select b.athlete_id,abs(b.time_ms-m.time_ms)::numeric/m.time_ms as gap
  from mine m cross join lateral (
    (select p.athlete_id,p.time_ms from private.athlete_comparison_bests p
      where p.gender=m.gender and p.age_group=m.age_group and p.course=m.course and p.event=m.event
        and p.athlete_id<>target and p.time_ms between ceil(m.time_ms*0.85)::bigint and m.time_ms
      order by p.time_ms desc,p.athlete_id desc limit 24)
    union all
    (select p.athlete_id,p.time_ms from private.athlete_comparison_bests p
      where p.gender=m.gender and p.age_group=m.age_group and p.course=m.course and p.event=m.event
        and p.athlete_id<>target and p.time_ms>m.time_ms and p.time_ms<=floor(m.time_ms*1.15)::bigint
      order by p.time_ms,p.athlete_id limit 24)
  ) b
), candidates as materialized (
  select athlete_id from nearest group by athlete_id order by min(gap),athlete_id limit 200
), shared_bests as materialized (
  select b.athlete_id,b.age_group,m.event,m.course,m.time_ms your_time,b.time_ms their_time,
    abs(b.time_ms-m.time_ms)::numeric/m.time_ms*100 as gap
  from mine m join private.athlete_comparison_bests b on b.course=m.course and b.event=m.event
    and b.gender=m.gender and b.age_group=m.age_group
  join candidates c on c.athlete_id=b.athlete_id
), similar_ranked as (
  select athlete_id,min(age_group) age_group,count(*) shared_events,avg(gap) gap,
    (array_agg(jsonb_build_object('event',event,'course',course,'yourTime',your_time,'theirTime',their_time) order by gap,event,course))[1] closest
  from shared_bests group by athlete_id having count(*)>=2 and avg(gap)<=10
  order by avg(gap)-least(count(*),6)*0.25,athlete_id limit 3
), my_starts as materialized (
  select * from private.athlete_comparison_starts where athlete_id=target
    and (selected_course='ALL' or course=selected_course)
), shared as materialized (
  select b.athlete_id,p.age_group,m.meet_id,m.event,m.course,m.time_ms your_time,b.time_ms their_time,
    abs(b.time_ms-m.time_ms)::numeric/m.time_ms*100 gap
  from my_starts m join private.athlete_comparison_starts b
    on b.meet_id=m.meet_id and b.swim_date=m.swim_date and b.course=m.course and b.event=m.event and b.round=m.round and b.athlete_id<>target
  join private.athlete_comparison_profiles p on p.athlete_id=b.athlete_id
  join private.athlete_comparison_profiles me on me.athlete_id=target and me.gender=p.gender and me.age_group=p.age_group
), rivals as (
  select athlete_id,min(age_group) age_group,count(distinct (course,event)) shared_events,
    count(distinct meet_id) shared_meets,count(*) shared_races,
    count(*) filter(where your_time<their_time) wins,count(*) filter(where your_time>their_time) losses,
    count(*) filter(where your_time=their_time) ties,avg(gap) gap,
    (array_agg(jsonb_build_object('event',event,'course',course,'yourTime',your_time,'theirTime',their_time) order by gap,event,course))[1] closest
  from shared group by athlete_id having count(*)>=2 and count(distinct meet_id)>=2 and avg(gap)<=10
  order by count(distinct meet_id) desc,count(*) desc,avg(gap),athlete_id limit 3
)
select jsonb_build_object(
  'similar',coalesce((select jsonb_agg(jsonb_build_object('athleteId',athlete_id,'ageGroup',age_group,
    'sharedEvents',shared_events,'averageGapPercent',round(gap,2),'sharedRaces',0,'sharedMeets',0,
    'wins',0,'losses',0,'ties',0,'closestEvent',closest) order by gap-least(shared_events,6)*0.25,athlete_id) from similar_ranked),'[]'),
  'nemeses',coalesce((select jsonb_agg(jsonb_build_object('athleteId',athlete_id,'ageGroup',age_group,
    'sharedEvents',shared_events,'averageGapPercent',round(gap,2),'sharedRaces',shared_races,'sharedMeets',shared_meets,
    'wins',wins,'losses',losses,'ties',ties,'closestEvent',closest) order by shared_meets desc,shared_races desc,gap,athlete_id) from rivals),'[]')
);
$$;
revoke all on function private.calculate_athlete_comparisons(text,text) from public,anon,authenticated;

create function private.refresh_athlete_comparisons(batch_size integer default 25) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  today date:=(current_timestamp at time zone 'America/Los_Angeles')::date;
  revision bigint; consumed bigint[]; rebuild boolean; ids text[]; aid text; comparison_course text;
  result jsonb; features integer:=0; snapshots integer:=0;
begin
  if batch_size<1 or batch_size>100 then raise exception 'Batch size must be between 1 and 100'; end if;
  if not pg_try_advisory_xact_lock(hashtext('velocity-athlete-comparisons')) then return jsonb_build_object('busy',true); end if;
  select visibility_revision into revision from public.athlete_comparison_state where id;
  -- Maintenance sessions may refresh and then mutate again in one transaction.
  perform set_config('velocity.comparison_invalidated','',true);
  select array_agg(transaction_id),bool_or(rebuild_features) into consumed,rebuild from private.athlete_comparison_changes;
  -- Daily maintenance advances the rolling window even when no imports arrive.
  if rebuild or (select profile_day is distinct from today from public.athlete_comparison_state where id) then
    insert into private.athlete_comparison_dirty
      select distinct s.athlete_id from public.public_swims s join public.public_athletes a on a.id=s.athlete_id
      where s.swim_date >= (today-interval '24 months')::date::text and s.swim_date < (today+1)::text
      union select athlete_id from private.athlete_comparison_profiles
      union select athlete_id from public.athlete_comparison_snapshots on conflict do nothing;
    update public.athlete_comparison_state set profile_day=today where id;
  end if;
  if consumed is not null then
    insert into private.athlete_comparison_jobs
      select athlete_id from private.athlete_comparison_profiles
      union select athlete_id from private.athlete_comparison_dirty
      union select athlete_id from public.athlete_comparison_snapshots on conflict do nothing;
    delete from private.athlete_comparison_changes where transaction_id=any(consumed);
  end if;
  select array_agg(athlete_id) into ids from (
    select athlete_id from private.athlete_comparison_dirty order by athlete_id limit batch_size for update
  ) q;
  if ids is not null then
    -- Queue the old cohort as well as the new one when an athlete ages up.
    insert into private.athlete_comparison_jobs
      select p.athlete_id from private.athlete_comparison_profiles p
      where exists(select 1 from private.athlete_comparison_profiles old where old.athlete_id=any(ids) and old.gender=p.gender and old.age_group=p.age_group)
      union select unnest(ids) on conflict do nothing;
    insert into private.athlete_comparison_versions
      select target_id,coalesce(r.revision,0) from unnest(ids) target_id
      left join public.athlete_comparison_revisions r on r.athlete_id=target_id
      on conflict(athlete_id) do update set revision=excluded.revision;
    delete from private.athlete_comparison_bests where athlete_id=any(ids);
    delete from private.athlete_comparison_starts where athlete_id=any(ids);
    delete from private.athlete_comparison_profiles where athlete_id=any(ids);
    create temporary table if not exists comparison_batch_races (
      athlete_id text,course text,event text,gender text,age_group text,age integer,
      swim_date text,time_ms bigint,meet_id text,round text,leadoff boolean
    ) on commit drop;
    truncate pg_temp.comparison_batch_races;
    insert into pg_temp.comparison_batch_races
    select s.athlete_id,s.times_course,s.times_event,s.times_gender,private.comparison_age_group(s.times_age),s.times_age,
      left(s.swim_date,10),s.times_time,s.times_meet,s.data->>'round',s.data->>'resultOrigin'='relay_leadoff'
    from public.public_swims s join public.public_athletes a on a.id=s.athlete_id
    join public.public_times_teams t on t.id=s.times_team
    where s.athlete_id=any(ids) and s.times_status='OK' and s.times_time>0
      and not s.times_relay and s.times_leg is null and not s.times_split
      and s.times_course in ('SCY','LCM','SCM') and s.times_event !~ '^25_'
      and s.times_gender in ('F','M','X') and private.comparison_age_group(s.times_age) is not null
      and s.swim_date >= (today-interval '24 months')::date::text and s.swim_date < (today+1)::text
      and not exists(select 1 from public.result_moderation m where m.result_type='swim' and m.result_id=s.id and m.flagged)
      and not exists(select 1 from public.result_moderation m where m.result_type='relay' and m.result_id=s.data->>'parentRelayResultId' and m.flagged);
    insert into private.athlete_comparison_profiles
      select distinct on (r.athlete_id) r.athlete_id,r.gender,r.age_group from pg_temp.comparison_batch_races r
      where not exists(select 1 from pg_temp.comparison_batch_races x where x.athlete_id=r.athlete_id and x.gender<>r.gender)
      order by r.athlete_id,r.swim_date desc,r.age desc;
    insert into private.athlete_comparison_bests
      select r.athlete_id,r.course,r.event,r.gender,r.age_group,min(r.time_ms)
      from pg_temp.comparison_batch_races r join private.athlete_comparison_profiles p using(athlete_id,gender,age_group)
      group by r.athlete_id,r.course,r.event,r.gender,r.age_group;
    insert into private.athlete_comparison_starts
      select r.athlete_id,r.course,r.event,r.meet_id,r.swim_date,r.round,min(r.time_ms)
      from pg_temp.comparison_batch_races r join private.athlete_comparison_profiles p using(athlete_id,gender,age_group)
      where r.leadoff is not true and nullif(r.meet_id,'') is not null and r.round in ('F','P','S')
      group by r.athlete_id,r.course,r.event,r.meet_id,r.swim_date,r.round;
    insert into private.athlete_comparison_jobs
      select p.athlete_id from private.athlete_comparison_profiles p
      where exists(select 1 from private.athlete_comparison_profiles changed where changed.athlete_id=any(ids) and changed.gender=p.gender and changed.age_group=p.age_group)
      on conflict do nothing;
    delete from private.athlete_comparison_dirty where athlete_id=any(ids);
    features:=cardinality(ids);
  end if;
  -- Never publish mixed feature generations after a visibility change.
  if exists(select 1 from private.athlete_comparison_dirty) or exists(select 1 from private.athlete_comparison_changes) then
    return jsonb_build_object('features',features,'snapshots',0,'pending',true);
  end if;
  for aid in select athlete_id from private.athlete_comparison_jobs order by athlete_id limit batch_size for update loop
    if not exists(select 1 from public.public_athletes where id=aid) then
      delete from public.athlete_comparison_snapshots where athlete_id=aid;
    else
      foreach comparison_course in array array['SCY','LCM','SCM','ALL'] loop
        result:=private.calculate_athlete_comparisons(aid,comparison_course);
        insert into public.athlete_comparison_snapshots(athlete_id,course,visibility_revision,athlete_revisions,window_start,window_end,updated_at,similar_matches,nemeses)
        values(aid,comparison_course,revision,
          (select jsonb_object_agg(d.athlete_id,coalesce(v.revision,0))
            from (select aid as athlete_id union select m->>'athleteId' from jsonb_array_elements((result->'similar')||(result->'nemeses')) m) d
            left join private.athlete_comparison_versions v using(athlete_id)),
          (today-interval '24 months')::date,today,clock_timestamp(),result->'similar',result->'nemeses')
        on conflict(athlete_id,course) do update set visibility_revision=excluded.visibility_revision,athlete_revisions=excluded.athlete_revisions,algorithm_version=1,
          window_start=excluded.window_start,window_end=excluded.window_end,updated_at=excluded.updated_at,similar_matches=excluded.similar_matches,nemeses=excluded.nemeses;
      end loop;
    end if;
    delete from private.athlete_comparison_jobs where athlete_id=aid;
    snapshots:=snapshots+1;
  end loop;
  return jsonb_build_object('features',features,'snapshots',snapshots,
    'pending',exists(select 1 from private.athlete_comparison_jobs));
end $$;
revoke all on function private.refresh_athlete_comparisons(integer) from public,anon,authenticated;

-- This endpoint only reads one small saved row and hydrates <= 6 public names.
-- There is intentionally no synchronous calculation or write-on-read fallback.
create function public.athlete_comparisons(athlete_id text, selected_course text default 'ALL') returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare snapshot public.athlete_comparison_snapshots; today date:=(current_timestamp at time zone 'America/Los_Angeles')::date;
begin
  if length(athlete_id)>1500 or coalesce(athlete_id,'')='' or coalesce(selected_course,'') not in ('SCY','LCM','SCM','ALL') then raise exception 'Invalid comparison selection'; end if;
  select s.* into snapshot from public.athlete_comparison_snapshots s
    where s.athlete_id=athlete_comparisons.athlete_id and s.course=selected_course
      and s.algorithm_version=1 and s.window_end>=today-1
      and s.visibility_revision=(select visibility_revision from public.athlete_comparison_state where id)
      and not exists(select 1 from jsonb_each_text(s.athlete_revisions) v
        left join public.athlete_comparison_revisions r on r.athlete_id=v.key
        where coalesce(r.revision,0)<>v.value::bigint)
      and exists(select 1 from public.public_athletes a where a.id=s.athlete_id)
      and not exists(select 1 from jsonb_array_elements(s.similar_matches||s.nemeses) m
        where (select true from public.public_athletes a where a.id=m->>'athleteId') is distinct from true);
  return jsonb_build_object('athleteId',athlete_id,'course',selected_course,
    'status',case when snapshot.athlete_id is not null then 'ready'
      when exists(select 1 from public.public_swims s join public.public_athletes a on a.id=s.athlete_id
        where s.athlete_id=athlete_comparisons.athlete_id
          and s.swim_date >= (today-interval '24 months')::date::text and s.swim_date < (today+1)::text) then 'pending' else 'ready' end,
    'updatedAt',snapshot.updated_at,'windowStart',coalesce(snapshot.window_start,(today-interval '24 months')::date),
    'windowEnd',coalesce(snapshot.window_end,today),
    'similar',coalesce((select jsonb_agg(m.value||jsonb_build_object('name',(select coalesce(nullif(trim(coalesce(a.data#>>'{name,first}','')||' '||coalesce(a.data#>>'{name,last}','')),''),a.id)
        from public.public_athletes a where a.id=m.value->>'athleteId')) order by m.ordinality)
      from jsonb_array_elements(snapshot.similar_matches) with ordinality m),'[]'),
    'nemeses',coalesce((select jsonb_agg(m.value||jsonb_build_object('name',(select coalesce(nullif(trim(coalesce(a.data#>>'{name,first}','')||' '||coalesce(a.data#>>'{name,last}','')),''),a.id)
        from public.public_athletes a where a.id=m.value->>'athleteId')) order by m.ordinality)
      from jsonb_array_elements(snapshot.nemeses) with ordinality m),'[]'));
end $$;
revoke all on function public.athlete_comparisons(text,text) from public;
grant execute on function public.athlete_comparisons(text,text) to anon,authenticated,service_role;

-- Initial population is queued, not computed inside a migration or web request.
insert into private.athlete_comparison_changes values(txid_current(),true) on conflict do nothing;
create extension if not exists pg_cron;
select cron.schedule('refresh-athlete-comparisons','* * * * *','select private.refresh_athlete_comparisons(25)');
notify pgrst,'reload schema';
