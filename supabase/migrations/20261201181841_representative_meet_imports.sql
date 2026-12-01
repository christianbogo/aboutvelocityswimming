-- Opt-in IES representative individual results use the existing Velocity archive.
-- Source affiliation remains intact, and no representative row can create a
-- swimmer or infer membership from a name alone.
create function private.resolve_file_athlete(candidate jsonb, source jsonb, require_existing_velocity boolean) returns text
language plpgsql set search_path='' as $$
declare aid text; ids text[]; current_data jsonb; member_hash text:=nullif(candidate->>'memberHash','');
 first_name text:=btrim(candidate->>'first'); last_name text:=btrim(candidate->>'last'); fullname text; body jsonb;
begin
 fullname:=lower(first_name||' '||last_name);
 if coalesce(first_name,'')='' or coalesce(last_name,'')='' or coalesce(candidate->>'gender','') not in ('F','M','X') then raise exception 'Swimmer identity is incomplete.'; end if;
 if member_hash is not null then
  if member_hash !~ '^[a-f0-9]{24}$' then raise exception 'Invalid stable swimmer identity.'; end if;
  select array_agg(distinct t.athlete_id) into ids from private.source_swimmer_targets(member_hash) t;
  if cardinality(ids)>1 then raise exception 'Source swimmer identity is ambiguous.'; end if;
  aid:=ids[1];
 end if;
 if aid is null then
  select array_agg(a.id) into ids from public.athletes a join public.people p on p.id=a.person_id
   where lower(btrim(p.name))=fullname or exists(select 1 from jsonb_array_elements_text(coalesce(a.data->'aliases','[]')) alias where lower(btrim(alias))=fullname);
  if cardinality(ids)>0 then
   select array_agg(id) into ids from public.athletes where id=any(ids) and data->>'dob'=candidate->>'dob' and data->>'gender'=candidate->>'gender';
   if coalesce(cardinality(ids),0)<>1 then raise exception 'Name matches need one verified birthday/category match. Link the swimmer manually.'; end if;
   aid:=ids[1];
  end if;
 end if;
 if aid is not null then
  current_data:=private.result_record('athlete',aid);
  if require_existing_velocity
   and not exists(select 1 from public.workshare_athletes where times_athlete_id=aid and not is_archived)
   and not exists(select 1 from public.swims where athlete_id=aid and data->>'teamId'='velocity-swimming'
    and data#>>'{sourceObservation,affiliation,lscCode}'='IE'
    and (data#>>'{sourceObservation,affiliation,clubCode}' in ('VS','IEVS')
      or (data#>>'{sourceObservation,affiliation,clubCode}'='CUDA'
       and data#>>'{sourceObservation,historicalAffiliationVerified}'='true'))) then
   raise exception 'Representative results require an existing swimmer with verified Velocity history.';
  end if;
  if (candidate->>'dob' is not null and current_data->>'dob' is not null and candidate->>'dob'<>current_data->>'dob')
   or (current_data->>'gender' is not null and candidate->>'gender'<>current_data->>'gender') then raise exception 'Source identity disagrees with the existing swimmer.'; end if;
 else
  if require_existing_velocity then raise exception 'Representative results cannot create swimmers. Link a verified existing Velocity swimmer first.'; end if;
  if member_hash is null or coalesce(candidate->>'dob','') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(candidate->>'dob','date') then
   raise exception 'A new swimmer requires a stable source ID, full name, birthday, and category.'; end if;
  aid:='ath_file_'||member_hash;
  if exists(select 1 from public.athletes where id=aid) then raise exception 'Swimmer ID conflict. Link the existing profile manually.'; end if;
  body:=jsonb_build_object('id',aid,'name',jsonb_build_object('first',first_name,'last',last_name),'gender',candidate->>'gender',
   'dob',candidate->>'dob','teamId','velocity-swimming','status','inactive','aliases',jsonb_build_array(first_name||' '||last_name),
   'sourceObservation',jsonb_build_object('memberIdHash',member_hash));
  perform private.validate_managed_result('athlete',aid,body);
  perform private.put_record('athletes/'||aid,body);
  perform private.result_audit('athletes/'||aid,null,body,source);
 end if;
 if member_hash is not null then perform private.claim_athlete_identity('hytek-member',member_hash,aid,source); end if;
 return aid;
end; $$;

-- Keep the normal meet-file resolver's existing signature and behavior.
CREATE OR REPLACE FUNCTION private.file_athlete(candidate jsonb, source jsonb)
RETURNS text LANGUAGE sql SET search_path='' AS $function$
 SELECT private.resolve_file_athlete(candidate,source,false);
$function$;

CREATE FUNCTION private.import_meet_results_batch(input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
 SET statement_timeout TO '45s'
AS $function$
declare row jsonb; source jsonb; meet jsonb; ids text[]; mid text; aid text; rid text; body jsonb; current_data jsonb;
 outcomes jsonb:='[]'; members jsonb; member jsonb; athlete jsonb; code text; changed_events text[]:='{}';
 source_hash text; row_status text; imported integer:=0; age_n integer; candidate_base jsonb; match_count integer; representative boolean;
begin
 if not private.is_data_owner() then raise insufficient_privilege using message='Only the data owner can import results.'; end if;
 if jsonb_typeof(input->'rows') is distinct from 'array' or jsonb_array_length(input->'rows')>100 or pg_column_size(input)>1500000 then raise invalid_parameter_value using message='Import at most 100 bounded result rows per request.'; end if;
 perform pg_advisory_xact_lock(hashtext('velocity-records'));
 perform set_config('velocity.defer_bests','true',true);
 for row in select * from jsonb_array_elements(input->'rows') loop
  begin
   source:=row->'source'; rid:=null; aid:=null; mid:=null; current_data:=null; age_n:=null;
   if row->>'issue' is not null then raise exception '%',row->>'issue'; end if;
   if row->>'kind' not in ('swim','relay') or coalesce(source->>'format','') not in ('hy3','cl2','sd3')
    or coalesce(source->>'sha256','') !~ '^[a-f0-9]{64}$' or coalesce(source->>'line','') !~ '^[1-9][0-9]{0,7}$'
    or source-array['filename','sha256','line','format','companion','url'] <> '{}'::jsonb
    or (source ? 'url' and (jsonb_typeof(source->'url') is distinct from 'string' or length(source->>'url')>2048 or source->>'url' !~ '^https?://[^/[:space:]?#]+[^[:space:]]*$'))
    or (source ? 'companion' and ((source->'companion')-array['filename','sha256','line']<>'{}'::jsonb or coalesce(source#>>'{companion,sha256}','') !~ '^[a-f0-9]{64}$' or coalesce(source#>>'{companion,line}','') !~ '^[1-9][0-9]{0,7}$' or length(coalesce(source#>>'{companion,filename}','')) not between 1 and 300))
    or length(coalesce(source->>'filename','')) not between 1 and 300 then raise exception 'Invalid result file provenance.'; end if;
   representative:=coalesce(row#>>'{team,lscCode}'='IE' and row#>>'{team,clubCode}' in ('IE','IES','IEAS'),false);
   if row#>>'{team,lscCode}' is distinct from 'IE' or not coalesce((row#>>'{team,clubCode}' in ('VS','IEVS')
    or (row#>>'{team,clubCode}'='CUDA' and input->>'includeHistoricalCuda'='true')
    or (representative and input->>'includeRepresentativeTeams'='true')),false) then
    outcomes:=outcomes||jsonb_build_array(jsonb_build_object('filename',source->>'filename','line',source->'line','status','skipped','message','Outside the selected Velocity scope. Historical CUDA and IES representative results each require an explicit choice.'));
    continue;
   end if;
   if representative and row->>'kind'<>'swim' then
    outcomes:=outcomes||jsonb_build_array(jsonb_build_object('filename',source->>'filename','line',source->'line','status','skipped','message','Representative relays are not Velocity team results; individual swims only.'));
    continue;
   end if;
   meet:=row->'meet';
   if nullif(btrim(meet->>'name'),'') is null or coalesce(meet->>'startsOn','') !~ '^\d{4}-\d{2}-\d{2}$'
    or coalesce(meet->>'endsOn','') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(meet->>'startsOn','date')
    or not pg_input_is_valid(meet->>'endsOn','date') or meet->>'endsOn'<meet->>'startsOn' then raise exception 'Invalid meet header.'; end if;
   mid:=nullif(input->>'meetId','');
   if mid is not null then
    if private.result_record('meet',mid) is null then raise exception 'Selected meet no longer exists.'; end if;
   else
    select array_agg(id) into ids from public.meets where lower(btrim(data->>'name'))=lower(btrim(meet->>'name'))
     and coalesce(data->>'startsOn',data->>'startDate',data#>>'{dates,startDate}')=meet->>'startsOn';
    if cardinality(ids)>1 then raise exception 'Multiple meets match. Select the existing meet before retrying.'; end if;
    mid:=ids[1];
    if mid is null then
     mid:='meet_file_'||md5(lower(btrim(meet->>'name'))||'|'||(meet->>'startsOn'));
     body:=jsonb_build_object('id',mid,'name',meet->>'name','dates',jsonb_build_object('startDate',meet->>'startsOn','endDate',meet->>'endsOn'),
      'startsOn',meet->>'startsOn','endsOn',meet->>'endsOn');
     perform private.validate_managed_result('meet',mid,body);
     perform private.put_record('meets/'||mid,body); perform private.result_audit('meets/'||mid,null,body,source);
    end if;
   end if;
   meet:=private.result_record('meet',mid);
   if row->>'kind'='swim' then aid:=private.resolve_file_athlete(row->'athlete',source,representative); athlete:=private.result_record('athlete',aid);
   else
    if jsonb_typeof(row->'members') is distinct from 'array' or jsonb_array_length(row->'members')>4 then raise exception 'Invalid relay lineup.'; end if;
    members:='[]';
    for member in select * from jsonb_array_elements(row->'members') loop
     aid:=private.file_athlete(member->'athlete',source); athlete:=private.result_record('athlete',aid);
     members:=members||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('leg',member->'leg','athleteId',aid,
      'name',trim((athlete#>>'{name,first}')||' '||(athlete#>>'{name,last}')),'gender',athlete->'gender','timeMs',member->'timeMs')));
    end loop;
   end if;
   code:=(row->>'distance')||'_'||(case when row->>'kind'='relay' then case when row->>'stroke'='IM' then 'MED-R' else 'FR-R' end else row->>'stroke' end)||'_'||(row->>'course');
   body:=jsonb_build_object('teamId','velocity-swimming','distance',row->'distance','stroke',row->'stroke','course',row->'course',
    'eventCode',code,'round',row->'round','status',row->'status','timeMs',row->'timeMs','gender',row->'gender','isOfficial',true,
    'isRelay',false,'meet',jsonb_build_object('id',mid,'name',meet->>'name','date',row->>'date'),
    'splits',coalesce(row->'splits','[]'),'splitCoverage',coalesce(row->>'splitCoverage','unavailable'),
    'sourceObservation',source||jsonb_build_object('eventNumber',row->>'eventNumber','affiliation',jsonb_build_object('lscCode',row#>>'{team,lscCode}','clubCode',row#>>'{team,clubCode}','name',row#>>'{team,name}'),'representativeAffiliationVerified',case when representative then true else null end,'historicalAffiliationVerified',case when row#>>'{team,clubCode}'='CUDA' then true else null end),
    'metadata',jsonb_build_object('source','meet_file','createdAt',now()));
   if row->>'kind'='swim' then
    if row ? 'ageAtSwim' then age_n:=(row->>'ageAtSwim')::integer;
    elsif athlete->>'dob' is not null then age_n:=extract(year from age((row->>'date')::date,(athlete->>'dob')::date)); end if;
    body:=body||jsonb_build_object('athleteId',aid,'athleteName',athlete->'name','ageGroup',coalesce(row->>'ageGroup','Open'));
    if age_n is not null then body:=body||jsonb_build_object('ageAtSwim',age_n); end if;
    if row#>>'{athlete,memberHash}' is not null then body:=jsonb_set(body,'{sourceObservation,memberIdHash}',row#>'{athlete,memberHash}'); end if;
   else body:=(body-'isRelay')||jsonb_build_object('relayName',coalesce(nullif(row->>'relayName',''),'A'),'ageGroup',coalesce(row->>'ageGroup','Open'),'members',members,'timeDisplay',case when row->>'status'='OK' then ((row->>'timeMs')::bigint/60000)::text||':'||lpad((((row->>'timeMs')::bigint%60000)/1000)::text,2,'0')||'.'||lpad((((row->>'timeMs')::bigint%1000)/10)::text,2,'0') else row->>'status' end); end if;
   candidate_base:=private.result_identity_base(row->>'kind',body);
   select count(*),min(id) into match_count,rid from (
    select id,data from public.swims where row->>'kind'='swim' and athlete_id=aid and meet_id=mid and event_code=code
    union all select id,data from public.relay_results where row->>'kind'='relay' and meet_id=mid and event_code=code
   ) candidates where private.result_identity_base(row->>'kind',data)=candidate_base;
   if match_count>1 then raise exception 'Multiple existing occurrences match; choose the correct result in the editor.'; end if;
   if rid is not null then
    current_data:=private.result_record(row->>'kind',rid);
    if current_data->'timeMs' is distinct from body->'timeMs' or current_data->'status' is distinct from body->'status' or current_data->'gender' is distinct from body->'gender'
     or (row ? 'ageAtSwim' and current_data ? 'ageAtSwim' and current_data->'ageAtSwim' is distinct from body->'ageAtSwim')
     or (body->'splits'<>'[]'::jsonb and coalesce(current_data->'splits','[]') is distinct from body->'splits')
     or (row->>'kind'='relay' and body->'members'<>'[]'::jsonb and current_data->'members' is distinct from body->'members') then
     raise exception 'Existing result has different facts. Edit it manually; files never overwrite results.'; end if;
    row_status:='duplicate';
   else
    rid:='file_'||md5(candidate_base::text);
    body:=body||jsonb_build_object('id',rid,'raceIdentity',jsonb_build_object('occurrence','single','reviewed',true,'method','meet_file',
      'basis','One identified start in the supplied meet results file','sha256',source->>'sha256','line',source->'line'));
    source_hash:=(source->>'sha256')||':'||(source->>'line')||':'||(row->>'round');
    body:=body||jsonb_build_object('externalResult',jsonb_build_object('namespace','meet-file','id',source_hash));
    perform private.validate_managed_result(row->>'kind',rid,body);
    perform private.put_record(private.result_path(row->>'kind',rid),body);
    perform private.result_audit(private.result_path(row->>'kind',rid),null,body,source);
    changed_events:=array_append(changed_events,code);
    imported:=imported+1; row_status:='saved';
   end if;
   outcomes:=outcomes||jsonb_build_array(jsonb_build_object('filename',source->>'filename','line',source->'line','status',row_status,'id',rid,
    'message',case when row_status='duplicate' then 'Already recorded.' else 'Saved.' end));
  exception when others then
   outcomes:=outcomes||jsonb_build_array(jsonb_build_object('filename',source->>'filename','line',source->'line','status','error','message',left(sqlerrm,400)));
  end;
 end loop;
 perform set_config('velocity.defer_bests','false',true);
 if cardinality(changed_events)>0 then perform private.rebuild_bests_for_events(array(select distinct unnest(changed_events))); end if;
 if imported>0 then perform private.refresh_result_record_events(array(select distinct unnest(changed_events))); end if;
 return jsonb_build_object('outcomes',outcomes,'saved',imported);
end; $function$;

-- The public entry point preserves its existing grants and owner check. A preview
-- runs the exact writer in a subtransaction and rolls back all of its effects,
-- including new identities, meets, audit rows, rankings, and refresh queues.
CREATE OR REPLACE FUNCTION public.import_meet_results(input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = '' SET statement_timeout = '45s'
AS $function$
DECLARE answer jsonb; planned jsonb; option_name text;
BEGIN
 IF NOT private.is_data_owner() THEN
  RAISE insufficient_privilege USING message='Only the data owner can import results.';
 END IF;
 IF jsonb_typeof(input) IS DISTINCT FROM 'object' THEN
  RAISE invalid_parameter_value USING message='Expected an import request.';
 END IF;
 FOREACH option_name IN ARRAY ARRAY['dryRun','includeRepresentativeTeams','includeHistoricalCuda'] LOOP
  IF input ? option_name AND jsonb_typeof(input->option_name) IS DISTINCT FROM 'boolean' THEN
   RAISE invalid_parameter_value USING message='Import options must be booleans.';
  END IF;
 END LOOP;
 IF input->>'dryRun'='true' THEN
  BEGIN
   answer:=private.import_meet_results_batch(input);
   RAISE SQLSTATE 'PDR01' USING message='Rollback import preview';
  EXCEPTION WHEN SQLSTATE 'PDR01' THEN
   -- PL/pgSQL locals survive the subtransaction rollback; database writes do not.
   NULL;
  END;
  SELECT coalesce(jsonb_agg(CASE WHEN item->>'status'='saved'
    THEN item||jsonb_build_object('status','planned','message','Ready to save.') ELSE item END ORDER BY position),'[]')
   INTO planned FROM jsonb_array_elements(answer->'outcomes') WITH ORDINALITY rows(item,position);
  RETURN answer||jsonb_build_object('outcomes',planned,'saved',0,'wouldSave',answer->'saved','dryRun',true);
 END IF;
 RETURN private.import_meet_results_batch(input)||jsonb_build_object('dryRun',false);
END; $function$;

REVOKE ALL ON FUNCTION private.resolve_file_athlete(jsonb,jsonb,boolean), private.import_meet_results_batch(jsonb)
 FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.import_meet_results(jsonb) FROM PUBLIC, anon;
NOTIFY pgrst, 'reload schema';
