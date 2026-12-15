# Public team records

`/records` is the public club and Masters record board. It does not require an
account. The club board and three Masters group boards, including every available
course and age group, arrive in the server-rendered page. The program, Masters
group, course, age, gender and relay controls only
filter that snapshot in the browser; they do not request results from the API or
database. Existing `/tools/records` and `/tools/masters` links redirect here.

## Shareable filters

Record filters are represented in the URL: `view=club`, `view=masters`, or
`view=hall-of-fame`, with `course`, `age`, and `gender` for record boards and
`type=individual|relay|mixed` and `group=vs|wenatchee|all` for Masters. The Masters
group dropdown offers **VS Masters**, **Wenatchee Valley Masters**, and
**All Wenatchee Masters**; absent or unknown group values default to VS. For example,
`/records?view=masters&group=wenatchee&course=LCM&age=120-159&gender=F&type=mixed` opens that
Masters relay category directly. The gender parameter preserves the phone's
gender selection; desktop boards continue to show both women and men.

Changing a filter adds a native browser history entry without a server navigation
or additional database query. Reloading or sharing the URL restores the filters,
and Back/Forward restores earlier selections. Existing `?team=masters` bookmarks
remain supported. Invalid values fall back to selectable defaults, including the
different Masters relay age groups for yards and meters. Extended Masters age
groups remain valid when published in the loaded record board.

Hall of Fame links contain only the view because its ranking spans all primary
age groups. Switching views removes inapplicable record parameters and preserves
unrelated URL parameters. During the same visit, the UI retains each program's
last selection when switching between views.

## College swims

The club age-group menu includes the database's **Open** category. **Include
College** starts off and shares a browser preference with My Times and Rankings.
This preference stays local when sharing a URL. The switch also applies to the
USA Swimming section of the Hall of Fame. It has no effect on Masters records.

During the club board read, the server compares reviewed individual college
swims with each published club winner. An eligible swim can win its verified
age group and Open. A college swim without a verified age can win Open only.
The existing club projection requires a reported age for individual swims,
including Open. College relay teams, relay legs, splits and invalid results
are excluded. Equal times share a slot, with the earliest swim for each
athlete retained.

The page includes only the additional college winners, affected record slots
and recalculated USA Swimming leaderboard. The switch chooses between the two
snapshots immediately, leaving the underlying Velocity records unchanged.
College holders display the school below their name. The [College directory
notes](college-swimmers.md) describe coverage.

## Server reads and cost

`src/lib/records/server.ts` calls the existing anonymous, security-invoker RPCs
with the publishable key. It uses neither a user session nor an administrative
key. Club records come from `ies_team_records_board`, which reads the stored
winning-result projection and validates its holders against current public and
moderation visibility. Masters records come from `masters_records_board`, which
calculates winners inside Postgres and returns only those winners. It is called
separately with `velocity-masters`, `wenatchee-valley-masters`, and
`all-wenatchee-masters`. The combined group calculates the fastest time across
both teams for each record category, preserving ties. Team-specific boards are
calculated independently, so a faster swim by the other group cannot suppress a
team’s own record. Each race retains its actual canonical team.

The club and each Masters group have one Next Data Cache entry, shared across visitors and persistent
across deployments, with five-minute revalidation. Normal visits reuse those
entries; refreshing all boards uses one club and three Masters RPCs, rather than a
query for every visitor or filter combination. Concurrent requests in one server
worker share the in-flight read; separate cold workers can each make a read.
The cache key includes the database configuration so local, preview and production
databases cannot share results accidentally.

The server explicitly selects race display fields and relay member names. It
omits split arrays, linked member profile IDs, source/import provenance and any
future unrecognized RPC fields from the serialized page. Private archive data is
never queried. A failed board is independent of the others: a successful board
remains visible, while a failed initial read reports unavailability instead of
pretending there are no records. Failures are not cached as empty boards.

## Updating records

Club winner calculation already runs in the database: triggers enqueue changes
to public results, athletes, team eligibility and moderation, and the existing
`refresh-team-records` cron drains that queue every five minutes. Website result
edits, imports and moderation also refresh the affected event/course winners
within their database transaction. The queue remains for a complete rebuild and
whole-board timestamp update. Masters winners are recalculated on the server's
next uncached read after an import.

The page cache automatically becomes stale after five minutes. A later visit
starts background revalidation; the previous successful snapshot remains usable
while it refreshes. This is request-driven server cache revalidation, not a new
scheduled job. Changes made directly through SQL/import tooling can therefore
take the database refresh interval plus the page cache interval to appear, with
the first visit after expiry potentially receiving the prior snapshot.

The website's existing result imports, edits and moderation routes call
`invalidateTimes()`, which also calls `invalidatePublicRecords()`. This expires
the `public-records` tag immediately across server instances (`expire: 0`), so
the next request reads the current public board. A generation guard additionally
prevents an older in-flight request in the same worker from restoring stale data
after a correction. Invalidating the cache does not itself recompute winners;
it exposes the board produced by the database's transaction or queued refresh.

`recordsUpdatedAt` retains its source meaning: for club it is the last full
database winner refresh (individual event corrections may be newer); for Masters
it is the latest imported result creation timestamp. Neither timestamp is the
current page visit or cache-fetch time. An already-open page is a stable snapshot;
reloading obtains the current server snapshot.

## Hall of Fame

The Hall of Fame is computed on the server during the same cached board read.
It counts one appearance per athlete per displayed record slot (course, age
group, event and gender), including named relay members and co-holders. Repeated
tied performances or repeated relay entries for the same athlete in one slot do
not add extra credit. It includes every displayed course and primary age group,
independent of the visitor's filters. Overlapping age categories such as Open
are excluded to prevent double counting. Club SCM, mixed records and unsupported
events hidden by the record board are also excluded.

USA Swimming and US Masters each have women and men lists. The Hall of Fame’s
US Masters lists use the All Wenatchee Masters board, covering VS Masters and
Wenatchee Valley Masters, independent of the Masters group selected on the records
view. Counts come from the winners of the combined board rather than the sum of
the separate groups’ records. Public athlete IDs
keep distinct people separate; relay names without IDs resolve only through a
unique exact full-name match (ignoring case and whitespace), or remain grouped by
reported name and category when no matching ID exists. Ambiguous matches and
mixed relay members without a known category are not guessed and are reported as
unassigned named relay appearances. Unreported relay legs have no name to count.
Mixed Masters relay members use their published member category. The top ten
athletes include everyone tied with the tenth athlete, with competition ranks
and alphabetical ordering within ties. These are current-record counts, not a
historical count of records once held.

## Verification

`tests/swim-resources/public-records-server.test.ts` checks shared caching,
database separation, concurrent-read coalescing, correction invalidation,
independent failures and the public display-field boundary.
`tests/swim-resources/records-hall-of-fame.test.ts` checks displayed-slot counting,
identity conflicts, relay credit, verified leadoffs and the top-ten tie cutoff.
Existing database
record tests continue to verify tie handling, relay groups and public eligibility.

`npm run test:records:browser` (also used by `test:masters:browser`) checks the
public page without signing in: defaults, all three Masters group dropdown choices,
group sharing and history navigation, Masters relay age changes,
legacy redirects, dark theme, and layouts down to 320px. It also asserts that no
browser records API or Supabase data requests occur while using the filters.
Set `VELOCITY_TEST_URL` to a running local app; the check is read-only and can
use either seeded local boards or the configured public data.
