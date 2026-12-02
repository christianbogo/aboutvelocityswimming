import test from "node:test";
import { execFileSync } from "node:child_process";

// Synthetic, rollback-only checks. A separate local database can be selected.
function check(sql) {
  try {
    return execFileSync("docker", ["exec", "-i", process.env.VELOCITY_SUPABASE_DB_CONTAINER ?? "supabase_db_aboutvelocityswimming", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qAt"], {
      input: `BEGIN;\n${fixture}\n${sql}\nROLLBACK;`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    throw new Error(error.stderr?.toString() || error.message);
  }
}
const fixture = `
SELECT set_config('velocity.defer_bests','true',true);
DELETE FROM public.public_swims;
DELETE FROM public.public_relay_results;
DELETE FROM private.athlete_comparison_bests;
DELETE FROM private.athlete_comparison_profiles;
DELETE FROM public.standards;
DELETE FROM private.athlete_comparison_dirty;
DELETE FROM private.athlete_comparison_jobs;
DELETE FROM private.athlete_comparison_changes;
DELETE FROM public.athlete_comparison_snapshots;

CREATE FUNCTION pg_temp.check_ok(ok boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%',message; END IF; END; $$;
SELECT private.put_record('teams/velocity-swimming','{"name":"Comparison fixture","lscCode":"IE"}');
SELECT private.put_record('meets/comparison-one','{"name":"First comparison fixture"}');
SELECT private.put_record('meets/comparison-two','{"name":"Second comparison fixture"}');
SELECT private.put_record('athletes/comparison-a','{"id":"comparison-a","name":{"first":"Alice","last":"Fixture"},"status":"active","teamId":"velocity-swimming"}');
SELECT private.put_record('athletes/comparison-b','{"id":"comparison-b","name":{"first":"Bailey","last":"Fixture"},"status":"active","teamId":"velocity-swimming"}');
SELECT private.put_record('athletes/comparison-empty','{"id":"comparison-empty","name":{"first":"Empty","last":"Fixture"},"status":"active","teamId":"velocity-swimming"}');
CREATE FUNCTION pg_temp.swim(rid text, athlete text, event text, ms integer, meet text default 'comparison-one', extra jsonb default '{}') RETURNS void LANGUAGE sql AS $$
  SELECT private.put_record('swims/'||rid,jsonb_build_object('id',rid,'athleteId',athlete,'teamId','velocity-swimming',
    'eventCode',event||'_SCY','course','SCY','timeMs',ms,'status','OK','round','F','isRelay',false,'isOfficial',true,'gender','F','ageAtSwim',13,
    'raceIdentity',jsonb_build_object('occurrence',rid,'reviewed',true,'basis','Independent synthetic starts','sourceUrl','https://example.test/comparisons'),
    'meet',jsonb_build_object('id',meet,'name',meet,'date',((current_timestamp at time zone 'America/Los_Angeles')::date-case when meet='comparison-one' then 10 else 3 end)::text),
    'sourceObservation',jsonb_build_object('private','never-public'))||extra);
$$;
CREATE FUNCTION pg_temp.refresh_all() RETURNS void LANGUAGE plpgsql AS $$
DECLARE i integer; BEGIN
  FOR i IN 1..25 LOOP
    PERFORM private.refresh_athlete_comparisons(100);
    EXIT WHEN NOT EXISTS(SELECT 1 FROM private.athlete_comparison_dirty) AND NOT EXISTS(SELECT 1 FROM private.athlete_comparison_jobs) AND NOT EXISTS(SELECT 1 FROM private.athlete_comparison_changes);
  END LOOP;
END; $$;
CREATE FUNCTION pg_temp.athlete(aid text) RETURNS void LANGUAGE sql AS $$
  SELECT private.put_record('athletes/'||aid,jsonb_build_object('id',aid,'name',jsonb_build_object('first',aid,'last','Fixture'),'status','active','teamId','velocity-swimming'));
$$;
SELECT pg_temp.swim('comparison-a-100-1','comparison-a','100_FR',60000);
SELECT pg_temp.swim('comparison-a-50-1','comparison-a','50_FR',30000);
SELECT pg_temp.swim('comparison-b-100-1','comparison-b','100_FR',61000);
SELECT pg_temp.swim('comparison-b-50-1','comparison-b','50_FR',29000);
SELECT pg_temp.swim('comparison-a-100-2','comparison-a','100_FR',59000,'comparison-two');
SELECT pg_temp.swim('comparison-a-50-2','comparison-a','50_FR',29500,'comparison-two');
SELECT pg_temp.swim('comparison-b-100-2','comparison-b','100_FR',60000,'comparison-two');
SELECT pg_temp.swim('comparison-b-50-2','comparison-b','50_FR',29000,'comparison-two');
`;

test("cold reads only inspect saved results; bounded background work populates all courses", () => check(`
  CREATE TEMP TABLE pending_before AS SELECT * FROM private.athlete_comparison_dirty;
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')->>'status'='pending','cold request is pending');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-empty','SCY')->>'status'='ready','no-history request is empty, not pending forever');
  RESET ROLE;
  SELECT pg_temp.check_ok((SELECT count(*) FROM private.athlete_comparison_dirty)=(SELECT count(*) FROM pending_before),'read did not enqueue');
  SELECT pg_temp.check_ok((private.refresh_athlete_comparisons(1)->>'features')::integer=1,'worker respects batch size');
  SELECT pg_temp.check_ok((SELECT count(*)=0 FROM public.athlete_comparison_snapshots),'does not publish mixed feature generations');
  SELECT pg_temp.refresh_all();
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')->>'status'='ready','background published snapshot');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')#>>'{nemeses,0,athleteId}'='comparison-b','close peer found');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')#>>'{nemeses,0,name}'='Bailey Fixture','name hydrated from public athlete');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')#>>'{nemeses,0,sharedEvents}'='2','two comparable events');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','LCM')->'nemeses'='[]','courses never converted');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','ALL')->'nemeses'=public.athlete_comparisons('comparison-a','SCY')->'nemeses','all-course lookup uses stored aggregate');
  SELECT pg_temp.check_ok(not(public.athlete_comparisons('comparison-a') ? 'similar'),'the retired list is absent from the response');
  SELECT pg_temp.check_ok(NOT(public.athlete_comparisons('comparison-a')::text LIKE '%never-public%'),'source provenance stays private');
  RESET ROLE;
`));

test("new swims preserve cached results, corrections and flags suppress them immediately", () => check(`
  SELECT pg_temp.refresh_all();
  CREATE TEMP TABLE before_snapshot AS SELECT public.athlete_comparisons('comparison-a') payload;
  GRANT SELECT ON before_snapshot TO anon;
  SELECT pg_temp.swim('comparison-b-faster','comparison-b','100_FR',58500,'comparison-two');
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')=(SELECT payload FROM before_snapshot),'ordinary inserts retain previous cached match');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'updatedAt'<>(SELECT payload->'updatedAt' FROM before_snapshot),'queued refresh replaces snapshot');
  INSERT INTO public.result_moderation VALUES('swim','comparison-b-faster',true,1);
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->>'status'='pending','flag invalidates before worker');
  SELECT pg_temp.check_ok((SELECT count(*)=0 FROM public.athlete_comparison_snapshots),'raw snapshot table also hides obsolete data');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok((SELECT time_ms=60000 FROM private.athlete_comparison_bests WHERE athlete_id='comparison-b' AND course='SCY' AND event='100_FR'),'flagged result excluded from new features');
  UPDATE public.public_swims SET data=jsonb_set(data,'{timeMs}','99000') WHERE id='comparison-b-100-2';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'nemeses'='[]','corrected supporting result cannot survive stale cache');
  RESET ROLE;
`));

test("unrelated edits retain valid cached peers; changed feature generations stay hidden", () => check(`
  SELECT pg_temp.refresh_all();
  CREATE TEMP TABLE saved_before AS SELECT public.athlete_comparisons('comparison-a') payload;
  GRANT SELECT ON saved_before TO anon;
  SELECT pg_temp.swim('comparison-unrelated','comparison-empty','100_BR',120000,'comparison-one','{"gender":"M"}');
  UPDATE public.public_swims SET data=jsonb_set(data,'{timeMs}','119000') WHERE id='comparison-unrelated';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')=(SELECT payload FROM saved_before),'unrelated correction retains the valid snapshot');
  RESET ROLE;
  UPDATE public.public_swims SET data=jsonb_set(data,'{timeMs}','62000') WHERE id='comparison-b-100-1';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->>'status'='pending','matched athlete revision invalidates its dependents');
  RESET ROLE;
  -- Simulate a publication concurrent with a worker that already captured old features.
  UPDATE public.athlete_comparison_snapshots SET athlete_revisions=jsonb_set(athlete_revisions,'{comparison-b}',
    to_jsonb((SELECT revision FROM private.athlete_comparison_versions WHERE athlete_id='comparison-b')))
    WHERE athlete_id='comparison-a';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'nemeses'='[]','stale feature revision cannot be published as fresh');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->>'status'='ready','rebuilt features restore comparison');
`));

test("flagged parent relays and hidden teams invalidate cached comparisons before refresh", () => check(`
  SELECT private.put_record('relay_results/comparison-parent',jsonb_build_object(
    'id','comparison-parent','relayName','Comparison fixture relay','teamId','velocity-swimming',
    'eventCode','200_FR-R_SCY','course','SCY','distance',200,'stroke','FR','timeMs',125000,
    'status','OK','round','F','isRelay',true,'isOfficial',true,'gender','F','ageGroup','13-14',
    'splitCoverage','partial','meet',jsonb_build_object('id','comparison-two','name','comparison-two',
      'date',((current_timestamp at time zone 'America/Los_Angeles')::date-3)::text),
    'members','[{"leg":1,"athleteId":"comparison-b","name":"Bailey Fixture","stroke":"FR","timeMs":28500}]'::jsonb,
    'splits','[{"distance":50,"cumulativeMs":28500}]'::jsonb));
  SELECT pg_temp.swim('comparison-leadoff','comparison-b','50_FR',28500,'comparison-two','{
    "distance":50,"stroke":"FR","resultOrigin":"relay_leadoff","parentRelayResultId":"comparison-parent",
    "leadOffVerification":{"verified":true,"flatStart":true,"timingVerified":true,"leadOffStatus":"OK","sourceUrl":"https://example.test/comparisons"}
  }');
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok((SELECT time_ms=28500 FROM private.athlete_comparison_bests WHERE athlete_id='comparison-b' AND course='SCY' AND event='50_FR'),'eligible leadoff may contribute to bests');
  INSERT INTO public.result_moderation VALUES('relay','comparison-parent',true,1);
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->>'status'='pending','parent flag suppresses saved comparisons immediately');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'nemeses'='[]','parent flag cannot leak old inherited swim data');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok((SELECT time_ms=29000 FROM private.athlete_comparison_bests WHERE athlete_id='comparison-b' AND course='SCY' AND event='50_FR'),'flagged parent removes inherited leadoff from features');
  DELETE FROM public.public_times_teams WHERE id='velocity-swimming';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'nemeses'='[]','hidden team suppresses Nemeses immediately');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(NOT EXISTS(SELECT 1 FROM private.athlete_comparison_bests),'hidden team cannot reenter background features');
`));

test("swimmers from different eras score on shared best times, including partial coverage", () => check(`
  DELETE FROM public.public_swims;
  SELECT pg_temp.athlete('comparison-partial');
  SELECT pg_temp.swim('a-free','comparison-a','100_FR',60000);
  SELECT pg_temp.swim('a-back','comparison-a','100_BK',70000);
  SELECT pg_temp.swim('a-breast','comparison-a','100_BR',80000);
  SELECT pg_temp.swim('b-free','comparison-b','100_FR',63000,'comparison-two');
  SELECT pg_temp.swim('b-back','comparison-b','100_BK',70000,'comparison-two');
  SELECT pg_temp.swim('b-breast','comparison-b','100_BR',80000,'comparison-two');
  SELECT pg_temp.swim('partial-free','comparison-partial','100_FR',60000,'comparison-two');
  UPDATE public.public_swims SET swim_date='2001-06-01',
    data=jsonb_set(data,'{meet,date}','"2001-06-01"') WHERE athlete_id<>'comparison-a';
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-b')->>'status'='pending','historical-only athlete can have a cold snapshot');
  SELECT pg_temp.refresh_all();
  CREATE TEMP TABLE scored AS SELECT public.athlete_comparisons('comparison-a','SCY') payload;
  SELECT pg_temp.check_ok((SELECT payload#>>'{nemeses,0,athleteId}'='comparison-b' FROM scored),'older athlete from another meet leads');
  SELECT pg_temp.check_ok((SELECT (payload#>>'{nemeses,0,qualityScore}')::numeric=83.3 FROM scored),'0%, 0%, 5% gaps score 83.3');
  SELECT pg_temp.check_ok((SELECT (payload#>>'{nemeses,1,qualityScore}')::numeric=33.3 FROM scored),'one exact match earns a third of the full score');
  SELECT pg_temp.check_ok((SELECT payload#>>'{nemeses,1,sharedEvents}'='1' FROM scored),'partial coverage is reported');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-b','SCY')#>>'{nemeses,0,athleteId}'='comparison-a','historical athlete can also be selected');
`));

test("each candidate can contribute an earlier age-group best; ineligible events and swimmers stay out", () => check(`
  DELETE FROM public.public_swims;
  SELECT pg_temp.swim('a-free','comparison-a','100_FR',60000);
  SELECT pg_temp.swim('b-younger','comparison-b','100_FR',60000,'comparison-one','{"ageAtSwim":13}');
  SELECT pg_temp.swim('b-older','comparison-b','100_FR',55000,'comparison-two','{"ageAtSwim":15}');
  SELECT pg_temp.swim('b-future','comparison-b','100_FR',51000,'comparison-two',
    jsonb_build_object('meet',jsonb_build_object('id','comparison-two','name','comparison-two','date',(current_date+10)::text)));
  SELECT pg_temp.swim('a-25','comparison-a','25_FR',15000);
  SELECT pg_temp.swim('unknown','comparison-empty','100_FR',60000,'comparison-one','{"ageAtSwim":null}');
  SELECT pg_temp.athlete('comparison-boy');
  SELECT pg_temp.swim('boy','comparison-boy','100_FR',60000,'comparison-one','{"gender":"M"}');
  SELECT pg_temp.refresh_all();
  CREATE TEMP TABLE age_matched AS SELECT public.athlete_comparisons('comparison-a') payload;
  SELECT pg_temp.check_ok((SELECT jsonb_array_length(payload->'nemeses')=1 FROM age_matched),'incompatible cohort excluded');
  SELECT pg_temp.check_ok((SELECT (payload#>>'{nemeses,0,qualityScore}')::numeric=100 FROM age_matched),'one available target event sets full denominator');
  SELECT pg_temp.check_ok((SELECT payload#>>'{nemeses,0,closestEvent,theirTime}'='60000' FROM age_matched),'rival time is their PB in comparable age group');
  SELECT pg_temp.check_ok((SELECT jsonb_array_length(payload->'topEvents')=1 FROM age_matched),'25s stay out');
  SELECT pg_temp.check_ok(NOT EXISTS(SELECT 1 FROM private.athlete_comparison_bests WHERE time_ms=51000),'future swim excluded');
`));

test("the score uses only the target’s three strongest events, selected within each course view", () => check(`
  DELETE FROM public.public_swims;
  INSERT INTO public.standards(id,data) VALUES('comparison-cuts','{
    "id":"comparison-cuts","name":"Comparison cuts","governingBody":"USA_Swimming","category":"motivational",
    "standardType":"age-group","seasonYears":"2000-2099","effectiveDate":"2000-01-01","expirationDate":"2099-12-31",
    "sourceUrl":"https://example.test/cuts","cuts":{"SCY":{"F":{"13-14":{
      "100_BR_SCY":{"cutsByTier":[{"tierName":"AAAA","timeMs":81000}]},
      "100_BK_SCY":{"cutsByTier":[{"tierName":"AAA","timeMs":71000}]},
      "100_FR_SCY":{"cutsByTier":[{"tierName":"AA","timeMs":61000}]},
      "50_FR_SCY":{"cutsByTier":[{"tierName":"B","timeMs":31000}]}
    }}}}}');
  UPDATE public.standards SET data=jsonb_set(data,'{expirationDate}','"2001-12-31"')
    WHERE id='comparison-cuts';
  INSERT INTO public.standards(id,data)
    SELECT 'comparison-later',data || '{"id":"comparison-later","effectiveDate":"2002-01-01","expirationDate":"2099-12-31",
      "cuts":{"SCY":{"F":{"13-14":{"50_FR_SCY":{"cutsByTier":[{"tierName":"AAAA","timeMs":32000}]}}}}}}'
    FROM public.standards WHERE id='comparison-cuts';
  SELECT pg_temp.swim('a-50','comparison-a','50_FR',30000);
  SELECT pg_temp.swim('a-100','comparison-a','100_FR',60000);
  SELECT pg_temp.swim('a-bk','comparison-a','100_BK',70000);
  SELECT pg_temp.swim('a-br','comparison-a','100_BR',80000);
  SELECT pg_temp.swim('b-100','comparison-b','100_FR',60000);
  SELECT pg_temp.swim('b-bk','comparison-b','100_BK',70000);
  SELECT pg_temp.swim('b-br','comparison-b','100_BR',80000);
  SELECT pg_temp.swim('c-50','comparison-empty','50_FR',30000);
  SELECT pg_temp.swim('a-lcm','comparison-a','100_FR',67000,'comparison-two','{"course":"LCM","eventCode":"100_FR_LCM"}');
  SELECT pg_temp.swim('c-lcm','comparison-empty','100_FR',67000,'comparison-two','{"course":"LCM","eventCode":"100_FR_LCM"}');
  UPDATE public.public_swims SET swim_date='2001-06-01',data=jsonb_set(data,'{meet,date}','"2001-06-01"');
  SELECT pg_temp.refresh_all();
  CREATE TEMP TABLE strongest AS SELECT public.athlete_comparisons('comparison-a','ALL') payload;
  SELECT pg_temp.check_ok((SELECT array(SELECT value->>'event' FROM jsonb_array_elements(payload->'topEvents'))=array['100_BR','100_BK','100_FR'] FROM strongest),'best events use achieved tiers from the edition active on race day');
  SELECT pg_temp.check_ok((SELECT jsonb_array_length(payload->'nemeses')=1 AND (payload#>>'{nemeses,0,qualityScore}')::numeric=100 FROM strongest),'overlap solely outside strongest three earns no ranking');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','LCM')#>>'{nemeses,0,athleteId}'='comparison-empty','course view selects its own strongest events');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','LCM')#>>'{nemeses,0,closestEvent,course}'='LCM','courses compare like with like');
  UPDATE public.standards SET data=jsonb_set(data,'{cuts,SCY,F,13-14,50_FR_SCY,cutsByTier,0,tierName}','"AAAA"') WHERE id='comparison-cuts';
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')->'topEvents' @> '[{"event":"50_FR"}]'::jsonb,'standard changes recompute strongest events');
`));

test("returns five in score order, with stable ties and no self-match", () => check(`
  DELETE FROM public.public_swims;
  SELECT pg_temp.swim('a-free','comparison-a','100_FR',60000);
  DO $$ DECLARE i integer; aid text; BEGIN
    FOR i IN 1..7 LOOP
      aid:='comparison-rival-'||i;
      PERFORM pg_temp.athlete(aid);
      PERFORM pg_temp.swim(aid||'-free',aid,'100_FR',60000+greatest(0,i-2)*600);
    END LOOP;
  END $$;
  SELECT pg_temp.refresh_all();
  CREATE TEMP TABLE ranked AS SELECT public.athlete_comparisons('comparison-a','SCY') payload;
  SELECT pg_temp.check_ok((SELECT array(SELECT value->>'athleteId' FROM jsonb_array_elements(payload->'nemeses'))=
    array['comparison-rival-1','comparison-rival-2','comparison-rival-3','comparison-rival-4','comparison-rival-5'] FROM ranked),'returns exactly five ordered non-self matches');
`));

test("deleted athletes and derived inputs remain private", () => check(`
  SELECT pg_temp.refresh_all();
  DELETE FROM public.public_swims WHERE athlete_id='comparison-b';
  DELETE FROM public.public_athletes WHERE id='comparison-b';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'nemeses'='[]','deleted athlete never disclosed');
  SELECT pg_temp.check_ok(NOT has_function_privilege('anon','private.refresh_athlete_comparisons(integer)','EXECUTE'),'public cannot run worker');
  SELECT pg_temp.check_ok(NOT has_table_privilege('anon','private.athlete_comparison_bests','SELECT'),'features stay private');
  SELECT pg_temp.check_ok(NOT has_table_privilege('authenticated','public.athlete_comparison_snapshots','INSERT'),'users cannot forge matches');
  RESET ROLE;
`));

test("without applicable cuts, event strength uses all-time standing within each event", () => check(`
  DELETE FROM public.public_swims;
  SELECT pg_temp.athlete('comparison-c');
  SELECT pg_temp.athlete('comparison-d');
  SELECT pg_temp.swim('a-fly','comparison-a','100_FL',70000);
  SELECT pg_temp.swim('a-back','comparison-a','100_BK',70000);
  SELECT pg_temp.swim('a-free','comparison-a','100_FR',60000);
  SELECT pg_temp.swim('a-breast','comparison-a','100_BR',80000);
  SELECT pg_temp.swim('b-back','comparison-b','100_BK',71000);
  SELECT pg_temp.swim('c-back','comparison-c','100_BK',72000);
  SELECT pg_temp.swim('d-back','comparison-d','100_BK',73000);
  SELECT pg_temp.swim('b-free','comparison-b','100_FR',60000);
  SELECT pg_temp.swim('c-free','comparison-c','100_FR',60000);
  SELECT pg_temp.swim('b-breast','comparison-b','100_BR',79000);
  SELECT pg_temp.swim('c-breast','comparison-c','100_BR',78000);
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok((SELECT array_agg(value->>'event' ORDER BY ordinality)
    FROM jsonb_array_elements(public.athlete_comparisons('comparison-a')->'topEvents') WITH ORDINALITY)
    = array['100_BK','100_FR','100_FL'],'cohort standings are 1/5, 1/4, 1/2 and 3/4');
`));

test("mixed-coded swims preserve F and M profiles while X-only swimmers match one another", () => check(`
  DELETE FROM public.public_swims;
  SELECT pg_temp.athlete(id) FROM (VALUES ('f-x'),('f-only'),('m-x'),('m-only'),
    ('x-only-1'),('x-only-2'),('ambiguous')) athletes(id);
  SELECT pg_temp.swim(id || '-' || gender,id,'100_FR',ms,'comparison-one',jsonb_build_object('gender',gender))
    FROM (VALUES ('f-x','F',60000),('f-x','X',50000),('f-only','F',60000),
                 ('m-x','M',59000),('m-x','X',50000),('m-only','M',59000),
                 ('x-only-1','X',50000),('x-only-2','X',50000),
                 ('ambiguous','F',60000),('ambiguous','M',59000)) races(id,gender,ms);
  SELECT pg_temp.refresh_all();

  -- The faster X-coded races would change the score or opponent if included.
  SELECT pg_temp.check_ok(
    result->>'status'='ready' AND jsonb_array_length(result->'nemeses')=1
      AND result#>>'{nemeses,0,athleteId}'=opponent
      AND (result#>>'{nemeses,0,qualityScore}')::numeric=100
      AND (result#>>'{nemeses,0,closestEvent,yourTime}')::integer=expected_time,
    id || ' must have only its same-category opponent and best time')
  FROM (VALUES ('f-x','f-only',60000),('m-x','m-only',59000),('x-only-1','x-only-2',50000))
    expected(id,opponent,expected_time)
  CROSS JOIN LATERAL public.athlete_comparisons(id,'SCY') result;

  SELECT pg_temp.check_ok(public.athlete_comparisons('ambiguous','SCY')->'topEvents'='[]'::jsonb,
    'both F and M records still require reconciliation');
`));
