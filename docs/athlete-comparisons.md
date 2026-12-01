# Similar athletes and Nemeses

Highlights displays up to three similar athletes and three recurring rivals. This
is a background projection of published results, with an independent, deferred
read at the bottom of Highlights. It does not add a calculation to the normal
Times query, fetch all athletes into the browser, or calculate a cold cache on
demand.

## What a match means

- The window is the last 24 months, using Pacific calendar dates. It is independent
  of the best-times date filter. SCY, LCM, SCM, and All have separate snapshots;
  All compares matching event/course pairs without converting times.
- Athletes share a recorded gender and the age group at their latest eligible
  swim. Only swims in that age group enter their comparison profile. This is not
  an estimate of their current age. Athletes with inconsistent recent gender
  records are omitted until the source records are reconciled.
- Similar athletes share at least two event/course pairs and have a mean absolute
  time difference of no more than 10%, relative to the selected athlete's time.
  Indexed searches take up to 24 faster and 24 slower neighbors per event within
  15%, then score at most 200 candidates. More shared events provide a small
  ranking preference. The section shows the closest pair of best times.
- Nemeses share at least two meet/event/course/date/round comparisons across at
  least two meets, with an average time difference of no more than 10%. Each
  swimmer contributes their fastest eligible start in that comparison, avoiding
  duplicate or Cartesian prelim/final counts. Wins, losses, and ties describe
  the selected swimmer's times; they do not establish that the swimmers raced in
  the same heat. Time trials and relay leadoffs do not count as encounters.
- Only public, eligible individual results are used. Flagged swims and swims
  attached to a flagged parent relay, splits, relay legs, non-finish results,
  unknown ages, future dates, and 25-distance events are excluded. Private roster,
  birthday, and import-review data never enter the payload.

## Request and background paths

1. Published-result changes enqueue athlete IDs in a deduplicated private queue.
2. `private.refresh_athlete_comparisons(25)` updates compact profiles, event bests,
   and encounter summaries. It refreshes old and new cohorts when an athlete
   changes age group, so other swimmers' saved suggestions also update.
3. Once dirty profiles are drained, bounded batches write four snapshots per
   athlete. An advisory transaction lock prevents overlapping workers. Failed
   transactions retain the durable jobs for a later retry.
4. The `refresh-athlete-comparisons` database cron job runs every minute. Daily
   maintenance advances the rolling window without requiring new results. It
   considers recent swimmers and existing profiles/snapshots rather than the
   entire historical roster.
5. `GET /api/times/comparisons?athlete=...&course=...` reads the saved snapshot via
   `public.athlete_comparisons`, with current public-name and eligibility checks.
   There is no write, job enqueue, or matching calculation on this path.
6. The client waits until the section approaches the viewport. It cancels requests
   on selection changes and when leaving the section, pauses in hidden tabs, and
   handles errors within the section. Pending results are checked once a minute;
   ready results are checked every five minutes while visible. Athlete links
   disable prefetch. Other Times views make no comparison requests.

The database is the cache. The API, Next fetch, and browser request use `no-store`
so a second cache cannot prolong a withdrawn comparison. Snapshots older than the
previous Pacific calendar day are suppressed. A cold or invalid snapshot shows
“Preparing comparisons”; an athlete without recent public swims returns an empty
result. Initial population is queued by the migration and can take multiple
worker batches.

Ordinary swim and athlete corrections advance that athlete's source revision.
Each snapshot records the revisions of its selected athlete and up to six matches;
reads check those few indexed revisions. Unrelated saved comparisons remain
available. Broad moderation, relay, team-visibility, or truncation changes use a
global visibility revision and rebuild affected data before publishing fresh
snapshots. Current public-athlete eligibility is checked independently as well.

## Release and operations

Apply `20261201232611_athlete_comparisons.sql` before releasing the frontend.
The migration installs the tables, indexes, policies, triggers, worker, read RPC,
and cron schedule. It queues initial work but does not perform the initial
matching calculation during the migration. No extra secret, third-party service,
or Vercel cron configuration is needed.

Use a privileged database session to inspect the small operational counts:

```sql
select (select count(*) from private.athlete_comparison_dirty) as dirty_profiles,
       (select count(*) from private.athlete_comparison_jobs) as pending_athletes,
       (select count(*) from private.athlete_comparison_changes) as pending_changes;

select jobid, schedule, active from cron.job
where jobname = 'refresh-athlete-comparisons';

select status, start_time, end_time, return_message
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'refresh-athlete-comparisons')
order by start_time desc limit 10;
```

An operator may run one bounded batch with
`select private.refresh_athlete_comparisons(25);`. Supported batch sizes are
1–100. Tune from measured worker time and backlog, not page requests. If the job
fails, examine the cron error and fix the source/worker issue; do not add a
synchronous fallback to Highlights. An algorithm change should increment the
snapshot algorithm version and enqueue affected profiles/snapshots.

## Verification

`npm run test:comparisons:database` uses synthetic, rollback-only fixtures in a
local Supabase container. Set `VELOCITY_SUPABASE_DB_CONTAINER` to an isolated,
current-schema test container. It must never target production.

`npm run test:comparisons:browser` exercises an isolated local frontend with a
synthetic auth/backend server. Set `VELOCITY_COMPARISONS_URL` and
`VELOCITY_COMPARISONS_AUTH_PORT` to the fixture server configuration. It verifies
deferred requests, independent failure/retry states, normal member access,
navigation, other Times views, and desktop/mobile layouts.

The Vitest suite covers the endpoint, cancellation, changed selections, malformed
responses, background polling, and invalidation. Local fixture timings demonstrate
the read path, not a production-scale latency guarantee; measure queue depth and
request timing after deployment.

In the December 1, 2026 rollback-only benchmark, 10,000 public athletes and
revisions plus 40,000 snapshots produced indexed reads: 1,000 RPC calls took about
410 ms total (0.41 ms each, excluding HTTP and network time). An intentionally
dense cohort with 90,000 event bests and 80,000 encounter rows took about 224 ms
for one athlete/course calculation. This supports keeping calculation in the
background and retaining the bounded 25-athlete cron batch.
