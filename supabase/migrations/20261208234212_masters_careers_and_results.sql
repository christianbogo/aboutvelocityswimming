-- Masters careers never share identities or result projections with club careers.
create table public.masters_athletes (
  id text primary key,
  usms_id text not null unique,
  name text not null check (length(btrim(name)) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (usms_id ~ '^[A-Za-z0-9_-]{1,80}$' and id = 'usms-' || usms_id)
);
create index masters_athletes_name_idx on public.masters_athletes (lower(name));

create table public.masters_meets (
  id text primary key,
  name text not null check (length(btrim(name)) between 1 and 300),
  start_date date not null,
  end_date date not null,
  course text not null check (course in ('SCY','SCM','LCM')),
  source_url text not null,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.masters_results (
  id text primary key,
  athlete_id text references public.masters_athletes(id),
  meet_id text not null references public.masters_meets(id),
  kind text not null check (kind in ('swim','relay')),
  club_code text not null check (club_code = 'VS'),
  race_date date not null,
  date_precision text not null default 'day' check (date_precision in ('day','meet')),
  course text not null check (course in ('SCY','SCM','LCM')),
  event text not null,
  gender text not null check (gender in ('M','F','X')),
  age integer,
  age_group text not null,
  status text not null check (status in ('OK','DQ','NS','SCR','DNF','EXH')),
  time_ms integer,
  race jsonb not null,
  created_at timestamptz not null default now(),
  check ((kind = 'swim' and athlete_id is not null and gender <> 'X' and age between 18 and 130)
      or (kind = 'relay' and athlete_id is null and age is null)),
  check ((status = 'OK' and time_ms > 0) or (status <> 'OK' and time_ms is null)),
  check (jsonb_typeof(race) = 'object')
);
create index masters_results_athlete_idx on public.masters_results (athlete_id, race_date desc);
create index masters_results_meet_idx on public.masters_results (meet_id);
create index masters_results_records_idx on public.masters_results
  (course, age_group, event, gender, time_ms) where status = 'OK';

-- The canonical source snapshot and import actor stay outside the Data API.
create table private.masters_result_sources (
  result_id text primary key references public.masters_results(id),
  canonical jsonb not null,
  source jsonb not null,
  actor_id uuid not null references auth.users(id),
  imported_at timestamptz not null default now()
);
alter table public.masters_athletes enable row level security;
alter table public.masters_meets enable row level security;
alter table public.masters_results enable row level security;
alter table private.masters_result_sources enable row level security;
revoke all on public.masters_athletes, public.masters_meets, public.masters_results from public, anon, authenticated;
revoke all on private.masters_result_sources from public, anon, authenticated;
grant select on public.masters_athletes, public.masters_meets, public.masters_results to anon, authenticated;
create policy masters_athletes_public_read on public.masters_athletes for select to anon, authenticated using (true);
create policy masters_meets_public_read on public.masters_meets for select to anon, authenticated using (true);
create policy masters_results_public_read on public.masters_results for select to anon, authenticated using (true);

-- Use the published USMS competition age, never a birthday inferred from a race.
-- SCY relays group by youngest swimmer; meters relays group by combined age.
create function private.masters_valid_age_group(kind text, course text, age integer, age_group text)
returns boolean language sql immutable set search_path = '' as $$
  select case
    when kind = 'swim' then age >= 18 and age_group = case
      when age < 25 then '18-24'
      else (age / 5 * 5)::text || '-' || (age / 5 * 5 + 4)::text end
    when course = 'SCY' then age_group = '18+' or age_group ~ '^(25|35|45|55|65|75|85|95|105|115|125)\+$'
    else age_group in ('72-99','100-119','120-159','160-199','200-239','240-279','280-319','320-359','360-399','400-439','440-479','480-519')
  end
$$;
revoke all on function private.masters_valid_age_group(text,text,integer,text) from public, anon, authenticated;

create function public.import_masters_results(input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb; source jsonb; canonical jsonb; previous jsonb; person jsonb; member jsonb;
  race jsonb; members jsonb; splits jsonb; outcome jsonb := '[]';
  rid text; mid text; aid text; sid text; kind text; course text; event text; gender text;
  result_status text; age_group text; date_precision text; age integer; time_ms integer; raced_on date; starts_on date; ends_on date;
  saved integer := 0; duplicates integer := 0; errors integer := 0; ordinal integer := 0;
  existing_meet public.masters_meets%rowtype;
begin
  if not private.is_data_owner() then raise insufficient_privilege using message = 'Only the verified data owner can import Masters results'; end if;
  if jsonb_typeof(input->'results') is distinct from 'array'
     or jsonb_array_length(input->'results') > 100 or octet_length(input::text) > 1500000 then
    raise invalid_parameter_value using message = 'Supply at most 100 Masters results and 1.5 MB per request';
  end if;
  for item in select value from jsonb_array_elements(input->'results') loop
    ordinal := ordinal + 1;
    begin
      if jsonb_typeof(item) is distinct from 'object' then raise exception 'Result must be an object'; end if;
      if item->>'clubCode' is distinct from 'VS' then raise exception 'Only results representing VS are supported'; end if;
      if coalesce(item->>'id','') !~ '^[A-Za-z0-9_-]{1,160}$'
         or coalesce(item#>>'{meet,id}','') !~ '^[A-Za-z0-9_-]{1,160}$' then raise exception 'Stable USMS result and meet IDs are required'; end if;
      source := item->'source';
      if jsonb_typeof(source) is distinct from 'object'
         or coalesce(source->>'url','') !~ '^https://(www\.)?usms\.org/'
         or coalesce(source->>'sha256','') !~ '^[a-f0-9]{64}$'
         or nullif(source->>'capturedAt','') is null then raise exception 'USMS source URL, SHA-256 and capture time are required'; end if;
      perform (source->>'capturedAt')::timestamptz;
      rid := 'usms-' || (item->>'id'); mid := 'usms-' || (item#>>'{meet,id}');
      canonical := item - 'source';
      -- Serialize concurrent retries of the same source occurrence.
      perform pg_advisory_xact_lock(hashtextextended('masters:' || rid, 0));
      select s.canonical into previous from private.masters_result_sources s where s.result_id = rid;
      if found then
        if previous is distinct from canonical then raise exception 'Conflicting source occurrence; existing result was not overwritten'; end if;
        duplicates := duplicates + 1;
        outcome := outcome || jsonb_build_array(jsonb_build_object('index',ordinal - 1,'id',rid,'status','duplicate'));
        continue;
      end if;
      kind := item->>'kind'; course := item->>'course'; event := item->>'event'; gender := item->>'gender';
      result_status := item->>'status'; age_group := item->>'ageGroup';
      age := nullif(item->>'age','')::integer;
      time_ms := nullif(item->>'timeMs','')::integer;
      raced_on := (item->>'date')::date;
      date_precision := coalesce(item->>'datePrecision','day');
      starts_on := (item#>>'{meet,startDate}')::date; ends_on := (item#>>'{meet,endDate}')::date;
      if raced_on is null or starts_on is null or ends_on is null or raced_on not between starts_on and ends_on
         or ends_on < starts_on then raise exception 'Race date must fall within the meet dates'; end if;
      if date_precision not in ('day','meet') or (date_precision = 'meet' and raced_on <> starts_on) then
        raise exception 'Meet precision must use the meet start date as its sorting date';
      end if;
      if kind is null or kind not in ('swim','relay') or course is null or course not in ('SCY','SCM','LCM')
         or item#>>'{meet,course}' is distinct from course then raise exception 'Invalid kind or course'; end if;
      if gender is null or gender not in ('M','F','X') or (kind = 'swim' and gender = 'X') then raise exception 'Invalid competition category'; end if;
      if (kind = 'swim' and (event is null or event !~ '^(25|50|100|200|400|500|800|1000|1500|1650)_(FR|BK|BR|FL|IM)$'))
         or (kind = 'relay' and (event is null or event !~ '^(100|200|400|800)_(FR|MED)-R$')) then raise exception 'Invalid Masters event'; end if;
      if private.masters_valid_age_group(kind,course,age,age_group) is distinct from true then raise exception 'Invalid USMS age group'; end if;
      if result_status is null or result_status not in ('OK','DQ','NS','SCR','DNF','EXH')
         or (result_status = 'OK' and (time_ms is null or time_ms <= 0))
         or (result_status <> 'OK' and time_ms is not null) then raise exception 'Invalid outcome or time'; end if;
      if length(coalesce(item#>>'{meet,name}','')) not between 1 and 300
         or coalesce(item#>>'{meet,sourceUrl}','') !~ '^https://(www\.)?usms\.org/' then raise exception 'USMS meet name and source URL are required'; end if;
      insert into public.masters_meets(id,name,start_date,end_date,course,source_url)
      values(mid,item#>>'{meet,name}',starts_on,ends_on,course,item#>>'{meet,sourceUrl}') on conflict (id) do nothing;
      select * into existing_meet from public.masters_meets m where m.id = mid;
      if existing_meet.start_date <> starts_on or existing_meet.end_date <> ends_on or existing_meet.course <> course then
        raise exception 'Conflicting USMS meet dates or course';
      end if;
      aid := null;
      if kind = 'swim' then
        person := item->'athlete'; sid := person->>'usmsId';
        if coalesce(sid,'') !~ '^[A-Za-z0-9_-]{1,80}$' or length(btrim(coalesce(person->>'name',''))) not between 1 and 200 then
          raise exception 'Stable USMS swimmer ID and name are required; name-only matching is not supported';
        end if;
        aid := 'usms-' || sid;
        insert into public.masters_athletes(id,usms_id,name) values(aid,sid,btrim(person->>'name')) on conflict (id) do nothing;
      elsif age is not null then raise exception 'Relay age must be expressed as an age group'; end if;
      members := '[]';
      if item ? 'members' and jsonb_typeof(item->'members') <> 'array' then raise exception 'Members must be an array'; end if;
      if kind = 'swim' and jsonb_array_length(coalesce(item->'members','[]')) <> 0 then raise exception 'Individual results cannot contain relay members'; end if;
      for member in select value from jsonb_array_elements(coalesce(item->'members','[]')) loop
        if (member->>'leg')::integer not between 1 and 4 or member->>'leg' is null
           or length(btrim(coalesce(member->>'name',''))) not between 1 and 200
           or exists(select 1 from jsonb_array_elements(members) m where m->>'leg' = member->>'leg') then raise exception 'Invalid relay lineup'; end if;
        sid := nullif(member->>'usmsId','');
        if sid is not null then
          if sid !~ '^[A-Za-z0-9_-]{1,80}$' then raise exception 'Invalid relay swimmer source ID'; end if;
          insert into public.masters_athletes(id,usms_id,name) values('usms-'||sid,sid,btrim(member->>'name')) on conflict (id) do nothing;
        end if;
        members := members || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('leg',(member->>'leg')::integer,
          'athleteId',case when sid is not null then 'usms-'||sid end,'name',btrim(member->>'name'),
          'gender',case when member->>'gender' in ('M','F') then member->>'gender' end)));
      end loop;
      splits := coalesce(item->'splits','[]');
      if jsonb_typeof(splits) <> 'array' or jsonb_array_length(splits) > 200 then raise exception 'Invalid splits'; end if;
      if exists(select 1 from jsonb_array_elements(splits) s
        where coalesce((s->>'distance')::integer,0) <= 0
           or (s->>'distance')::integer > split_part(event,'_',1)::integer
           or coalesce((s->>'cumulativeMs')::integer,0) <= 0
           or (result_status = 'OK' and (s->>'cumulativeMs')::integer > time_ms)
           or (s ? 'lapMs' and (coalesce((s->>'lapMs')::integer,0) <= 0 or (s->>'lapMs')::integer > (s->>'cumulativeMs')::integer)))
        or exists(select 1 from (
          select (s->>'distance')::integer distance, (s->>'cumulativeMs')::integer elapsed,
            lag((s->>'distance')::integer) over(order by n) previous_distance,
            lag((s->>'cumulativeMs')::integer) over(order by n) previous_elapsed
          from jsonb_array_elements(splits) with ordinality split_rows(s,n)
        ) marks where distance <= previous_distance or elapsed <= previous_elapsed)
        then raise exception 'Splits must increase by distance and elapsed time within the race bounds'; end if;
      select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('distance',(s->>'distance')::integer,
        'cumulativeMs',(s->>'cumulativeMs')::integer,'lapMs',(s->>'lapMs')::integer)) order by (s->>'distance')::integer),'[]') into splits from jsonb_array_elements(splits) s;
      race := jsonb_build_object('id',rid,'resultType',kind,'athleteId',coalesce(aid,''),
        'athleteName',case when kind = 'swim' then btrim(item#>>'{athlete,name}') else 'Velocity Swimming' end,
        'date',raced_on,'datePrecision',date_precision,'meetStartDate',starts_on,'meetEndDate',ends_on,
        'event',event,'course',course,'time',coalesce(time_ms,0),'status',result_status,
        'round',coalesce(nullif(item->>'round',''),'F'),'team','velocity-masters','teamName','Velocity Swimming Masters',
        'gender',gender,'ageAtSwim',age,'official',true,'relay',kind='relay','relayLeg',null,
        'relayName',case when kind='relay' then coalesce(item->>'relayName','A') end,
        'relayAgeGroup',case when kind='relay' then age_group end,'split',false,'meetId',mid,
        'meet',item#>>'{meet,name}','moderationStatus','clear','moderationInherited',false,
        'calculationEligible',result_status='OK','members',members,'splits',splits,
        'splitCoverage',case when jsonb_array_length(splits)>0 then 'partial' else 'unavailable' end,
        'lineupCoverage',case when jsonb_array_length(members)=4 then 'complete' when jsonb_array_length(members)>0 then 'partial' else 'unavailable' end);
      insert into public.masters_results(id,athlete_id,meet_id,kind,club_code,race_date,date_precision,course,event,gender,age,age_group,status,time_ms,race)
      values(rid,aid,mid,kind,'VS',raced_on,date_precision,course,event,gender,age,age_group,result_status,time_ms,race);
      insert into private.masters_result_sources(result_id,canonical,source,actor_id) values(rid,canonical,source,auth.uid());
      saved := saved + 1;
      outcome := outcome || jsonb_build_array(jsonb_build_object('index',ordinal - 1,'id',rid,'status','saved'));
    exception when others then
      errors := errors + 1;
      outcome := outcome || jsonb_build_array(jsonb_build_object('index',ordinal - 1,'sourceId',item->>'id','status','error','message',sqlerrm));
    end;
  end loop;
  return jsonb_build_object('saved',saved,'duplicates',duplicates,'errors',errors,'outcomes',outcome);
end
$$;
revoke all on function public.import_masters_results(jsonb) from public, anon, authenticated;
grant execute on function public.import_masters_results(jsonb) to authenticated;

-- A preview uses the exact importer, then rolls back its entire subtransaction.
create function public.preview_masters_results(input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare receipt jsonb;
begin
  if not private.is_data_owner() then raise insufficient_privilege using message = 'Only the verified data owner can preview Masters results'; end if;
  begin
    receipt := public.import_masters_results(input);
    raise exception using errcode = 'PMS01', message = 'Roll back Masters preview';
  exception when sqlstate 'PMS01' then
    return receipt || jsonb_build_object('preview',true);
  end;
end
$$;
revoke all on function public.preview_masters_results(jsonb) from public, anon, authenticated;
grant execute on function public.preview_masters_results(jsonb) to authenticated;

create function public.masters_records_board(input jsonb default '{}')
returns jsonb language sql stable security invoker set search_path = '' as $$
  with eligible as (
    select r.*, min(time_ms) over (partition by course,age_group,event,gender) best
    from public.masters_results r where status = 'OK'
  ), winners as (
    -- Match the club board: one earliest tied record per individual swimmer,
    -- while retaining every independently timed relay lineup.
    select distinct on (course,age_group,event,gender,coalesce(athlete_id,id)) *
    from eligible where time_ms = best
    order by course,age_group,event,gender,coalesce(athlete_id,id),race_date,id
  ), cells as (
    select course || ':' || age_group || ':' || event || ':' || gender key,
      jsonb_agg(id order by race_date,id) ids from winners group by course,age_group,event,gender
  )
  select jsonb_build_object('records',coalesce((select jsonb_object_agg(key,ids) from cells),'{}'),
    'races',coalesce((select jsonb_agg(race order by course,age_group,event,gender,race_date,id) from winners),'[]'),
    'recordsUpdatedAt',(select max(created_at) from public.masters_results))
$$;
create function public.masters_rankings(input jsonb default '{}')
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('races',coalesce(jsonb_agg(race order by time_ms,race_date,id),'[]'),
    'records','{}'::jsonb,'hasMore',false)
  from public.masters_results r
  where status = 'OK'
    and (nullif(input->>'course','') is null or course = input->>'course')
    and (nullif(input->>'ageGroup','') is null or age_group = input->>'ageGroup')
    and (nullif(input->>'event','') is null or event = input->>'event')
    and (nullif(input->>'gender','') is null or gender = input->>'gender')
    and (nullif(input->>'relay','') is null or (kind = 'relay') = (input->>'relay')::boolean)
$$;
revoke all on function public.masters_records_board(jsonb), public.masters_rankings(jsonb) from public, anon, authenticated;
grant execute on function public.masters_records_board(jsonb), public.masters_rankings(jsonb) to anon, authenticated;
