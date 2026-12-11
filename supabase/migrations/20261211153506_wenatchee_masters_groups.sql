-- Preserve meet-time club representation. WVM and WENM are verified aliases
-- for Wenatchee Valley Masters; swimmer identity alone never changes eligibility.
alter table public.masters_results drop constraint masters_results_club_code_check;
alter table public.masters_results add constraint masters_results_club_code_check
  check (club_code in ('VS','WVM','WENM'));

create or replace function public.import_masters_results(input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb; source jsonb; canonical jsonb; previous jsonb; person jsonb; member jsonb;
  race jsonb; members jsonb; splits jsonb; outcome jsonb := '[]';
  club_code text; team_id text; team_name text; is_split boolean;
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
      club_code := item->>'clubCode';
      if club_code is null or club_code not in ('VS','WVM','WENM') then
        raise exception 'Only verified VS, WVM and WENM representation is supported';
      end if;
      team_id := case when club_code = 'VS' then 'velocity-masters' else 'wenatchee-valley-masters' end;
      team_name := case when club_code = 'VS' then 'Velocity Swimming Masters' else 'Wenatchee Valley Masters' end;
      if coalesce(item->>'id','') !~ '^[A-Za-z0-9_-]{1,160}$'
         or coalesce(item#>>'{meet,id}','') !~ '^[A-Za-z0-9_-]{1,160}$' then raise exception 'Stable USMS result and meet IDs are required'; end if;
      source := item->'source';
      if jsonb_typeof(source) is distinct from 'object'
         or coalesce(source->>'url','') !~ '^https://(www\.)?usms\.org/'
         or coalesce(source->>'sha256','') !~ '^[a-f0-9]{64}$'
         or nullif(source->>'capturedAt','') is null then raise exception 'USMS source URL, SHA-256 and capture time are required'; end if;
      perform (source->>'capturedAt')::timestamptz;
      -- New aliases require the exact club page and its name, not swimmer membership.
      -- Previously imported VS packets remain compatible and retryable.
      if club_code <> 'VS' and (
        source#>>'{payload,clubHeader,code}' is distinct from club_code
        or source#>>'{payload,clubHeader,name}' is distinct from 'Wenatchee Valley Masters'
        or source#>>'{payload,clubHeader,url}' is distinct from
          '/results/meets/' || (item#>>'{meet,id}') || '/club/' || club_code
      ) then raise exception 'Wenatchee representation requires the matching source club heading and URL'; end if;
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
      if item ? 'split' and jsonb_typeof(item->'split') is distinct from 'boolean' then
        raise exception 'Split classification must be a boolean';
      end if;
      is_split := coalesce((item->>'split')::boolean,false);
      if is_split and kind <> 'swim' then raise exception 'Only individual entries can carry a split classification'; end if;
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
        'athleteName',case when kind = 'swim' then btrim(item#>>'{athlete,name}') else case when club_code = 'VS' then 'Velocity Swimming' else team_name end end,
        'date',raced_on,'datePrecision',date_precision,'meetStartDate',starts_on,'meetEndDate',ends_on,
        'event',event,'course',course,'time',coalesce(time_ms,0),'status',result_status,
        'round',coalesce(nullif(item->>'round',''),'F'),'team',team_id,'teamName',team_name,
        'gender',gender,'ageAtSwim',age,'official',true,'relay',kind='relay','relayLeg',null,
        'relayName',case when kind='relay' then coalesce(item->>'relayName','A') end,
        'relayAgeGroup',case when kind='relay' then age_group end,'split',is_split,'meetId',mid,
        'meet',item#>>'{meet,name}','moderationStatus','clear','moderationInherited',false,
        'calculationEligible',result_status='OK' and not is_split,'members',members,'splits',splits,
        'splitCoverage',case when jsonb_array_length(splits)>0 then 'partial' else 'unavailable' end,
        'lineupCoverage',case when jsonb_array_length(members)=4 then 'complete' when jsonb_array_length(members)>0 then 'partial' else 'unavailable' end);
      insert into public.masters_results(id,athlete_id,meet_id,kind,club_code,race_date,date_precision,course,event,gender,age,age_group,status,time_ms,race)
      values(rid,aid,mid,kind,club_code,raced_on,date_precision,course,event,gender,age,age_group,result_status,time_ms,race);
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

create or replace function public.masters_records_board(input jsonb default '{}')
returns jsonb language sql stable security invoker set search_path = '' as $$
  with scoped as (
    select r.* from public.masters_results r
    where club_code = any(case coalesce(input->>'team','velocity-masters')
      when 'velocity-masters' then array['VS']
      when 'wenatchee-valley-masters' then array['WVM','WENM']
      when 'all-wenatchee-masters' then array['VS','WVM','WENM']
      else array[]::text[] end)
  ), eligible as (
    select r.*, min(time_ms) over (partition by course,age_group,event,gender) best
    -- Preserve published split entries, but do not rank them as full races.
    -- Filter before min() so a split cannot hide a slower eligible finish.
    from scoped r where status = 'OK' and coalesce(race->>'split','false') <> 'true'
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
    'recordsUpdatedAt',(select max(created_at) from scoped))
$$;
create or replace function public.masters_rankings(input jsonb default '{}')
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('races',coalesce(jsonb_agg(race order by time_ms,race_date,id),'[]'),
    'records','{}'::jsonb,'hasMore',false)
  from public.masters_results r
  where status = 'OK'
    and coalesce(race->>'split','false') <> 'true'
    and club_code = any(case coalesce(input->>'team','velocity-masters')
      when 'velocity-masters' then array['VS']
      when 'wenatchee-valley-masters' then array['WVM','WENM']
      when 'all-wenatchee-masters' then array['VS','WVM','WENM']
      else array[]::text[] end)
    and (nullif(input->>'course','') is null or course = input->>'course')
    and (nullif(input->>'ageGroup','') is null or age_group = input->>'ageGroup')
    and (nullif(input->>'event','') is null or event = input->>'event')
    and (nullif(input->>'gender','') is null or gender = input->>'gender')
    and (nullif(input->>'relay','') is null or (kind = 'relay') = (input->>'relay')::boolean)
$$;
revoke all on function public.masters_records_board(jsonb), public.masters_rankings(jsonb) from public, anon, authenticated;
grant execute on function public.masters_records_board(jsonb), public.masters_rankings(jsonb) to anon, authenticated;
