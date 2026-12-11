-- Preserve exact historical source text while accepting explicitly reviewed spellings.
-- HMS remains an umbrella: each occurrence still requires its own local PDF proof.
alter table public.masters_results drop constraint masters_results_club_code_check;
alter table public.masters_results add constraint masters_results_club_code_check check (
  (club_code in ('VS','WVM','WENM') and subgroup_code is null)
  or (club_code = 'HMS' and subgroup_code is not null and subgroup_code in ('WVM','WVM-IW','WVM-12','Wenatchee Valley','Wenatchee Valley-35'))
);

create or replace function public.import_masters_results(input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb; source jsonb; canonical jsonb; previous jsonb; person jsonb; member jsonb;
  race jsonb; members jsonb; splits jsonb; outcome jsonb := '[]';
  club_code text; subgroup_code text; subgroup_review jsonb; local_result jsonb; regional_evidence jsonb; expected_tuple jsonb; local_tuple jsonb; local_members jsonb; source_context jsonb; local_parts text[]; local_time text; local_status text; local_ms integer; local_member jsonb;
  team_id text; team_name text; is_split boolean;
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
      subgroup_code := item->>'subgroupCode';
      if club_code = 'HMS' then
        if subgroup_code is null or subgroup_code not in ('WVM','WVM-IW','WVM-12','Wenatchee Valley','Wenatchee Valley-35') then
          raise exception 'HMS requires a verified per-result Wenatchee subgroup';
        end if;
      elsif club_code is null or club_code not in ('VS','WVM','WENM') or item ? 'subgroupCode' then
        raise exception 'Only verified direct clubs or reviewed HMS subgroups are supported';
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
      if club_code in ('WVM','WENM') and (
        source#>>'{payload,clubHeader,code}' is distinct from club_code
        or source#>>'{payload,clubHeader,name}' is distinct from 'Wenatchee Valley Masters'
        or source#>>'{payload,clubHeader,url}' is distinct from
          '/results/meets/' || (item#>>'{meet,id}') || '/club/' || club_code
      ) then raise exception 'Wenatchee representation requires the matching source club heading and URL'; end if;
      if club_code = 'HMS' then
        subgroup_review := source#>'{payload,subgroupReview}';
        local_result := subgroup_review->'localResult';
        regional_evidence := subgroup_review->'regionalEvidence';
        if source#>>'{payload,clubHeader,code}' is distinct from 'HMS'
           or coalesce(source#>>'{payload,clubHeader,name}','') not in ('Hydropower Masters Swim Club','Hydropower')
           or source#>>'{payload,clubHeader,url}' is distinct from '/results/meets/' || (item#>>'{meet,id}') || '/club/HMS'
           or jsonb_typeof(subgroup_review) is distinct from 'object'
           or subgroup_review->>'schemaVersion' is distinct from '1'
           or subgroup_review->>'reviewStatus' is distinct from 'visually-reviewed-exact-match'
           or nullif(subgroup_review->>'reviewedAt','') is null
           or coalesce(subgroup_review->>'sourceSnapshotSha256','') !~ '^[a-f0-9]{64}$'
           or subgroup_review->>'usmsMatchCount' is distinct from '1'
           or subgroup_review->>'localMatchCount' is distinct from '1'
           or coalesce((subgroup_review->>'localInventoryCount')::integer,0) < 1
           or subgroup_review->'matchedResult' is distinct from (item - 'source' - 'subgroupCode')
           or coalesce(source#>>'{payload,rowHtml}','') !~ '<tr[ >]'
           or local_result->>'sourceClubToken' is distinct from subgroup_code
           or local_result->>'localClubCode' is distinct from 'WVM'
           or not (regional_evidence->>'sourceLine' is not distinct from subgroup_code
             or (local_result->>'kind' = 'swim' and regional_evidence->>'sourceLine' is not distinct from (local_result->>'age') || ' ' || subgroup_code))
           or coalesce(regional_evidence->>'sourceUrl','') !~ '^https://inlandnwmastersnew\.org/.*\.pdf$'
           or coalesce(regional_evidence->>'sourceSha256','') !~ '^[a-f0-9]{64}$'
           or coalesce((regional_evidence->>'page')::integer,0) < 1
           or coalesce((regional_evidence->>'line')::integer,0) < 1
           or subgroup_review#>>'{localMeet,startDate}' is distinct from item#>>'{meet,startDate}'
           or subgroup_review#>>'{localMeet,endDate}' is distinct from item#>>'{meet,endDate}'
           or subgroup_review#>>'{localMeet,course}' is distinct from item->>'course'
           or coalesce((item->>'split')::boolean,false)
        then raise exception 'Reviewed subgroup source evidence is incomplete or inconsistent'; end if;
        perform (subgroup_review->>'reviewedAt')::timestamptz;
        if jsonb_typeof(regional_evidence->'contextBefore') is distinct from 'array'
           or jsonb_typeof(regional_evidence->'contextAfter') is distinct from 'array'
        then raise exception 'Reviewed subgroup requires the exact local row context'; end if;
        source_context := (regional_evidence->'contextBefore') || jsonb_build_array(regional_evidence->>'sourceLine') || (regional_evidence->'contextAfter');
        local_parts := regexp_match(local_result->>'event','^([0-9]+) (Free|Back|Breast|Fly|IM|Medley)( Relay)?$');
        if local_parts is null then raise exception 'Invalid local subgroup event'; end if;
        local_time := regexp_replace(local_result->>'timeText','[[:space:]]*(\(I\)|I)$','');
        local_status := case when local_time in ('DQ','NS','SCR','DNF','EXH') then local_time else 'OK' end;
        local_ms := null;
        if local_status = 'OK' then
          if local_time is null or local_time !~ '^([0-9]+:)?[0-9]{1,2}\.[0-9]{2}$' then raise exception 'Invalid local subgroup time'; end if;
          local_ms := case when strpos(local_time,':') > 0
            then split_part(local_time,':',1)::integer * 60000 + (split_part(local_time,':',2)::numeric * 1000)::integer
            else (local_time::numeric * 1000)::integer end;
        end if;
        local_tuple := jsonb_strip_nulls(jsonb_build_object('kind',local_result->>'kind',
          'event',local_parts[1] || '_' || case local_parts[2] when 'Free' then 'FR' when 'Back' then 'BK' when 'Breast' then 'BR' when 'Fly' then 'FL' when 'IM' then 'IM' else 'MED' end || case when local_parts[3] is not null then '-R' else '' end,
          'course',local_result->>'course','gender',local_result->>'gender','ageGroup',local_result->>'ageGroup',
          'status',local_status,'timeMs',local_ms));
        expected_tuple := jsonb_strip_nulls(jsonb_build_object('kind',item->>'kind','event',item->>'event','course',item->>'course',
          'gender',item->>'gender','ageGroup',item->>'ageGroup','status',item->>'status','timeMs',nullif(item->>'timeMs','')::integer));
        if not source_context ? (local_result->>'timeText') then raise exception 'Local time is absent from source row'; end if;
        if item->>'kind' = 'swim' then
          if source#>>'{payload,swimmerHeader,link,url}' is distinct from '/results/individual-results?SwimmerID=' || (item#>>'{athlete,usmsId}')
             or private.masters_subgroup_name_key(source#>>'{payload,swimmerHeader,heading}') is distinct from private.masters_subgroup_name_key(item#>>'{athlete,name}')
             or source#>>'{payload,swimmerHeader,category}' is distinct from
               (case item->>'gender' when 'F' then 'Women ' when 'M' then 'Men/Open ' else '' end) || (item->>'age')
          then raise exception 'Original USMS swimmer heading does not match the occurrence'; end if;
          local_tuple := local_tuple || jsonb_build_object('age',(local_result->>'age')::integer,'name',private.masters_subgroup_name_key(local_result->>'name'));
          expected_tuple := expected_tuple || jsonb_build_object('age',(item->>'age')::integer,'name',private.masters_subgroup_name_key(item#>>'{athlete,name}'));
          if not exists (select 1 from jsonb_array_elements_text(source_context) as context_line(value)
             where value = coalesce(local_result->>'sourceName',local_result->>'name')
                or regexp_replace(value,'^[0-9]+ ','') = coalesce(local_result->>'sourceName',local_result->>'name')
                or regexp_replace(value,'^[0-9]+ ','') = coalesce(local_result->>'sourceName',local_result->>'name') || ' ' || (local_result->>'age'))
             or private.masters_subgroup_name_key(coalesce(local_result->>'sourceName',local_result->>'name')) is distinct from private.masters_subgroup_name_key(local_result->>'name')
             or not (source_context ? (local_result->>'age')
               or exists (select 1 from jsonb_array_elements_text(source_context) as context_line(value)
                 where regexp_replace(value,'^[0-9]+ ','') = coalesce(local_result->>'sourceName',local_result->>'name') || ' ' || (local_result->>'age'))
               or regional_evidence->>'sourceLine' is not distinct from (local_result->>'age') || ' ' || subgroup_code) then raise exception 'Local swimmer fields are absent from source row'; end if;
        elsif item->>'kind' = 'relay' then
          if jsonb_typeof(local_result->'members') is distinct from 'array' or jsonb_array_length(local_result->'members') <> 4
             or jsonb_typeof(item->'members') is distinct from 'array' or jsonb_array_length(item->'members') <> 4
             or exists(select 1 from jsonb_array_elements(item->'members') m where coalesce(m->>'usmsId','') !~ '^[A-Za-z0-9_-]{1,80}$')
             or coalesce(local_result->>'relayName','') !~ '^[A-Z]$' or not source_context ? (local_result->>'relayName')
             or (coalesce(item->>'relayName','') <> '' and item->>'relayName' is distinct from local_result->>'relayName')
             or subgroup_review#>>'{relayLetterComparison,local}' is distinct from local_result->>'relayName'
             or subgroup_review#>>'{relayLetterComparison,usms}' is distinct from item->>'relayName'
             or subgroup_review#>>'{relayLetterComparison,status}' is distinct from
               (case when coalesce(item->>'relayName','') = '' then 'usms-not-published' else 'matched' end)
          then raise exception 'Reviewed subgroup relay requires four ordered members with global USMS IDs and the local team letter'; end if;
          local_members := '[]';
          for local_member in select value from jsonb_array_elements(local_result->'members') loop
            local_parts := regexp_match(local_member#>>'{}','^(.*)[[:space:]]([MW])([0-9]{1,3})$');
            if local_parts is null or not (source_context ? (local_member#>>'{}')
              or source_context ? ((jsonb_array_length(local_members)+1)::text || ') ' || (local_member#>>'{}'))) then raise exception 'Local relay lineup is absent or incomplete'; end if;
            local_members := local_members || jsonb_build_array(jsonb_build_object('leg',jsonb_array_length(local_members)+1,
              'name',private.masters_subgroup_name_key(local_parts[1]),'gender',case local_parts[2] when 'W' then 'F' else 'M' end,'age',local_parts[3]::integer));
          end loop;
          local_tuple := local_tuple || jsonb_build_object('members',local_members);
          select jsonb_agg(jsonb_build_object('leg',(m->>'leg')::integer,'name',private.masters_subgroup_name_key(m->>'name'),
            'gender',m->>'gender','age',(m->>'age')::integer) order by n) into local_members
            from jsonb_array_elements(item->'members') with ordinality entries(m,n);
          expected_tuple := expected_tuple || jsonb_build_object('members',local_members);
        else raise exception 'Invalid reviewed subgroup result kind'; end if;
        if local_tuple is distinct from expected_tuple or subgroup_review->'localCanonical' is distinct from expected_tuple then
          raise exception 'Local subgroup identity or performance does not match the USMS occurrence';
        end if;
        local_parts := regexp_match(regional_evidence->>'eventHeading','^(?:Event[[:space:]]+[0-9]+[A-Z]?[[:space:]]+|#[0-9]+[A-Z]?[[:space:]]+)?(Women|Men|Mixed)[[:space:]]+([0-9]+(?:-[0-9]+|\+))[[:space:]]+([0-9]+)[[:space:]]+(Yard|SC Meter|LC Meter)[[:space:]]+(Free|Freestyle|Back|Backstroke|Breast|Breaststroke|Fly|Butterfly|IM|Medley)(?: Mixed)?( Relay)?$');
        if local_parts is null or local_parts[2] is distinct from item->>'ageGroup'
           or (case local_parts[1] when 'Women' then 'F' when 'Men' then 'M' else 'X' end) is distinct from item->>'gender'
           or (case local_parts[4] when 'Yard' then 'SCY' when 'SC Meter' then 'SCM' else 'LCM' end) is distinct from item->>'course'
           or local_parts[3] || ' ' || (case local_parts[5] when 'Freestyle' then 'Free' when 'Backstroke' then 'Back' when 'Breaststroke' then 'Breast' when 'Butterfly' then 'Fly' else local_parts[5] end) || coalesce(local_parts[6],'') is distinct from local_result->>'event'
        then raise exception 'Local subgroup event heading mismatch'; end if;
      end if;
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
        'relayName',case when kind='relay' then case when club_code='HMS'
          then coalesce(nullif(item->>'relayName',''),local_result->>'relayName')
          else coalesce(item->>'relayName','A') end end,
        'relayAgeGroup',case when kind='relay' then age_group end,'split',is_split,'meetId',mid,
        'meet',item#>>'{meet,name}','moderationStatus','clear','moderationInherited',false,
        'calculationEligible',result_status='OK' and not is_split,'members',members,'splits',splits,
        'splitCoverage',case when jsonb_array_length(splits)>0 then 'partial' else 'unavailable' end,
        'lineupCoverage',case when jsonb_array_length(members)=4 then 'complete' when jsonb_array_length(members)>0 then 'partial' else 'unavailable' end);
      insert into public.masters_results(id,athlete_id,meet_id,kind,club_code,subgroup_code,race_date,date_precision,course,event,gender,age,age_group,status,time_ms,race)
      values(rid,aid,mid,kind,club_code,subgroup_code,raced_on,date_precision,course,event,gender,age,age_group,result_status,time_ms,race);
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

-- Previously reviewed relays keep their national canonical letter unchanged.
-- Backfill only the public label when the stored private review proves the local letter.
update public.masters_results r
set race = jsonb_set(r.race,'{relayName}',to_jsonb(s.source#>>'{payload,subgroupReview,localResult,relayName}'))
from private.masters_result_sources s
where s.result_id = r.id
  and r.kind = 'relay' and r.club_code = 'HMS'
  and r.subgroup_code in ('WVM','WVM-IW','WVM-12','Wenatchee Valley','Wenatchee Valley-35')
  and r.race->>'relayName' = ''
  and s.canonical->>'relayName' = ''
  and s.canonical->>'kind' = 'relay' and s.canonical->>'clubCode' = 'HMS'
  and s.canonical->>'subgroupCode' = r.subgroup_code
  and r.id = 'usms-' || (s.canonical->>'id')
  and s.source#>>'{payload,clubHeader,code}' = 'HMS'
  and s.source#>>'{payload,clubHeader,name}' in ('Hydropower Masters Swim Club','Hydropower')
  and s.source#>>'{payload,clubHeader,url}' = '/results/meets/' || (s.canonical#>>'{meet,id}') || '/club/HMS'
  and s.source#>>'{payload,subgroupReview,schemaVersion}' = '1'
  and s.source#>>'{payload,subgroupReview,reviewStatus}' = 'visually-reviewed-exact-match'
  and s.source#>'{payload,subgroupReview,matchedResult}' = s.canonical - 'subgroupCode'
  and s.source#>>'{payload,subgroupReview,localResult,kind}' = 'relay'
  and s.source#>>'{payload,subgroupReview,localResult,localClubCode}' = 'WVM'
  and s.source#>>'{payload,subgroupReview,localResult,sourceClubToken}' = r.subgroup_code
  and s.source#>>'{payload,subgroupReview,regionalEvidence,sourceLine}' = r.subgroup_code
  and s.source#>>'{payload,subgroupReview,localResult,relayName}' ~ '^[A-Z]$'
  and s.source#>>'{payload,subgroupReview,relayLetterComparison,local}' = s.source#>>'{payload,subgroupReview,localResult,relayName}'
  and s.source#>>'{payload,subgroupReview,relayLetterComparison,usms}' = ''
  and s.source#>>'{payload,subgroupReview,relayLetterComparison,status}' = 'usms-not-published';

create or replace function public.masters_records_board(input jsonb default '{}')
returns jsonb language sql stable security invoker set search_path = '' as $$
  with scoped as (
    select r.* from public.masters_results r
    where case coalesce(input->>'team','velocity-masters')
      when 'velocity-masters' then club_code = 'VS'
      when 'wenatchee-valley-masters' then club_code in ('WVM','WENM') or (club_code = 'HMS' and subgroup_code in ('WVM','WVM-IW','WVM-12','Wenatchee Valley','Wenatchee Valley-35'))
      when 'all-wenatchee-masters' then club_code in ('VS','WVM','WENM') or (club_code = 'HMS' and subgroup_code in ('WVM','WVM-IW','WVM-12','Wenatchee Valley','Wenatchee Valley-35'))
      else false end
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
    and case coalesce(input->>'team','velocity-masters')
      when 'velocity-masters' then club_code = 'VS'
      when 'wenatchee-valley-masters' then club_code in ('WVM','WENM') or (club_code = 'HMS' and subgroup_code in ('WVM','WVM-IW','WVM-12','Wenatchee Valley','Wenatchee Valley-35'))
      when 'all-wenatchee-masters' then club_code in ('VS','WVM','WENM') or (club_code = 'HMS' and subgroup_code in ('WVM','WVM-IW','WVM-12','Wenatchee Valley','Wenatchee Valley-35'))
      else false end
    and (nullif(input->>'course','') is null or course = input->>'course')
    and (nullif(input->>'ageGroup','') is null or age_group = input->>'ageGroup')
    and (nullif(input->>'event','') is null or event = input->>'event')
    and (nullif(input->>'gender','') is null or gender = input->>'gender')
    and (nullif(input->>'relay','') is null or (kind = 'relay') = (input->>'relay')::boolean)
$$;
revoke all on function public.masters_records_board(jsonb), public.masters_rankings(jsonb) from public, anon, authenticated;
grant execute on function public.masters_records_board(jsonb), public.masters_rankings(jsonb) to anon, authenticated;
