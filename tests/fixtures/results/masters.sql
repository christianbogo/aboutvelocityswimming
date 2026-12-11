begin;
do $test$
declare
  owner_id uuid; outsider_id uuid := gen_random_uuid(); row jsonb; receipt jsonb; board jsonb; rankings jsonb;
  rejected boolean; club_swims bigint; club_athletes bigint; relay jsonb; wenatchee jsonb; reviewed jsonb; proof jsonb;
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
  -- Reviewed local WVM rows retain their national umbrella code and private proof.
  reviewed := row || '{"id":"masters-test-reviewed-subgroup","clubCode":"HMS","timeMs":800}';
  proof := jsonb_build_object('schemaVersion',1,'reviewStatus','visually-reviewed-exact-match','reviewedAt','2026-12-11T00:00:00Z',
    'sourceSnapshotSha256',repeat('b',64),'usmsMatchCount',1,'localMatchCount',1,'localInventoryCount',1,'matchedResult',reviewed-'source',
    'localMeet','{"startDate":"2026-01-10","endDate":"2026-01-11","course":"SCY"}'::jsonb,
    'localResult','{"kind":"swim","event":"50 Free","course":"SCY","gender":"F","ageGroup":"25-29","age":25,"name":"Swimmer, Same","timeText":"0.80","localClubCode":"WVM","sourceClubToken":"WVM-12"}'::jsonb,
    'localCanonical','{"kind":"swim","event":"50_FR","course":"SCY","gender":"F","ageGroup":"25-29","status":"OK","timeMs":800,"age":25,"name":"same swimmer"}'::jsonb,
    'regionalEvidence',jsonb_build_object('sourceUrl','https://inlandnwmastersnew.org/results/test.pdf','sourceSha256',repeat('c',64),'page',1,'line',10,
      'sourceLine','WVM-12','eventHeading','Women 25-29 50 Yard Free','contextBefore','["Women 25-29 50 Yard Free"]'::jsonb,'contextAfter','["25","Swimmer, Same","1","0.80"]'::jsonb));
  reviewed := jsonb_set(reviewed,'{source,payload}',jsonb_build_object('rowHtml','<tr><td>50 Free</td><td>0.80</td></tr>',
    'clubHeader','{"code":"HMS","name":"Hydropower Masters Swim Club","url":"/results/meets/masters-test-meet/club/HMS"}'::jsonb,
    'swimmerHeader','{"heading":"Same Swimmer","category":"Women 25","link":{"url":"/results/individual-results?SwimmerID=masters-test-athlete"}}'::jsonb,
    'subgroupReview',proof)) || '{"subgroupCode":"WVM-12"}';
  receipt := public.preview_masters_results(jsonb_build_object('results',jsonb_build_array(reviewed)));
  if receipt->>'saved'<>'1' or exists(select 1 from public.masters_results where id='usms-masters-test-reviewed-subgroup') then raise exception 'Reviewed subgroup preview failed: %',receipt; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(reviewed,reviewed)));
  if receipt->>'saved'<>'1' or receipt->>'duplicates'<>'1'
     or (select club_code from public.masters_results where id='usms-masters-test-reviewed-subgroup')<>'HMS'
     or (select subgroup_code from public.masters_results where id='usms-masters-test-reviewed-subgroup')<>'WVM-12'
     or (select race->>'team' from public.masters_results where id='usms-masters-test-reviewed-subgroup')<>'wenatchee-valley-masters'
     or not exists(select 1 from private.masters_result_sources where result_id='usms-masters-test-reviewed-subgroup' and source#>>'{payload,subgroupReview,regionalEvidence,sourceLine}'='WVM-12') then raise exception 'Reviewed subgroup attribution lost: %',receipt; end if;
  board := public.masters_records_board('{"team":"all-wenatchee-masters"}');
  if board#>'{records,SCY:25-29:50_FR:F}' <> '["usms-masters-test-reviewed-subgroup"]'::jsonb
     or board::text like '%subgroupReview%' then raise exception 'Reviewed subgroup winner or public privacy failed: %',board; end if;
  board := public.masters_records_board();
  if (board#>'{records,SCY:25-29:50_FR:F}') ? 'usms-masters-test-reviewed-subgroup' then raise exception 'Reviewed subgroup entered VS scope'; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(
    row||'{"id":"masters-test-ordinary-hms","clubCode":"HMS"}',
    reviewed||'{"id":"masters-test-changed-review","timeMs":700}',
    reviewed||'{"id":"masters-test-unverified-subgroup","subgroupCode":"OTHER"}',
    jsonb_set(reviewed,'{source,payload,subgroupReview,localResult,name}','"Invented Name"'),
    row||'{"id":"masters-test-direct-subgroup","subgroupCode":"WVM-12"}')));
  if receipt->>'errors'<>'5' then raise exception 'Unreviewed or conflicting subgroup evidence accepted: %',receipt; end if;
  rejected := false;
  begin update public.masters_results set subgroup_code=null where id='usms-masters-test-reviewed-subgroup'; exception when check_violation then rejected:=true; end;
  if not rejected then raise exception 'HMS without subgroup bypassed CHECK through NULL'; end if;
  update public.masters_results set created_at='2099-02-01T00:00:00Z' where id='usms-masters-test-reviewed-subgroup';
  if (public.masters_records_board('{"team":"wenatchee-valley-masters"}')->>'recordsUpdatedAt')::timestamptz<>'2099-02-01T00:00:00Z'
     or (public.masters_records_board()->>'recordsUpdatedAt')::timestamptz >= '2099-01-01T00:00:00Z' then raise exception 'Reviewed subgroup scope timestamp failed'; end if;
  -- Historical layout normalization retains exact source text and never relaxes identity.
  reviewed := reviewed || '{"id":"masters-test-historical-layout","subgroupCode":"Wenatchee Valley-35"}';
  reviewed := jsonb_set(reviewed,'{source,payload,clubHeader,name}','"Hydropower"');
  reviewed := jsonb_set(reviewed,'{source,payload,subgroupReview,matchedResult}',reviewed-'source'-'subgroupCode');
  reviewed := jsonb_set(reviewed,'{source,payload,subgroupReview,localResult,sourceName}','"Same Swimmer"');
  reviewed := jsonb_set(reviewed,'{source,payload,subgroupReview,localResult,sourceClubToken}','"Wenatchee Valley-35"');
  reviewed := jsonb_set(reviewed,'{source,payload,subgroupReview,regionalEvidence,sourceLine}','"25 Wenatchee Valley-35"');
  reviewed := jsonb_set(reviewed,'{source,payload,subgroupReview,regionalEvidence,contextAfter}','["1 Same Swimmer","0.80"]');
  reviewed := jsonb_set(reviewed,'{source,payload,subgroupReview,regionalEvidence,eventHeading}','"#5A Women 25-29 50 Yard Freestyle Mixed"');
  receipt := public.preview_masters_results(jsonb_build_object('results',jsonb_build_array(reviewed)));
  if receipt->>'saved'<>'1' or receipt->>'errors'<>'0' then raise exception 'Exact historical layout rejected: %',receipt; end if;
  reviewed := jsonb_set(reviewed,'{source,payload,subgroupReview,regionalEvidence,sourceLine}','"Wenatchee Valley-35"');
  reviewed := jsonb_set(reviewed,'{source,payload,subgroupReview,regionalEvidence,contextAfter}','["1 Same Swimmer 25","0.80"]');
  receipt := public.preview_masters_results(jsonb_build_object('results',jsonb_build_array(reviewed)));
  if receipt->>'saved'<>'1' or receipt->>'errors'<>'0' then raise exception 'Exact combined name/age layout rejected: %',receipt; end if;
  receipt := public.preview_masters_results(jsonb_build_object('results',jsonb_build_array(
    jsonb_set(reviewed,'{source,payload,subgroupReview,localResult,sourceName}','"Same A Swimmer"'),
    jsonb_set(reviewed,'{source,payload,subgroupReview,regionalEvidence,contextAfter}','["1 Same Swimmer 26","0.80"]'),
    jsonb_set(reviewed,'{source,payload,subgroupReview,regionalEvidence,eventHeading}','"#5A Mixed 25-29 50 Yard Freestyle"'),
    jsonb_set(reviewed,'{source,payload,clubHeader,name}','"Unknown umbrella name"'))));
  if receipt->>'errors'<>'4' then raise exception 'Historical normalization accepted changed identity or source scope: %',receipt; end if;
  -- The public relay label may use the reviewed local letter while canonical USMS evidence stays blank.
  reviewed := (row-'athlete'-'age') || '{"id":"masters-test-reviewed-relay","clubCode":"HMS","subgroupCode":"WVM","kind":"relay","event":"200_FR-R","gender":"X","ageGroup":"25+","relayName":"","timeMs":4000,"members":[{"leg":1,"usmsId":"masters-test-athlete","name":"Same Swimmer","gender":"F","age":25},{"leg":2,"usmsId":"masters-test-relay-two","name":"Other Swimmer","gender":"M","age":25},{"leg":3,"usmsId":"masters-test-relay-three","name":"Third Swimmer","gender":"F","age":25},{"leg":4,"usmsId":"masters-test-relay-four","name":"Fourth Swimmer","gender":"M","age":25}]}';
  proof := jsonb_build_object('schemaVersion',1,'reviewStatus','visually-reviewed-exact-match','reviewedAt','2026-12-11T00:00:00Z',
    'sourceSnapshotSha256',repeat('b',64),'usmsMatchCount',1,'localMatchCount',1,'localInventoryCount',1,'matchedResult',reviewed-'source'-'subgroupCode',
    'localMeet','{"startDate":"2026-01-10","endDate":"2026-01-11","course":"SCY"}'::jsonb,
    'localResult','{"kind":"relay","event":"200 Free Relay","course":"SCY","gender":"X","ageGroup":"25+","timeText":"4.00","localClubCode":"WVM","sourceClubToken":"WVM","relayName":"A","members":["Swimmer, Same W25","Swimmer, Other M25","Swimmer, Third W25","Swimmer, Fourth M25"]}'::jsonb,
    'localCanonical','{"kind":"relay","event":"200_FR-R","course":"SCY","gender":"X","ageGroup":"25+","status":"OK","timeMs":4000,"members":[{"leg":1,"name":"same swimmer","gender":"F","age":25},{"leg":2,"name":"other swimmer","gender":"M","age":25},{"leg":3,"name":"third swimmer","gender":"F","age":25},{"leg":4,"name":"fourth swimmer","gender":"M","age":25}]}'::jsonb,
    'relayLetterComparison','{"local":"A","usms":"","status":"usms-not-published"}'::jsonb,
    'regionalEvidence',jsonb_build_object('sourceUrl','https://inlandnwmastersnew.org/results/test.pdf','sourceSha256',repeat('c',64),'page',1,'line',20,
      'sourceLine','WVM','eventHeading','Mixed 25+ 200 Yard Free Relay','contextBefore','["A","1","4.00"]'::jsonb,
      'contextAfter','["1) Swimmer, Same W25","2) Swimmer, Other M25","3) Swimmer, Third W25","4) Swimmer, Fourth M25"]'::jsonb));
  reviewed := jsonb_set(reviewed,'{source,payload}',jsonb_build_object('rowHtml','<tr><td>Mixed 200 Free Relay 25+</td><td>4.00</td></tr>',
    'clubHeader','{"code":"HMS","name":"Hydropower","url":"/results/meets/masters-test-meet/club/HMS"}'::jsonb,'subgroupReview',proof));
  -- Rebuild matchedResult too, so rejection proves the SQL identity guard, not an unrelated canonical mismatch.
  proof := (reviewed #- '{members,0,usmsId}') || '{"id":"masters-test-reviewed-relay-missing-id"}';
  proof := jsonb_set(proof,'{source,payload,subgroupReview,matchedResult}',proof-'source'-'subgroupCode');
  receipt := public.preview_masters_results(jsonb_build_object('results',jsonb_build_array(proof)));
  if receipt->>'errors'<>'1' or receipt#>>'{outcomes,0,message}' not like '%global USMS IDs%' then raise exception 'Reviewed relay accepted missing global ID: %',receipt; end if;
  proof := jsonb_set(reviewed,'{members,1,usmsId}','""') || '{"id":"masters-test-reviewed-relay-empty-id"}';
  proof := jsonb_set(proof,'{source,payload,subgroupReview,matchedResult}',proof-'source'-'subgroupCode');
  receipt := public.preview_masters_results(jsonb_build_object('results',jsonb_build_array(proof)));
  if receipt->>'errors'<>'1' or receipt#>>'{outcomes,0,message}' not like '%global USMS IDs%' then raise exception 'Reviewed relay accepted empty global ID: %',receipt; end if;
  receipt := public.import_masters_results(jsonb_build_object('results',jsonb_build_array(reviewed,reviewed)));
  if receipt->>'saved'<>'1' or receipt->>'duplicates'<>'1' or receipt->>'errors'<>'0'
     or (select race->>'relayName' from public.masters_results where id='usms-masters-test-reviewed-relay') is distinct from 'A'
     or (select canonical->>'relayName' from private.masters_result_sources where result_id='usms-masters-test-reviewed-relay') is distinct from ''
     or (select source#>>'{payload,subgroupReview,relayLetterComparison,usms}' from private.masters_result_sources where result_id='usms-masters-test-reviewed-relay') is distinct from ''
  then raise exception 'Reviewed relay letter projection changed canonical source or retry: %',receipt; end if;
end
$test$;
set local role anon;
select jsonb_typeof(public.masters_records_board('{}'));
select jsonb_typeof(public.masters_rankings('{"course":"SCY"}'));
reset role;
rollback;
