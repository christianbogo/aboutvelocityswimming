begin;
-- Snapshot every writer-owned relation so a preview cannot quietly change
-- identities, prerequisites, audit evidence, bests, or pending refresh work.
create function pg_temp.import_state() returns jsonb language plpgsql as $$
declare relation text; digest text; answer jsonb:='{}';
begin
 foreach relation in array array['public.people','public.athletes','public.meets','public.swims','public.relay_results',
  'private.athlete_source_identities','private.result_occurrences','private.result_source_identities',
  'private.result_change_log','public.athlete_bests','public.team_record_holders','private.team_record_refresh_queue'] loop
  execute format('select md5(coalesce(string_agg(to_jsonb(t)::text,'''' order by to_jsonb(t)::text),'''')) from %s t',relation) into digest;
  answer:=answer||jsonb_build_object(relation,digest);
 end loop;
 return answer;
end;$$;
do $test$
declare uid uuid; outsider uuid:=gen_random_uuid(); row jsonb; changed jsonb; receipt jsonb; before_state jsonb; expected_id text; rejected boolean;
begin
 perform private.put_record('teams/velocity-swimming','{"name":"Velocity Swimming","lscCode":"IE","clubCode":"VS"}');
 select id into uid from auth.users where email='christiancutter02@gmail.com';
 if uid is null then uid:=gen_random_uuid(); insert into auth.users(id,email,email_confirmed_at,role) values(uid,'christiancutter02@gmail.com',now(),'authenticated'); end if;
 insert into auth.users(id,email,email_confirmed_at,role) values(outsider,'representative-outsider@example.test',now(),'authenticated');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
 rejected:=false;
 begin perform public.import_meet_results('{"rows":[],"dryRun":true}'); exception when insufficient_privilege then rejected:=true; end;
 if not rejected then raise exception 'Non-owner preview was allowed'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
 row:='{"kind":"swim","source":{"filename":"representative.sd3","sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","line":4,"format":"sd3","url":"https://results.example.test/zones.zip"},"meet":{"name":"Representative Fixture Club Meet","startsOn":"2025-07-01","endsOn":"2025-07-01"},"team":{"clubCode":"VS","lscCode":"IE","name":"Velocity Swimming"},"athlete":{"first":"Representative","last":"Swimmer","dob":"2011-01-02","gender":"F","memberHash":"cccccccccccccccccccccccc"},"eventNumber":"5","distance":100,"stroke":"FR","course":"LCM","gender":"F","date":"2025-07-01","round":"F","status":"OK","timeMs":62000,"splits":[],"splitCoverage":"unavailable"}';
 before_state:=pg_temp.import_state();
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row,row),'dryRun',true));
 if receipt->>'saved'<>'0' or receipt->>'wouldSave'<>'1' or receipt->>'dryRun'<>'true'
  or receipt#>>'{outcomes,0,status}'<>'planned' or receipt#>>'{outcomes,1,status}'<>'duplicate' then raise exception 'Preview did not simulate intra-batch duplicates: %',receipt; end if;
 if pg_temp.import_state() is distinct from before_state then raise exception 'Preview left persistent changes'; end if;
 expected_id:=receipt#>>'{outcomes,0,id}';
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row)));
 if receipt->>'saved'<>'1' or receipt#>>'{outcomes,0,id}'<>expected_id then raise exception 'Preview/apply mismatch: %',receipt; end if;
 -- A real club performance establishes history; the representative affiliation
 -- must not itself be used to infer that an unrelated swimmer belongs to VS.
 row:=jsonb_set(row,'{source,line}','5')||'{"meet":{"name":"Representative Fixture Zones","startsOn":"2025-08-07","endsOn":"2025-08-10"},"date":"2025-08-08","team":{"clubCode":"IE","lscCode":"IE","name":"IES All-Stars"}}';
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row)));
 if receipt#>>'{outcomes,0,status}'<>'skipped' then raise exception 'Representative opt-in not required'; end if;
 before_state:=pg_temp.import_state();
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row,row),'includeRepresentativeTeams',true,'dryRun',true));
 if receipt->>'wouldSave'<>'1' or receipt#>>'{outcomes,0,status}'<>'planned' or receipt#>>'{outcomes,1,status}'<>'duplicate' then raise exception 'Representative preview failed: %',receipt; end if;
 if pg_temp.import_state() is distinct from before_state then raise exception 'Representative preview left persistent changes'; end if;
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row),'includeRepresentativeTeams',true));
 if receipt->>'saved'<>'1' then raise exception 'Verified representative swim failed: %',receipt; end if;
 expected_id:=receipt#>>'{outcomes,0,id}';
 changed:=private.result_record('swim',expected_id);
 if changed#>>'{sourceObservation,affiliation,clubCode}'<>'IE' or changed#>>'{sourceObservation,affiliation,name}'<>'IES All-Stars'
  or changed#>>'{sourceObservation,representativeAffiliationVerified}'<>'true' or changed#>>'{sourceObservation,url}'<>'https://results.example.test/zones.zip' then raise exception 'Representative affiliation/source lost: %',changed; end if;
 if not exists(select 1 from private.result_change_log where record_path='swims/'||expected_id and source->>'url'='https://results.example.test/zones.zip') then raise exception 'Download provenance missing from audit'; end if;
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row),'includeRepresentativeTeams',true));
 if receipt#>>'{outcomes,0,status}'<>'duplicate' then raise exception 'Representative retry duplicated swim'; end if;
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row||'{"timeMs":61000}'),'includeRepresentativeTeams',true,'dryRun',true));
 if receipt#>>'{outcomes,0,status}'<>'error' or receipt->>'wouldSave'<>'0' then raise exception 'Preview missed conflicting result facts'; end if;
 -- Unknown swimmer, name-only match, and conflicting birthday all stay rejected.
 for changed in select * from jsonb_array_elements(jsonb_build_array(
  row||'{"athlete":{"first":"Unknown","last":"Swimmer","dob":"2011-01-02","gender":"F","memberHash":"dddddddddddddddddddddddd"}}',
  row||jsonb_build_object('athlete',(row->'athlete')-'memberHash'-'dob'),
  row||jsonb_build_object('athlete',(row->'athlete')||'{"dob":"2012-01-02"}')
 )) loop
  receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(changed),'includeRepresentativeTeams',true));
  if receipt#>>'{outcomes,0,status}'<>'error' then raise exception 'Unverified identity accepted: %',receipt; end if;
 end loop;
 if exists(select 1 from public.athletes where id='ath_file_dddddddddddddddddddddddd') then raise exception 'Representative result created an athlete'; end if;
 -- The documented older Senior Zones abbreviation uses the same scope.
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row||'{"round":"P","team":{"clubCode":"IEAS","lscCode":"IE","name":"Inland Empire All-Stars"}}'),'includeRepresentativeTeams',true,'dryRun',true));
 if receipt->>'wouldSave'<>'1' then raise exception 'Historical IEAS abbreviation rejected: %',receipt; end if;
 -- Current linked roster membership is sufficient even with no prior results.
 perform public.manage_result_records('{"action":"save","kind":"athlete","id":"representative-roster","version":"new","data":{"id":"representative-roster","name":{"first":"Roster","last":"Swimmer"},"gender":"F","status":"inactive","dob":"2011-01-02","teamId":"velocity-swimming"}}');
 changed:=jsonb_set(row,'{source,line}','6')||'{"athlete":{"first":"Roster","last":"Swimmer","dob":"2011-01-02","gender":"F"},"team":{"clubCode":"IES","lscCode":"IE","name":"IES All Star"}}';
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(changed),'includeRepresentativeTeams',true));
 if receipt#>>'{outcomes,0,status}'<>'error' then raise exception 'Existing profile alone inferred Velocity membership'; end if;
 insert into public.workshare_accounts(id,full_name) values('representative-family','Synthetic Family');
 insert into public.workshare_athletes(account_id,full_name,times_athlete_id) values('representative-family','Roster Swimmer','representative-roster');
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(changed),'includeRepresentativeTeams',true,'dryRun',true));
 if receipt->>'wouldSave'<>'1' then raise exception 'Linked current roster was not recognized: %',receipt; end if;
 update public.workshare_athletes set is_archived=true where times_athlete_id='representative-roster';
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(changed),'includeRepresentativeTeams',true));
 if receipt#>>'{outcomes,0,status}'<>'error' then raise exception 'Archived roster without history accepted'; end if;
 -- No broad club override, relay attribution, URL schemes, or truthy strings.
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(row||'{"team":{"clubCode":"OTHER","lscCode":"IE"}}',row||'{"kind":"relay","members":[]}'),'includeRepresentativeTeams',true));
 if receipt#>>'{outcomes,0,status}'<>'skipped' or receipt#>>'{outcomes,1,status}'<>'skipped' then raise exception 'Scope expanded to other clubs/relays: %',receipt; end if;
 receipt:=public.import_meet_results(jsonb_build_object('rows',jsonb_build_array(jsonb_set(row,'{source,url}','"file:///private/results.sd3"')),'includeRepresentativeTeams',true));
 if receipt#>>'{outcomes,0,status}'<>'error' then raise exception 'Invalid source URL accepted'; end if;
 rejected:=false;
 begin perform public.import_meet_results('{"rows":[],"dryRun":"true"}'); exception when invalid_parameter_value then rejected:=true; end;
 if not rejected then raise exception 'Truthy preview option accepted'; end if;
 if has_function_privilege('authenticated','private.import_meet_results_batch(jsonb)','EXECUTE') or has_function_privilege('anon','public.import_meet_results(jsonb)','EXECUTE') then raise exception 'Import privileges expanded'; end if;
end;$test$;
rollback;
