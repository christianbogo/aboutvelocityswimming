# Calendar background sync

The schedule page and `/api/calendar?month=YYYY-MM` read a durable Supabase
snapshot. They never fetch Google. The public calendar source remains the team's
Google ICS feed; no Calendar API credential is currently configured. Google API
incremental sync is a possible later optimization, not part of this change.

## How updates work

- Vercel calls `/api/cron/calendar` every five minutes in production. The endpoint
  requires `Authorization: Bearer <CRON_SECRET>` and fails closed if unset.
- An atomic database lease prevents duplicate workers. Expired leases can be
  reclaimed after four minutes; expired workers cannot publish.
- The worker allows up to 60 seconds to download the feed, with a 16 MiB size
  ceiling. Conditional ETag/Last-Modified requests avoid unchanged downloads when
  supported by Google. Validation and recurring-event expansion happen before
  publication, within the worker's 180-second execution budget.
- One parse prepares the previous 12 months, current month, and next 24 months,
  including the surrounding days shown in each calendar grid. The full compressed
  source is also saved, so other months remain browsable without a Google fetch.
- Publication replaces the complete snapshot atomically, removing deleted and
  cancelled events along with replacing changed events. A failed attempt preserves
  the last successful snapshot. Backoff is 5, 10, 20, 40, then 60 minutes.
- Month reads are cached for 60 seconds and invalidated after publication. The API
  has a 30-second browser cache / 60-second CDN cache. The browser preloads adjacent
  months, retains up to nine months, and checks the displayed month every five
  minutes while visible (also when returning to the tab).
- A saved schedule older than 30 minutes or a failed browser refresh displays a
  freshness notice. Successful empty months remain valid. A first sync is required
  before the initial calendar can load.

With a healthy upstream, updates normally appear within roughly 5–6 minutes on
new requests; an already open tab can take another five-minute polling interval.
Google feed publication delay is outside this application's control.

## Deployment / first sync

This change needs coordinated database and application activation. Do not switch
production to the new reader before a snapshot has been seeded.

1. Apply only `supabase/migrations/20261202174733_calendar_background_sync.sql` to
   the intended production database. Review other pending migrations separately.
2. Configure the existing `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, plus **server-only**
   `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) and a securely generated
   `CRON_SECRET` in the deployment environment. Never use `NEXT_PUBLIC_` for either
   secret. Do not put secret values in commands, logs, or source control.
3. Stage a production deployment without changing the live domain. Verify the
   plan supports five-minute cron schedules. Invoke its cron endpoint once with
   authorized tooling and the configured secret, passing deployment protection
   credentials if required. Verify a `synced` response and populated month API.
4. Check the staged schedule page and an older month, then promote the tested
   deployment. Vercel cron jobs run on production deployments.
5. Confirm the next scheduled invocation advances `synced_at`. An on-demand seed
   alone does not prove the scheduler is running.

Production uses sensitive, server-only `SUPABASE_SECRET_KEY` and `CRON_SECRET`
settings. No credentials are needed to visit the public calendar; anonymous
access is restricted to the public feed reader, with no access to sync state or
write RPCs.

## Verification and operations

- `npm run test:calendar`: parsing, durable reads/cache, and sync failure/recovery
  tests across UTC, Pacific, and Tokyo host timezones.
- `npx vitest run tests/swim-resources/calendar-ui.test.ts tests/swim-resources/calendar-cron.test.ts`:
  browser refresh/cache behavior and cron authorization.
- `npm run test:calendar:database`: local-only SQL/RPC tests, also included in
  `npm run test:database`.
  Start the local Supabase stack first. Fixtures are rolled back or cleaned up.
- `npm run typecheck` and `npm run build` verify the application integration.

Worker failures log `Calendar background sync failed; saved events retained` and
return HTTP 503. Vercel does not retry a failed cron invocation automatically;
subsequent scheduled invocations honor the persisted backoff. Configure an
operational alert for repeated cron 503s or a snapshot older than 30 minutes.
No external notification destination is configured by this change.

Operators can inspect (with database admin access):

```sql
select synced_at, revision,
  (select count(*) from jsonb_object_keys(months)) as warm_months
from private.calendar_snapshot;
select last_attempt_at, next_attempt_at, failures, last_error, lease_until
from private.calendar_sync_state;
```

For an expired/failed sync, fix the upstream/configuration problem and let the
next attempt run. Never clear the saved snapshot as a retry mechanism. The
compressed source and prepared events all come from an already-public feed;
sync operational state stays private. Rolling back the application to the old
reader does not require deleting the new tables.

## Implementation verification (2026-12-02)

The production build, TypeScript check, targeted ESLint, 54 calendar test
executions across three timezones, and 14 UI/route tests passed. An isolated local
Postgres/PostgREST test verified permissions, lease fencing, retry backoff, and
publication of the real 1,190,115-byte snapshot. The local Supabase security
advisor reported no issues.

The downloaded public feed was 2,906,188 bytes. Preparing 37 months took about
1.3 seconds; five sampled months matched the existing parser's visible events.
Browser checks passed at 1440, 390, and 320 pixels, including refresh failure and
recovery, with no hydration errors or horizontal overflow. Local timings were
252 ms for the initial calendar, 19 ms for a warm page, and 3 ms for a warm month
API response. These are local measurements, not production guarantees.

Production activation on December 2 applied migration `20261202174733`,
configured both server-only secrets, and completed the initial sync at
17:49:14 UTC (09:49:14 Pacific), publishing 37 months. The release must preserve
the newer Nemeses source already deployed at commit `089c34a`. After deployment,
verify that a scheduled run advances the saved timestamp without another manual
sync, as described above.
