# Repeatable meet-result imports

Use `npm run results:import -- --help` to see the commands. The CLI uses the same
HY3/CL2/SD3/ZIP parser and row validation as Data. It produces private JSON packets
and receipts, and prints only counts to the terminal. Do not commit downloaded
exports, packets, credentials, or receipts: exports can contain birthdays and
membership identities. Generated files use mode `0600`; new directories use `0700`.

## Acquire and parse once

The checked-in `scripts/results/sources.json` catalog contains public source
URLs, IDs, dates, kinds, and download checksums, with no athlete records. It is a
verified starting inventory, not a claim that every historical meet is covered.
List IDs and fetch a selection without reopening all source pages:

```sh
npm run results:import -- sources --kind zones
npm run results:import -- fetch --id zones-2025 \
  --output-dir /private/tmp/velocity-results/downloads \
  --output /private/tmp/velocity-results/downloads.json
npm run results:import -- parse \
  --input /private/tmp/velocity-results/downloads.json --id zones-2025 \
  --team IE:IE --team IE:IES --team IE:IEAS --individual-only \
  --output /private/tmp/velocity-results/packet.json
```

`--id` and `--kind` can be repeated; together they intersect. To add a newly found
source, use a separate public catalog with `id`, `kind`, `startsOn`, `endsOn`, and
`url`, plus `sha256` if already known, and pass it using `--input`. Fetch computes
and records missing checksums. Downloads require HTTPS, follow at most five HTTPS
redirects, and are bounded to 20 MB per file and 100 MB per selection. Existing
files with verified catalog checksums are reused. Different contents never
overwrite an existing file; review the revised source and choose a separate
directory. Fetch receipts are checkpointed and must use a new output filename
when retrying; the downloaded files themselves can be reused.

Fetch does not extract archives. The 2016 Senior Zones Pacific Swimming download
is an outer wrapper containing result ZIPs: inspect its directory and extract
only the required nested result archives into a private directory before using
`parse --file` with the original public URL. The shared parser intentionally
does not recursively unpack arbitrary archives.

Prefer original meet-result exports from the meet host or LSC. Save their public
download URLs as provenance, and provide paired HY3 and CL2 files together when
available. A ZIP containing both is sufficient. The parser verifies ZIP integrity,
HY3 checksums, paired facts, and source precision. It does not invent relay
lead-offs or missing split distances.

```sh
npm run results:import -- parse \
  --file /private/tmp/velocity-results/zones.zip \
  --source-url https://official.example/meet-results.zip \
  --team IE:IE --team IE:IES --team IE:IEAS --individual-only \
  --output /private/tmp/velocity-results/packet.json
```

Repeat `--file` for companion files and supply one `--source-url` per file in the
same order. Omit `--team` to retain all parsed teams; the database still enforces
its own club scope. These filters select source rows only and never establish
athlete identity. IES representative imports require the explicit option below
and an existing, verified Velocity athlete match in the database.

The packet records source URLs, full-file SHA-256 hashes, source row positions,
parser fingerprint, excluded-row counts, and parser issues. Each retained row
carries its download URL into the database audit and result provenance. A repeat
parse with unchanged files and options reuses the packet. If files, parser, or
options change, choose a new output filename. Database preview is always fresh.

The parser accepts at most 20 files totaling 20 MB per call; ZIP expansion is
bounded to 250 entries and 100 MB. Use separate packets for separate meets when
reviewing a long history. Full parser issues remain in the packet even when rows
are filtered, so filtering does not hide incomplete source coverage.

## Preview, resolve, then apply

Check for the existing canonical meet first. If its stored title differs from
the source header, provide a JSON map using the exact packet key
`"Meet name|YYYY-MM-DD": "existing_meet_id"`. A map can include every meet in a
packet; unknown keys and invalid IDs are rejected. Without a map the database
matches by meet name and start date, and may create a new meet.

For direct API calls, use `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and
`VELOCITY_OWNER_ACCESS_TOKEN`, or a private `--config` file containing `API_URL`,
`PUBLISHABLE_KEY`, and `OWNER_ACCESS_TOKEN`. The token must belong to the verified
data owner. A service-role key does not replace owner authentication.

```sh
npm run results:import -- preview \
  --input /private/tmp/velocity-results/packet.json \
  --meet-map /private/tmp/velocity-results/meet-map.json \
  --include-representative-teams \
  --output /private/tmp/velocity-results/preview.json

npm run results:import -- apply \
  --input /private/tmp/velocity-results/packet.json \
  --meet-map /private/tmp/velocity-results/meet-map.json \
  --include-representative-teams \
  --output /private/tmp/velocity-results/receipt.json
```

Preview uses the same database writer in a rolled-back transaction and returns
`planned`, `duplicate`, `skipped`, and `error` outcomes. The CLI first probes with
zero rows, so an older database that ignores the preview flag cannot receive
performance rows accidentally. Resolve identity, meet, or source conflicts using
verified evidence, then preview again. Names alone are not identity proof.

`--include-historical-cuda` is a separate explicit choice. Representative imports
retain their original affiliation and do not import the entire IES roster.
Original relay totals do not become individual swims.

Apply writes batches of at most 50 rows, grouped by meet and event, bounded below
the API payload limit. Every completed batch is saved immediately to the receipt.
Database duplicate checks make replay safe after an interruption. A receipt with
`completed: true` can still contain per-row errors: exit status `2` means rows need
attention. Conflicting results never overwrite existing performances. Inspect
the receipt's outcomes and source positions rather than dumping whole meet files
into a chat.

## Use an existing database tool without another credential

An authorized database connection, including the connected Supabase SQL tool,
can execute prepared SQL instead of obtaining a browser access token:

```sh
npm run results:import -- sql \
  --input /private/tmp/velocity-results/packet.json \
  --meet-map /private/tmp/velocity-results/meet-map.json \
  --include-representative-teams --dry-run \
  --owner-id VERIFIED_OWNER_UUID \
  --sql-dir /private/tmp/velocity-results/preview-sql \
  --output /private/tmp/velocity-results/preview-manifest.json
```

This only prepares private files. Execute each manifest entry separately and
retain its returned receipt privately. The UUID must be the verified owner from
the target project's `auth.users`; each transaction assumes the authenticated
role and sets that identity locally. The existing owner check still applies.
Preview SQL always ends in `ROLLBACK`, in addition to requesting database dry run.
After reviewing the preview, generate a separate SQL directory without
`--dry-run` to apply the same packet. Those transactions end in `COMMIT`.

Use `summary --input /private/tmp/velocity-results/receipt.json` for compact counts.
Detailed meet, team, and athlete grouping remains in the private JSON summary.
The CLI does not deploy the website, schedule future imports, or claim coverage
for meets whose files were unavailable. After applying, verify canonical records,
public projections, bests, and record-refresh state for the imported IDs.

Focused checks: `npm run test:results:cli`; shared parser checks:
`npm run test:swim-resources -- tests/swim-resources/direct-file-parser.test.ts`.
