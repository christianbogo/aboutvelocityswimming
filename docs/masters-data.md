# Wenatchee Masters results

Masters careers use `masters_athletes`, `masters_meets`, and `masters_results`.
They never create or modify club athletes, club swims, or club record projections.
Masters records are on the public `/records?team=masters` page; old
`/tools/masters` links redirect there. See [public records](public-records.md) for
server caching and refresh behavior. Admin can link one roster athlete to a club
profile, a Masters profile, or both; each link remains independent.

Records support three scopes: **VS Masters** (`velocity-masters`), **Wenatchee
Valley Masters** (`wenatchee-valley-masters`), and **All Wenatchee Masters**
(`all-wenatchee-masters`). The combined scope calculates the fastest eligible
swims across both groups, retaining ties; it does not append two record lists.

Accepted meet-time representation is explicitly limited to:

| Source code | Exact source club name | Record group |
| --- | --- | --- |
| VS | Velocity Swimming | VS Masters |
| WVM | Wenatchee Valley Masters | Wenatchee Valley Masters |
| WENM | Wenatchee Valley Masters | Wenatchee Valley Masters |

The original code remains in `masters_results.club_code` and source evidence.
A swimmer's present club membership does not establish representation for older
races. Results representing another program or an unattached code are excluded.
Additional aliases require source evidence and an explicit importer/database
update; spelling similarities or a swimmer's identity never establish an alias.
USMS swimmer IDs identify careers; names are display labels, not identity keys.
See [Wenatchee source research](masters/wenatchee-sources.md) for code evidence,
discovered archives, and collection limits.

Historical national results sometimes aggregate several local groups under
Hydropower Masters Swim Club (`HMS`). HMS is **not** a Wenatchee alias. An explicit
regional result can establish Wenatchee attribution for a single matched USMS
occurrence: its national `club_code` remains `HMS`, and `subgroup_code` preserves
the exact local token (`WVM`, `WVM-IW`, `WVM-12`, `Wenatchee Valley`, or
`Wenatchee Valley-35`). Direct VS/WVM/WENM rows have
no subgroup. An HMS row without reviewed subgroup evidence is rejected.

## Source and coverage

On **December 11, 2026**, the completed Wenatchee import contained **605 entries
from 25 meets**, spanning March 2, 2008 through January 21, 2023: 582 individual
entries, 23 relays, and 36 individual swimmer identities. There are **560 entries
eligible for the displayed record categories**. The total combines 134 direct
WENM entries, 90 reviewed 2013 HMS/WVM-12 entries, and 381 additional historical
entries from 13 meets with per-result subgroup evidence. Every batch passed
preview and application with zero errors; held or unreviewed archive rows were
not imported. Original VS and WENM result/evidence digests, the VS record board,
and the 80,540 youth swims and 723 youth profiles remained unchanged. See the
[source and coverage audit](masters/wenatchee-sources.md) for meet links and gaps.

The source is the rendered USMS results site, collected in a signed-in browser:

- Club results: `https://www.usms.org/results/meets/{meetId}/club/{code}`
  where `code` is `VS`, `WVM`, or `WENM`
- Swimmer results: `https://www.usms.org/results/individual-results?SwimmerID={id}`
- Individual result details: `https://www.usms.org/results/swim?s={id}`

This tooling does not assume a public USMS API. Collection uses visible browser
pages through the documented CUA browser tools. It does not call hidden endpoints,
read browser internals, or export credentials, cookies, or browser storage. The
local capture helper only receives a JSON snapshot through its form.

VS coverage checked on **December 8, 2026** (these counts do not describe
Wenatchee Valley Masters coverage):

| Captured scope | Count |
| --- | ---: |
| Meets with VS representation, 2024–2026 | 14 |
| Distinct USMS swimmer identities | 30 |
| Individual result entries | 346 |
| Relay entries | 22 |
| Total entries | 368 |
| Timed finishes eligible for records | 329 |
| NS / DQ / DNF / EXH entries retained | 31 / 3 / 2 / 3 |

Discovery checked the 30 identified swimmer profiles and five additional current
profiles without VS results. The checked regional 2022–2023 meet catalogs had no
VS entries. These checks describe the discovered USMS coverage; they cannot prove
that USMS has indexed every historical meet. The completed import contains all
368 discovered entries, and all 329 available result-detail pages were captured.
179 results have valid published splits. Seven inconsistent split series were
omitted from calculations and display, with their raw evidence retained.

The hosted import saved 368 entries with zero errors. Verification found 30
Masters profiles, 14 meets, 205 record cells, and evidence for every entry. The
existing 723 club profiles, 80,540 club swims, and 160 account athletes were
unchanged. No club/Masters identity links were guessed or automatically assigned.
The source coverage spans January 20, 2024 through June 21, 2026. Open-water
results and meets absent from USMS are outside this pool-results import.

## Capture visible pages

Use Node 24 and start a private, one-shot capture form:

```sh
masters_dir="${TMPDIR:-/tmp}/velocity-masters-2026-12-08"
mkdir -p "$masters_dir"
chmod 700 "$masters_dir"
npm run masters:capture -- --output "$masters_dir/source.json"
```

The command prints a unique loopback URL. Keep the process running until the form
has saved the snapshot. It binds to `127.0.0.1`, refuses to overwrite the destination,
writes mode `0600`, and stops after one successful save. Use a fresh output name
when adding detail captures.

In CUA, select the USMS tab using the documented tab-selection API, inspect the
rendered page, and read the current tool documentation before invoking its DOM
evaluation method. Wait until the expected meet/club heading and result tables
are visible: USMS loads asynchronously. Pace navigations about one second apart
and stop to inspect any access error rather than retrying aggressively. On a
loaded club page, use this **read-only evaluation**, substituting its exact
verified heading for the VS example below. `observedClubPath` is the
exact `/results/meets/{meetId}/club/{code}` link already observed in the browser.
The ordered swimmer-heading links must stay in the same order as the
individual tables; relay tables follow them. Do not include repeated profile links
from relay lineups in `links`.

```js
const capture = await tab.playwright.evaluate(() => {
  const visible = document.body.innerText.split("About USMS")[0];
  const start = visible.indexOf("Velocity Swimming");
  if (start < 0) throw new Error("The Velocity club heading is not loaded.");
  const heading = document.querySelector("h1");
  return {
    html: heading?.parentElement?.outerHTML ?? "",
    text: visible.slice(start),
    links: [...document.querySelectorAll("h2 a[href]")]
      .filter(a => a.getAttribute("href").includes("SwimmerID="))
      .map(a => ({ name: a.textContent.trim(), url: a.getAttribute("href") })),
    tables: [...document.querySelectorAll("table")]
      .map(table => ({ html: table.outerHTML })),
  };
});
clubCaptures.push({ url: observedClubPath, ...capture });
```

For each result detail link actually observed on those pages, navigate through
CUA, inspect the page, and evaluate:

```js
const detail = await tab.playwright.evaluate(() => ({
  tables: [...document.querySelectorAll("table")].map(table => table.outerHTML),
}));
resultDetails.push({ url: observedSwimPath, ...detail });
```

Assemble the returned values in the CUA session as plain data:

```js
const snapshot = {
  schemaVersion: 1,
  capturedAt: new Date().toISOString(),
  captures: clubCaptures,
  details: resultDetails,
};
```

Optional `profiles` or discovery notes may be retained in the snapshot for the
coverage audit. Navigate to the printed local capture form with CUA, then use its
documented UI actions:

```js
await captureTab.playwright.getByRole("textbox", { name: "Source JSON" })
  .fill(JSON.stringify(snapshot));
await captureTab.playwright.getByRole("button", { name: "Save capture" }).click();
```

Do not use evaluated JavaScript to make network
requests or submit forms. Follow CUA's normal tab-marking and completion rules.
If USMS changes its page structure, inspect the new DOM and update the extraction
before collecting; count validation must not be bypassed.

## Parse and inspect

```sh
npm run masters:import -- parse \
  --input "$masters_dir/source.json" --output "$masters_dir/packet.json"
npm run masters:import -- summary --input "$masters_dir/packet.json"
```

Parsing verifies the exact supported club page and matching name/code heading,
roster count, individual and relay
counts, stable swimmer IDs, supported source times, and distinct source occurrences.
When details are available, club and final time must agree with the club page.
Published DQ, NS, SCR, DNF, and EXH entries survive without a ranking time.
WVM/WENM imports require the matching source club heading and URL in their hashed
evidence. The original VS occurrence IDs and packets remain retry-compatible.
Packet summaries include counts by original club code for coverage review.

An individual row with USMS's separate **Split** badge is retained with
`split: true`, its own USMS result ID, and the original row HTML. It is not a
full-distance finish. Records and rankings exclude it before selecting winners,
consistent with `validPerformance`; the stored race marks it ineligible for
calculations. This differs from cumulative split arrays attached to a normal
finish. USMS allows properly approved initial splits to become official times,
but reviewing that eligibility needs a dedicated path; the badge alone is not
silently promoted to a full race. See the
[USMS Records and Tabulation policy](https://www.usms.org/-/media/usms/pdfs/guide%20to%20operations%20-%20gto/top%2010%20and%20rec%20and%20tab/rectab_policy.pdf).

## Reviewed historical subgroups

Keep the original national club-page capture unchanged. Prepare a private,
versioned review with the exact USMS meet ID, local meet dates/course, a review
timestamp, and a complete inventory of matched and held local result rows.
Each matched row needs a visual source review, original PDF URL and file SHA-256,
page/line, exact local club token, event heading, and surrounding row text.
The PDF file path is relative to the review file and its bytes are rehashed.

```sh
npm run masters:import -- parse-reviewed \
  --input "$masters_dir/source-historical.json" \
  --review "$masters_dir/historical-matches.json" \
  --output "$masters_dir/packet-historical.json"
```

The parser first validates all swimmers and rows on the complete HMS page, then
selects only reviewed occurrences. It requires a unique match in both the full
national capture and the complete local inventory (including held rows), using
kind, event, course, category, age group, time/status and exact swimmer name/age.
Name normalization only handles case, whitespace, periods and surname-first
ordering; it does not drop middle initials or infer identities. Relays require
all four ordered names, ages and categories. A published national team letter
must match; when unavailable, the evidence explicitly records that fact and
preserves the local letter without inventing a national one.

Historical captures can include empty or duplicate swimmer headings. Their
observed `athleteSections` retain the heading HTML and actual table indices, so
table ownership does not depend on heading order. Missing global swimmer IDs
may remain among excluded umbrella rows; every selected individual and relay
member must have an actual global USMS ID. Meet-specific swimmer IDs cannot
substitute for career identities.

The evidence parser accepts only the reviewed printed layouts: separate fields,
place-prefixed names, age plus club token, name plus age, and numbered relay legs.
Raw lines remain unchanged. Full stroke names and an explicit trailing `Mixed`
heat label normalize through a finite event grammar; the printed category still
determines gender. Incomplete held identities and unknown annotated times remain
possible collisions when their performance fields overlap a selected row.
Unresolved result mentions block the review, and annotated held rows cannot be
selected through that collision check.

The original national row/heading and local PDF evidence stay together in the
private source payload. The database rechecks the matching fields and preserves
owner-only authorization, transaction previews, stable USMS occurrence IDs,
duplicate retries and conflict rejection. Existing direct-club packets receive
no new canonical fields. The public record projection includes eligible reviewed
subgroups in Wenatchee and combined scopes without exposing review provenance.
Capture/selected/excluded/held counts describe this review only; excluded umbrella
rows and unresolved local rows do not establish an absence of Wenatchee swims.

Every entry retains a hashed private source payload with the original row HTML
and meet header. Individual entries also retain the original swimmer heading,
age/category text, and USMS profile link, including entries without a detail link.
Detail tables and cumulative splits are retained when captured. Raw source
evidence remains in `private.masters_result_sources`; public race projections do
not expose it or the importing account.

Multi-day meets use the meet start date only as a sorting value and carry
`datePrecision: "meet"` plus the full date range. Do not interpret it as the exact
day of a swim. Competition ages and groups come from USMS rather than an inferred
birthday. Individual groups begin at 18–24 and then use five-year bands; SCY relay
groups use the youngest swimmer, while meter relay groups use combined ages.

## Preview and apply

Use an authenticated session for the verified data owner. A private connection
file contains `API_URL`, `PUBLISHABLE_KEY`, and `OWNER_ACCESS_TOKEN`; never commit it.
The equivalent environment variables are `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, and `VELOCITY_OWNER_ACCESS_TOKEN`.

```sh
npm run masters:import -- preview \
  --input "$masters_dir/packet.json" --config "$masters_dir/connection.json" \
  --output "$masters_dir/preview.json"
npm run masters:import -- apply \
  --input "$masters_dir/packet.json" --config "$masters_dir/connection.json" \
  --output "$masters_dir/receipt.json"
```

Preview executes the same database validation inside a rolled-back transaction.
Inspect each batch's errors before applying. Apply persists accepted entries and
an outcome receipt, then stops with exit code 2 if a batch reports errors; earlier
accepted entries may already be committed. Retry the same packet after fixing an
external failure: identical occurrences are duplicates, while changed canonical
data for an existing occurrence is rejected without overwriting the original.
Enriched or corrected source data that changes canonical fields needs a reviewed
update path; it must not be disguised with a new result ID.

The CLI verifies evidence hashes, uses at most 50 rows per batch, and keeps the
request below the database size limit. `completed: true` means all requested
batches were processed without reported row errors. The summary's `results` count
is the packet size; sum each batch's `saved` and `duplicates` for persistence totals.

## SQL export

For an authorized database connection, export bounded SQL batches instead of
using an access token:

```sh
npm run masters:import -- sql \
  --input "$masters_dir/packet.json" --output "$masters_dir/sql-manifest.json" \
  --sql-dir "$masters_dir/sql" --owner-id VERIFIED_OWNER_UUID
```

The manifest lists each SQL file, hash, and row count. SQL uses the same protected
import function and sets the verified owner's identity inside each transaction;
it requires a trusted connection capable of setting the local role. Execute
files in manifest order, inspect the returned outcome of every batch, and retain
those receipts. Export completion means files were written, not that results were
imported. Payloads are hex-encoded to preserve exact JSON without SQL quoting hazards.

## Private artifacts and checks

Keep snapshots, packets, previews, SQL, receipts, and connection files in a private
directory such as gitignored `backups/imports/`. They are operational artifacts,
not fixtures or public application assets. Keep the original captures for audit;
never add real source snapshots or tokens to Git. Repository tests use synthetic
data only.

```sh
npm run test:masters:cli
npm run test:masters:database
npm run test:workshare:database
```

Database checks require the local Supabase stack. They test separate identities,
owner authorization, source privacy, duplicate/conflict handling, age groups,
outcomes, records, rankings, and independent Admin profile links.
They also verify WVM/WENM grouping, source-heading requirements, separate VS
winners, combined winners and ties, per-group update timestamps, and exclusion
of unsupported aliases.
