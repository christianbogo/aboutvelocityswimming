begin;
do $test$
declare
  owner_id uuid; outsider_id uuid := gen_random_uuid(); row jsonb; receipt jsonb; board jsonb; rankings jsonb;
  rejected boolean; club_swims bigint; club_athletes bigint; relay jsonb; wenatchee jsonb;
begin
  select id into owner_id from auth.users where email='christiancutter02@gmail.com';
  if owner_id is null then
    owner_id := gen_random_uuid();
    insert into auth.users(id,email,email_confirmed_at,role) values(owner_id,'christiancutter02@gmail.com',now(),'authenticated');
  end if;
  insert into auth.users(id,email,email_confirmed_at,role) values(outsider_id,'masters-outsider@example.test',now(),'authenticated');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider_id,'role','authenticated')::text,true);
  rejected := false;
  begin perform public.import_masters_results('{"results":[]}'); exception when insufficient_privilege then rejected := true; end;
  if not rejected then raise exception 'Non-owner imported Masters data'; end if;
  rejected := false;
  begin perform public.preview_masters_results('{"results":[]}'); exception when insufficient_privilege then rejected := true; end;
  if not rejected then raise exception 'Non-owner previewed Masters data'; end if;
  if has_function_privilege('anon','public.import_masters_results(jsonb)','EXECUTE')
     or has_function_privilege('anon','public.preview_masters_results(jsonb)','EXECUTE')
     or has_table_privilege('authenticated','public.masters_results','INSERT')
     or has_table_privilege('anon','private.masters_result_sources','SELECT') then raise exception 'Masters privilege leak'; end if;
  if not exists(select 1 from pg_class where oid='public.masters_results'::regclass and relrowsecurity) then raise exception 'Missing Masters RLS'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  select count(*) into club_swims from public.swims;
  select count(*) into club_athletes from public.athletes;
  row := '{"id":"masters-test-1","kind":"swim","clubCode":"VS","meet":{"id":"masters-test-meet","name":"Synthetic Masters Test","startDate":"2026-01-10","endDate":"2026-01-11","course":"SCY","sourceUrl":"https://www.usms.org/results/meets/test"},"athlete":{"usmsId":"masters-test-athlete","name":"Same Swimmer"},"date":"2026-01-10","event":"50_FR","course":"SCY","gender":"F","age":25,"ageGroup":"25-29","status":"OK","timeMs":1000,"source":{"url":"https://www.usms.org/results/swim?s=test","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","capturedAt":"2026-12-08T00:00:00Z","payload":{"privateEvidence":"never public"}}}';
  receipt := public.preview_masters_results(jsonb_build_object('results',jsonb_build_array(row,row)));
  if receipt->>'preview'<>'true' or receipt->>'saved'<>'1' or receipt->>'duplicates'<>'1'
     or exists(select 1 from public.masters_results where id='usms-masters-test-1')
     or exists(select 1 from public.masters_athletes where id='usms-masters-test-athlete')
     or exists(select 1 from public.masters_meets where id='usms-masters-test-meet')
     or exists(select 1 from private.masters_result_sources where result_id='usms-masters-test-1') then raise exception 'Preview left persistent data: %',receipt; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(row,row)));
  if receipt->>'saved'<>'1' or receipt->>'duplicates'<>'1' then raise exception 'Initial import or retry failed: %',receipt; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(row||'{"timeMs":900}')));
  if receipt->>'errors'<>'1' or (select time_ms from public.masters_results where id='usms-masters-test-1')<>1000 then raise exception 'Conflict overwrote result: %',receipt; end if;
  -- Separate identities even when source names are identical; ties are retained.
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(row||'{"id":"masters-test-tie","athlete":{"usmsId":"masters-test-other","name":"Same Swimmer"}}')));
  if receipt->>'saved'<>'1' or (select count(*) from public.masters_athletes where id in ('usms-masters-test-athlete','usms-masters-test-other'))<>2 then raise exception 'Source identities merged'; end if;
  -- New prerequisites and a result commit together, including on validation failure.
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(row||'{"id":"masters-test-invalid","athlete":{"usmsId":"masters-test-rollback","name":"Rollback"},"members":[{"leg":1,"name":"Invalid individual member"}]}',row||'{"id":"masters-test-non-vs","clubCode":"UNAT"}',row||'{"id":"masters-test-no-id","athlete":{"name":"Same Swimmer"}}',row||'{"id":"masters-test-age","age":24}')));
  if receipt->>'errors'<>'4' or exists(select 1 from public.masters_athletes where id='usms-masters-test-rollback') then raise exception 'Invalid row left data or invalid source accepted: %',receipt; end if;
  -- Non-finishes survive but are excluded from records and rankings.
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array((row-'timeMs')||'{"id":"masters-test-dq","status":"DQ"}',(row-'timeMs')||'{"id":"masters-test-exh","status":"EXH"}')));
  if receipt->>'saved'<>'2' then raise exception 'Published outcomes lost: %',receipt; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(row||'{"id":"masters-test-repeat","date":"2026-01-11"}')));
  if receipt->>'saved'<>'1' then raise exception 'Repeated tied performance lost: %',receipt; end if;
  board := public.masters_records_board();
  if jsonb_array_length(board#>'{records,SCY:25-29:50_FR:F}')<>2
     or (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-repeat'
     or board::text like '%privateEvidence%' then raise exception 'Records ties or source privacy failed: %',board; end if;
  rankings := public.masters_rankings('{"course":"SCY","ageGroup":"25-29","event":"50_FR","gender":"F","relay":false}');
  if not exists(select 1 from jsonb_array_elements(rankings->'races') r where r->>'id'='usms-masters-test-repeat') then raise exception 'Record-holder dedup removed performance history'; end if;
  if exists(select 1 from jsonb_array_elements(rankings->'races') r where r->>'status'<>'OK') then raise exception 'Nonfinish ranked'; end if;
  if not (rankings#>'{races,0,id}' in ('"usms-masters-test-1"','"usms-masters-test-tie"')) then raise exception 'Rankings not ordered by time'; end if;
  relay := (row-'athlete'-'age')||'{"id":"masters-test-relay","kind":"relay","event":"200_FR-R","gender":"X","ageGroup":"25+","relayName":"","timeMs":4000,"members":[{"leg":1,"usmsId":"masters-test-athlete","name":"Same Swimmer","gender":"F"},{"leg":2,"name":"Other Swimmer","gender":"M"}]}';
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(relay)));
  if receipt->>'saved'<>'1' then raise exception 'SCY relay failed: %',receipt; end if;
  if (select race->>'relayName' from public.masters_results where id='usms-masters-test-relay') <> '' then raise exception 'Invented a relay team letter'; end if;
  relay := jsonb_set(relay,'{meet}','{"id":"masters-test-meters","name":"Meters Masters","startDate":"2026-01-10","endDate":"2026-01-11","course":"SCM","sourceUrl":"https://www.usms.org/results/meets/meters"}')||'{"id":"masters-test-relay-meters","course":"SCM","ageGroup":"100-119"}';
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(relay,relay||'{"id":"masters-test-relay-wrong-group","ageGroup":"25+"}')));
  if receipt->>'saved'<>'1' or receipt->>'errors'<>'1' then raise exception 'Meters relay age rules failed: %',receipt; end if;
  if (select count(*) from public.swims)<>club_swims or (select count(*) from public.athletes)<>club_athletes then raise exception 'Masters import modified club career tables'; end if;
  if exists(select 1 from public.masters_results where race::text like '%privateEvidence%') then raise exception 'Raw evidence exposed'; end if;
  if not exists(select 1 from private.masters_result_sources where result_id='usms-masters-test-1' and actor_id=owner_id and source#>>'{payload,privateEvidence}'='never public') then raise exception 'Provenance lost'; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(row||'{"id":"masters-test-meet-date","datePrecision":"meet"}',row||'{"id":"masters-test-meet-date-invalid","datePrecision":"meet","date":"2026-01-11"}')));
  if receipt->>'saved'<>'1' or receipt->>'errors'<>'1'
     or (select race->>'datePrecision' from public.masters_results where id='usms-masters-test-meet-date')<>'meet'
     or (select race->>'meetEndDate' from public.masters_results where id='usms-masters-test-meet-date')<>'2026-01-11' then raise exception 'Meet date uncertainty lost: %',receipt; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(
    row||'{"id":"masters-test-valid-splits","splits":[{"distance":25,"cumulativeMs":500},{"distance":50,"cumulativeMs":1000,"lapMs":500}]}',
    row||'{"id":"masters-test-duplicate-split","splits":[{"distance":25,"cumulativeMs":500},{"distance":25,"cumulativeMs":800}]}',
    row||'{"id":"masters-test-decreasing-split","splits":[{"distance":25,"cumulativeMs":500},{"distance":50,"cumulativeMs":400}]}',
    row||'{"id":"masters-test-long-split","splits":[{"distance":100,"cumulativeMs":800}]}',
    row||'{"id":"masters-test-slow-split","splits":[{"distance":50,"cumulativeMs":1001}]}')));
  if receipt->>'saved'<>'1' or receipt->>'errors'<>'4' then raise exception 'Split validation failed: %',receipt; end if;
  -- The same swimmer can represent either group; eligibility follows this swim.
  wenatchee := jsonb_set(row,'{source,payload,clubHeader}',
    '{"name":"Wenatchee Valley Masters","code":"WVM","url":"/results/meets/masters-test-meet/club/WVM"}')
    || '{"id":"masters-test-wvm","clubCode":"WVM","timeMs":900}';
  receipt := public.preview_masters_results(jsonb_build_object('results',jsonb_build_array(wenatchee)));
  if receipt->>'saved'<>'1' or exists(select 1 from public.masters_results where id='usms-masters-test-wvm') then raise exception 'WVM preview failed: %',receipt; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(wenatchee,wenatchee)));
  if receipt->>'saved'<>'1' or receipt->>'duplicates'<>'1' then raise exception 'WVM import/retry failed: %',receipt; end if;
  if (select club_code from public.masters_results where id='usms-masters-test-wvm')<>'WVM'
     or (select race->>'team' from public.masters_results where id='usms-masters-test-wvm')<>'wenatchee-valley-masters'
     or (select race->>'teamName' from public.masters_results where id='usms-masters-test-wvm')<>'Wenatchee Valley Masters' then raise exception 'WVM representation was lost'; end if;
  wenatchee := jsonb_set(wenatchee,'{source,payload,clubHeader}',
    '{"name":"Wenatchee Valley Masters","code":"WENM","url":"/results/meets/masters-test-meet/club/WENM"}')
    || '{"id":"masters-test-wenm","clubCode":"WENM","timeMs":900,"athlete":{"usmsId":"masters-test-other","name":"Same Swimmer"}}';
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(wenatchee)));
  if receipt->>'saved'<>'1' then raise exception 'WENM import failed: %',receipt; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(
    row||'{"id":"masters-test-no-club-evidence","clubCode":"WVM"}',
    wenatchee||'{"id":"masters-test-wrong-alias","clubCode":"WVM"}',
    wenatchee||'{"id":"masters-test-unknown-club","clubCode":"WEN"}')));
  if receipt->>'errors'<>'3' then raise exception 'Unverified representation accepted: %',receipt; end if;
  board := public.masters_records_board();
  if jsonb_array_length(board#>'{records,SCY:25-29:50_FR:F}')<>2
     or not (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-1'
     or exists(select 1 from jsonb_array_elements(board->'races') r where r->>'team'<>'velocity-masters') then raise exception 'Default VS board mixed groups: %',board; end if;
  board := public.masters_records_board('{"team":"wenatchee-valley-masters"}');
  if jsonb_array_length(board#>'{records,SCY:25-29:50_FR:F}')<>2
     or not (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-wvm'
     or not (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-wenm'
     or exists(select 1 from jsonb_array_elements(board->'races') r where r->>'team'<>'wenatchee-valley-masters') then raise exception 'Wenatchee aliases or ties lost: %',board; end if;
  board := public.masters_records_board('{"team":"all-wenatchee-masters"}');
  if jsonb_array_length(board#>'{records,SCY:25-29:50_FR:F}')<>2
     or (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-1' then raise exception 'Combined board did not recompute winners: %',board; end if;
  rankings := public.masters_rankings('{"team":"wenatchee-valley-masters","course":"SCY","ageGroup":"25-29","event":"50_FR","gender":"F"}');
  if jsonb_array_length(rankings->'races')<>2
     or exists(select 1 from jsonb_array_elements(rankings->'races') r where r->>'team'<>'wenatchee-valley-masters') then raise exception 'Rankings group filter failed: %',rankings; end if;
  rankings := public.masters_rankings('{"course":"SCY","ageGroup":"25-29","event":"50_FR","gender":"F"}');
  if exists(select 1 from jsonb_array_elements(rankings->'races') r where r->>'team'<>'velocity-masters') then raise exception 'Default rankings mixed groups'; end if;
  relay := (wenatchee-'athlete'-'age')||'{"id":"masters-test-wenm-relay","kind":"relay","event":"200_FR-R","gender":"X","ageGroup":"25+","relayName":"C","timeMs":3500,"members":[{"leg":1,"usmsId":"masters-test-athlete","name":"Same Swimmer","gender":"F"},{"leg":2,"name":"Other Swimmer","gender":"M"}]}';
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(relay)));
  if receipt->>'saved'<>'1'
     or (select race->>'athleteName' from public.masters_results where id='usms-masters-test-wenm-relay')<>'Wenatchee Valley Masters'
     or (select race->>'relayName' from public.masters_results where id='usms-masters-test-wenm-relay')<>'C' then raise exception 'Wenatchee relay attribution failed: %',receipt; end if;
  relay := jsonb_set(relay,'{source,payload,clubHeader}',
    '{"name":"Wenatchee Valley Masters","code":"WVM","url":"/results/meets/masters-test-meet/club/WVM"}')
    || '{"id":"masters-test-wvm-relay","clubCode":"WVM"}';
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(relay)));
  board := public.masters_records_board('{"team":"all-wenatchee-masters"}');
  if receipt->>'saved'<>'1' or jsonb_array_length(board#>'{records,SCY:25+:200_FR-R:X}')<>2
     or (board#>'{records,SCY:25+:200_FR-R:X}') ? 'usms-masters-test-relay' then raise exception 'Combined relay winners or ties failed: %',board; end if;
  if public.masters_records_board('{"team":"unknown"}')->'races'<>'[]'::jsonb
     or public.masters_rankings('{"team":"unknown"}')->'races'<>'[]'::jsonb then raise exception 'Unknown scope exposed other groups'; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(
    row||'{"id":"masters-test-cross-group-tie","timeMs":900}')));
  board := public.masters_records_board('{"team":"all-wenatchee-masters"}');
  if receipt->>'saved'<>'1' or jsonb_array_length(board#>'{records,SCY:25-29:50_FR:F}')<>2
     or not (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-cross-group-tie'
     or (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-wvm' then raise exception 'Combined board double-counted the same swimmer across clubs: %',board; end if;
  update public.masters_results set created_at='2099-01-01T00:00:00Z' where id='usms-masters-test-wvm';
  if (public.masters_records_board()->>'recordsUpdatedAt')::timestamptz >= '2099-01-01T00:00:00Z'
     or (public.masters_records_board('{"team":"wenatchee-valley-masters"}')->>'recordsUpdatedAt')::timestamptz<>'2099-01-01T00:00:00Z' then raise exception 'Scope timestamps mixed groups'; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(
    wenatchee||'{"id":"masters-test-published-split","timeMs":1,"split":true}',
    wenatchee||'{"id":"masters-test-invalid-split","split":"true"}',
    relay||'{"id":"masters-test-invalid-relay-split","split":true}')));
  if receipt->>'saved'<>'1' or receipt->>'errors'<>'2'
     or (select race->>'split' from public.masters_results where id='usms-masters-test-published-split')<>'true'
     or (select race->>'calculationEligible' from public.masters_results where id='usms-masters-test-published-split')<>'false'
     or not exists(select 1 from private.masters_result_sources where result_id='usms-masters-test-published-split' and canonical->>'split'='true') then raise exception 'Published split classification lost: %',receipt; end if;
  board := public.masters_records_board('{"team":"wenatchee-valley-masters"}');
  rankings := public.masters_rankings('{"team":"wenatchee-valley-masters","event":"50_FR"}');
  if jsonb_array_length(board#>'{records,SCY:25-29:50_FR:F}')<>2
     or (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-published-split'
     or exists(select 1 from jsonb_array_elements(rankings->'races') r where r->>'id'='usms-masters-test-published-split') then raise exception 'Split suppressed eligible full-race winners or entered rankings'; end if;
end
$test$;
set local role anon;
select jsonb_typeof(public.masters_records_board('{}'));
select jsonb_typeof(public.masters_rankings('{"course":"SCY"}'));
reset role;
rollback;
