begin;
do $test$
declare uid uuid; outsider uuid:=gen_random_uuid(); r jsonb; rejected boolean:=false; race jsonb; standard jsonb; team_day date:=(now() at time zone 'America/Los_Angeles')::date; boundary jsonb;
begin
 select id into uid from auth.users where email='christiancutter02@gmail.com';
 if uid is null then uid:=gen_random_uuid(); insert into auth.users(id,email,email_confirmed_at,role) values(uid,'christiancutter02@gmail.com',now(),'authenticated'); end if;
 insert into auth.users(id,email,email_confirmed_at,role) values(outsider,'data-filter-outsider@example.test',now(),'authenticated');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
 begin perform public.manage_result_records('{"action":"list","kind":"meet","filters":{"location":"Filterpool"}}'); exception when insufficient_privilege then rejected:=true; end;
 if not rejected then raise exception 'Non-owner filtered list allowed'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
 -- Place every matching record after many non-matching IDs. Filtering a page
 -- in memory would incorrectly produce no matches and no second page.
 for i in 1..60 loop
  perform private.put_record('meets/data-filter-a-'||lpad(i::text,3,'0'),jsonb_build_object('name','Filter fixture other '||i,'location','Other pool','dates',jsonb_build_object('startDate','2026-11-01','endDate','2026-11-03')));
  perform private.put_record('meets/data-filter-z-'||lpad(i::text,3,'0'),jsonb_build_object('name','Filter fixture matching '||i,'location','Filterpool','sanctionNumber','TEST','dates',jsonb_build_object('startDate','2026-11-01','endDate','2026-11-03')));
 end loop;
 r:=public.manage_result_records('{"action":"list","kind":"meet","search":"Filter fixture","filters":{"location":"filterpool","hasSanction":"true","startDate":"2026-11-02","endDate":"2026-11-02"}}');
 if jsonb_array_length(r->'rows')<>50 or r->>'hasMore'<>'true' or r#>>'{rows,0,id}'<>'data-filter-z-001' then raise exception 'First filtered page failed: %',r; end if;
 r:=public.manage_result_records('{"action":"list","kind":"meet","search":"Filter fixture","offset":50,"filters":{"location":"filterpool","hasSanction":"true","startDate":"2026-11-02","endDate":"2026-11-02"}}');
 if jsonb_array_length(r->'rows')<>10 or r->>'hasMore'<>'false' or r#>>'{rows,0,id}'<>'data-filter-z-051' then raise exception 'Second filtered page failed: %',r; end if;
 r:=public.manage_result_records('{"action":"list","kind":"meet","search":"Filter fixture","filters":{"startDate":"2026-11-04"}}');
 if jsonb_array_length(r->'rows')<>0 then raise exception 'Meet overlap includes ended meet'; end if;
 perform private.put_record('athletes/data-filter-athlete-a','{"id":"data-filter-athlete-a","name":{"first":"Filter","last":"Alpha"},"gender":"F","status":"active","dob":"2012-02-29"}');
 perform private.put_record('athletes/data-filter-athlete-b','{"id":"data-filter-athlete-b","name":{"first":"Filter","last":"Beta"},"gender":"M","status":"inactive"}');
 r:=public.manage_result_records('{"action":"list","kind":"athlete","search":"Filter","filters":{"gender":"F","status":"active","birthYear":"2012","hasBirthday":"true"}}');
 if jsonb_array_length(r->'rows')<>1 or r#>>'{rows,0,id}'<>'data-filter-athlete-a' then raise exception 'Swimmer filters failed: %',r; end if;
 r:=public.manage_result_records('{"action":"list","kind":"athlete","search":"Filter","filters":{"hasBirthday":"false"}}');
 if jsonb_array_length(r->'rows')<>1 or r#>>'{rows,0,id}'<>'data-filter-athlete-b' then raise exception 'Missing birthday filter failed: %',r; end if;
 race:='{"course":"LCM","gender":"F","distance":100,"stroke":"FR","round":"P","status":"DQ","isOfficial":true,"meet":{"date":"2026-11-02"}}';
 if not private.result_matches_filters('swim',race,'{"course":"LCM","gender":"F","distance":"100","stroke":"FR","round":"P","status":"DQ","official":"true","startDate":"2026-11-02","endDate":"2026-11-02"}') then raise exception 'Matching race excluded'; end if;
 if not private.result_matches_filters('swim',race-'isOfficial','{"official":"true"}') or private.result_matches_filters('swim',race-'isOfficial','{"official":"false"}') then raise exception 'Legacy official default changed'; end if;
 if not private.result_matches_filters('meet','{"startDate":"2026-11-01","endDate":"2026-11-03"}','{"startDate":"2026-11-02","endDate":"2026-11-02"}') then raise exception 'Legacy top-level meet dates excluded'; end if;
 if private.result_matches_filters('relay',race,'{"course":"SCY"}') or private.result_matches_filters('swim',race,'{"official":"false"}') or private.result_matches_filters('swim',race,'{"startDate":"2026-11-03"}') then raise exception 'Nonmatching race included'; end if;
 standard:='{"category":"motivational","governingBody":"USA Swimming","seasonYears":"2024–2028","effectiveDate":"2000-01-01","expirationDate":"2999-12-31","cuts":{"SCY":{"F":{}},"LCM":{"M":{}}}}';
 if not private.result_matches_filters('standard',standard,'{"category":"motivational","governingBody":"usa","seasonYears":"2028","course":"SCY","gender":"F","validity":"current"}') then raise exception 'Matching standard excluded'; end if;
 if not private.result_matches_filters('standard',jsonb_set(standard,'{cuts,SCY}','{"Mixed":{}}'),'{}'::jsonb||'{"course":"SCY","gender":"X"}') then raise exception 'Mixed standards gender alias failed'; end if;
 if private.result_matches_filters('standard',standard,'{"course":"LCM","gender":"F"}') then raise exception 'Standard gender incorrectly matched across courses'; end if;
 if not private.result_matches_filters('standard',standard||'{"expirationDate":"2000-01-01"}','{"validity":"expired"}') or not private.result_matches_filters('standard',standard||'{"effectiveDate":"2999-01-01"}','{"validity":"upcoming"}') then raise exception 'Standard validity filters failed'; end if;
 -- Effective and expiration dates include the entire team-local calendar day.
 -- These checks remain meaningful when UTC has already advanced to tomorrow.
 boundary:=standard||jsonb_build_object('effectiveDate',team_day::text,'expirationDate',team_day::text);
 if private.result_matches_filters('standard',boundary,'{"validity":"current"}') is distinct from true
   or private.result_matches_filters('standard',boundary,'{"validity":"upcoming"}') is distinct from false
   or private.result_matches_filters('standard',boundary,'{"validity":"expired"}') is distinct from false then
  raise exception 'A standard valid today must stay current through the Pacific day';
 end if;
 boundary:=standard||jsonb_build_object('effectiveDate',(team_day+1)::text);
 if private.result_matches_filters('standard',boundary,'{"validity":"upcoming"}') is distinct from true
   or private.result_matches_filters('standard',boundary,'{"validity":"current"}') is distinct from false then
  raise exception 'A standard effective tomorrow must remain upcoming through the Pacific day';
 end if;
 boundary:=standard||jsonb_build_object('expirationDate',(team_day-1)::text);
 if private.result_matches_filters('standard',boundary,'{"validity":"expired"}') is distinct from true
   or private.result_matches_filters('standard',boundary,'{"validity":"current"}') is distinct from false then
  raise exception 'A standard expired yesterday must be expired on the Pacific day';
 end if;
 if has_function_privilege('anon','public.manage_result_records(jsonb)','EXECUTE') or has_function_privilege('authenticated','private.result_matches_filters(text,jsonb,jsonb)','EXECUTE') then raise exception 'Unexpected filter access grant'; end if;
end;$test$;
rollback;
