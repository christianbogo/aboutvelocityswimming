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
DELETE FROM private.athlete_comparison_profiles;
DELETE FROM private.athlete_comparison_bests;
DELETE FROM private.athlete_comparison_starts;
DELETE FROM private.athlete_comparison_dirty;
DELETE FROM private.athlete_comparison_jobs;
DELETE FROM private.athlete_comparison_changes;
DELETE FROM public.athlete_comparison_snapshots;
UPDATE public.athlete_comparison_state SET profile_day=(current_timestamp at time zone 'America/Los_Angeles')::date;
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
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')#>>'{similar,0,athleteId}'='comparison-b','close peer found');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')#>>'{similar,0,name}'='Bailey Fixture','name hydrated from public athlete');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','SCY')#>>'{similar,0,sharedEvents}'='2','two comparable events');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','LCM')->'similar'='[]','courses never converted');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','ALL')->'similar'=public.athlete_comparisons('comparison-a','SCY')->'similar','all-course lookup uses stored aggregate');
  SELECT pg_temp.check_ok(NOT(public.athlete_comparisons('comparison-a')::text LIKE '%never-public%'),'source provenance stays private');
  RESET ROLE;
`));

test("Nemeses require repeat meet comparisons and count each shared event/date/round once", () => check(`
  SELECT pg_temp.swim('comparison-a-duplicate','comparison-a','100_FR',61000);
  SELECT pg_temp.swim('comparison-b-prelim','comparison-b','100_FR',61000,'comparison-one','{"round":"P"}');
  SELECT pg_temp.refresh_all();
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')#>>'{nemeses,0,sharedRaces}'='4','four matched starts');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')#>>'{nemeses,0,sharedMeets}'='2','two shared meets');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')#>>'{nemeses,0,wins}'='2','wins use the selected athlete');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')#>>'{nemeses,0,losses}'='2','losses use the selected athlete');
  RESET ROLE;
  DELETE FROM public.public_swims WHERE id LIKE '%-2';
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'nemeses'='[]','one meet is insufficient for a Nemesis');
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
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','corrected supporting result cannot survive stale cache');
  RESET ROLE;
`));

test("25s, unknown ages, mismatched cohorts and genders cannot manufacture matches", () => check(`
  DELETE FROM public.public_swims WHERE id LIKE 'comparison-b-%';
  SELECT pg_temp.swim('comparison-b-25','comparison-b','25_FR',15000);
  SELECT pg_temp.swim('comparison-a-25','comparison-a','25_FR',15100);
  SELECT pg_temp.swim('comparison-b-age','comparison-b','100_FR',60000,'comparison-one','{"ageAtSwim":15}');
  SELECT pg_temp.swim('comparison-b-age-50','comparison-b','50_FR',30000,'comparison-one','{"ageAtSwim":15}');
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','racing cohorts must match');
  SELECT pg_temp.check_ok(NOT EXISTS(SELECT 1 FROM private.athlete_comparison_bests WHERE event='25_FR'),'25s never indexed');
  DELETE FROM public.public_swims WHERE id LIKE 'comparison-b-%';
  SELECT pg_temp.swim('comparison-b-unknown','comparison-b','100_FR',60000,'comparison-one','{"ageAtSwim":null}');
  SELECT pg_temp.swim('comparison-b-boy','comparison-b','50_FR',30000,'comparison-one','{"gender":"M"}');
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','unknown age and different gender excluded');
`));

test("age-up does not compare new cohort against old-cohort bests", () => check(`
  SELECT pg_temp.swim('comparison-a-age-up','comparison-a','200_FR',130000,'comparison-two','{"ageAtSwim":15}');
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(NOT EXISTS(SELECT 1 FROM private.athlete_comparison_bests WHERE athlete_id='comparison-a' AND age_group='13-14'),'old cohort times removed after age-up');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','new cohort needs sufficient comparable events');
`));

test("deleted athletes, expired snapshots and private workers remain protected", () => check(`
  SELECT pg_temp.refresh_all();
  DELETE FROM public.public_swims WHERE athlete_id='comparison-b';
  DELETE FROM public.public_athletes WHERE id='comparison-b';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','deleted athlete never disclosed');
  SELECT pg_temp.check_ok(NOT has_function_privilege('anon','private.refresh_athlete_comparisons(integer)','EXECUTE'),'public cannot run worker');
  SELECT pg_temp.check_ok(NOT has_table_privilege('anon','private.athlete_comparison_bests','SELECT'),'features stay private');
  SELECT pg_temp.check_ok(NOT has_table_privilege('authenticated','public.athlete_comparison_snapshots','INSERT'),'users cannot forge matches');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  UPDATE public.athlete_comparison_snapshots SET window_end=current_date-3 WHERE athlete_id='comparison-a';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->>'status'='pending','stopped cron cannot serve indefinitely old window');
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
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','stale feature revision cannot be published as fresh');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->>'status'='ready','rebuilt features restore comparison');
`));

test("ALL compares event-and-course pairs, with no cross-course time matching", () => check(`
  SELECT pg_temp.swim('comparison-a-lcm-100','comparison-a','100_FR',70000,'comparison-two','{"eventCode":"100_FR_LCM","course":"LCM"}');
  SELECT pg_temp.swim('comparison-a-lcm-50','comparison-a','50_FR',35000,'comparison-two','{"eventCode":"50_FR_LCM","course":"LCM"}');
  SELECT pg_temp.swim('comparison-b-lcm-100','comparison-b','100_FR',71000,'comparison-two','{"eventCode":"100_FR_LCM","course":"LCM"}');
  SELECT pg_temp.swim('comparison-b-lcm-50','comparison-b','50_FR',35500,'comparison-two','{"eventCode":"50_FR_LCM","course":"LCM"}');
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','ALL')#>>'{similar,0,sharedEvents}'='4','all course snapshot includes four course-event pairs');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','LCM')#>>'{similar,0,sharedEvents}'='2','course snapshot includes only two pairs');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a','LCM')#>>'{similar,0,closestEvent,course}'='LCM','closest comparison preserves course');
`));

test("daily refresh expires the rolling window and same-day cohorts sort by numeric age", () => check(`
  UPDATE public.public_swims SET data=jsonb_set(data,'{ageAtSwim}','9') WHERE athlete_id='comparison-a';
  SELECT pg_temp.swim('comparison-a-age-eleven','comparison-a','200_FR',130000,'comparison-two','{"ageAtSwim":11}');
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok((SELECT age_group='11-12' FROM private.athlete_comparison_profiles WHERE athlete_id='comparison-a'),'same-day age is numeric, not lexicographic');
  -- Simulate old indexed inputs from a previous day, without a publishing trigger.
  UPDATE public.public_swims SET swim_date=((current_timestamp at time zone 'America/Los_Angeles')::date-interval '25 months')::date::text,
    data=jsonb_set(data,'{meet,date}',to_jsonb(((current_timestamp at time zone 'America/Los_Angeles')::date-interval '25 months')::date::text));
  DELETE FROM private.athlete_comparison_dirty;
  DELETE FROM private.athlete_comparison_jobs;
  DELETE FROM private.athlete_comparison_changes;
  UPDATE public.athlete_comparison_state SET profile_day=current_date-3;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(NOT EXISTS(SELECT 1 FROM private.athlete_comparison_bests),'daily sweep removes aged-out features');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','expired history produces an empty snapshot');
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
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')#>>'{nemeses,0,sharedRaces}'='4','leadoff does not create an extra encounter');
  INSERT INTO public.result_moderation VALUES('relay','comparison-parent',true,1);
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->>'status'='pending','parent flag suppresses saved comparisons immediately');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','parent flag cannot leak old inherited swim data');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok((SELECT time_ms=29000 FROM private.athlete_comparison_bests WHERE athlete_id='comparison-b' AND course='SCY' AND event='50_FR'),'flagged parent removes inherited leadoff from features');
  DELETE FROM public.public_times_teams WHERE id='velocity-swimming';
  SET LOCAL ROLE anon;
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'similar'='[]','hidden team suppresses similar athletes immediately');
  SELECT pg_temp.check_ok(public.athlete_comparisons('comparison-a')->'nemeses'='[]','hidden team suppresses Nemeses immediately');
  RESET ROLE;
  SELECT pg_temp.refresh_all();
  SELECT pg_temp.check_ok(NOT EXISTS(SELECT 1 FROM private.athlete_comparison_bests),'hidden team cannot reenter background features');
`));
