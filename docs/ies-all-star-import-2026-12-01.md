# IES All Star results import — December 1, 2026

Added **360 results for 45 verified Velocity athletes across 12 meets** to the
live database: **341 timed swims, 4 disqualifications, and 15 no-shows**. All 360
have public swim and Times projections, explicit source-reported ages, and source
provenance. Non-timed outcomes are excluded from rankings. No athlete profiles
were created for the representative imports.

| Meet | Added results | Timed swims |
| --- | ---: | ---: |
| 2013 Western Zone Age Group Championships | 60 | 60 |
| 2015 Western Zone Age Group Championships | 27 | 26 |
| 2016 Western Zone Age Group Championships | 7 | 6 |
| 2018 Western Zone Age Group Championships | 7 | 7 |
| 2018 Western Zone Senior Championships | 42 | 41 |
| 2019 Western Zone Senior Championships | 23 | 16 |
| 2021 Western Zone Senior Championships | 33 | 32 |
| 2023 Western Zone Senior Championships | 48 | 44 |
| 2024 Western Zone Senior Championships | 13 | 13 |
| 2025 Western Zone Age Group Championships | 13 | 13 |
| 2025 Western Zone Senior Championships | 6 | 6 |
| 2026 Western Zone Senior Championships | 81 | 77 |
| **Total** | **360** | **341** |

The 13 additions from last year's age-group Long Course Zones meet are Henry
McLaren (5), Noah Ribellia (3), and Ole Stiles (5).

## Source review and reconciliation

Official meet exports were acquired from surviving host and LSC archives,
including [Montana's historical results](https://www.gomotionapp.com/team/mtms/page/events/past-meet-results),
[Pacific Swimming's results archive](https://www.pacswim.org/swim-meet-results),
and [Clovis's 2026 Senior Zones results](https://www.gomotionapp.com/team/clov/page/news/427292/2026-western-zone-senior-champs---results-updated-85).
Original files, URLs, SHA-256 checksums, source positions, and import receipts
are retained privately. The public URL/checksum catalog is
`scripts/results/sources.json`.

The [official 2015 results PDF](https://www.gomotionapp.com/utlsczone/__doc__/2015%20wz%20ag%20champs%20results.pdf)
was reviewed alongside the
[meet schedule](https://www.gomotionapp.com/wzone/__eventform__/571077_2015%20WZ%20AG%20Champ%20Meet%20Announcement.pdf).
Its 72 reviewed results for 10 established Velocity athletes produced 27
additions, 32 corrections from final to preliminary, and 13 unchanged matches.
The corrections preserved existing times and source identities. Inserts and
round corrections used the existing audited writer with snapshot, duplicate,
and source-fact guards.

Three historical source-identity aliases were reconciled using matching official
exports and existing Velocity evidence. Names alone were not accepted as proof.
The original IES affiliation remains in source provenance. Relays and unverified
representative identities were excluded.

A paired-file parser defect dropped explicit CL2 ages when HY3 was the primary
source. It is fixed, and 317 newly imported rows were enriched from their exact
source records. All 360 additions now have source-reported ages; birthdays were
not inferred or exposed. A second parser fix accepts a HY3 final-total-only row
when its CL2 companion has no splits, without inventing split data.

## Official-export corrections and coverage

The owner approved using the official exports for both 2018 time conflicts.
Both preliminary records were corrected in place, retaining their original
identities and provenance and attaching the official paired-file evidence:

| Athlete / event | Race date | Corrected official time | Previous database time |
| --- | --- | --- | --- |
| Simon Madson, 100 breaststroke preliminary | 2018-08-04 | 1:15.35 | 1:15.41 |
| Brooklyn Dressel, 50 freestyle preliminary | 2018-08-11 | 28.48 | 27.92 |

Simon's official 50-meter splits are 34.46 and 40.89. Brooklyn's separately
verified 27.92 final was preserved. These are two corrections to existing rows,
so the 360-result addition count is unchanged. Snapshot and version guards,
owning validators, and post-save checks passed for both corrections.

Existing duplicates were skipped. Seven Jackson Butterfield results were already
present with matching performances; differences in split detail were left for
separate reconciliation.

This is not a claim of complete historical IES coverage. Structured files were
not found in the searched public archives for age-group Zones in 2012, 2014, and
2017, or long-course Senior Zones in 2012, 2013, 2015, 2017, and 2022. The 2015
age-group meet was handled through its official PDF. Searches also included
other representative-meet exports; these did not yield further verified missing
Velocity results in the acquired files.

No additional access was needed for this import. Official HY3/CL2/SD3 exports,
meet-result ZIPs, or authorized GoMotion/SWIMS exports would help cover the
remaining years and resolve conflicting source facts.

## Repeatable tooling and validation

See [the import CLI guide](result-import-cli.md). The CLI catalogs and caches
downloads, parses once, filters source teams, accepts exact canonical meet maps,
previews through the real database writer with rollback, writes bounded batches,
and checkpoints receipts. Terminal output contains compact counts; detailed
source evidence stays in private files. Replays use database duplicate checks.

Migration `20261201181841_representative_meet_imports.sql` is applied to the live
database; release verification confirmed all four function definitions match
the migration. Representative imports require an explicit option and a verified
existing Velocity athlete. The CLI and API/parser changes are included in this
release. No additional schema migration is needed for the two time corrections.

Validation passed: the full unit/regression suite (including 584 swim-resource
tests and 10 CLI tests), secret scanning, lint, TypeScript, production build,
and all 64 database integration tests on an isolated synthetic stack. A fresh
official 2025 archive download also
passed its checksum check. Live verification found 360 canonical/public/Times
rows, no missing ages, no non-timed ranking entries, 32 corrected preliminaries,
and no pending team-record refreshes. The canonical swim count is 79,988.

An independent read-only audit also matched public/Times facts for all 360
additions and 32 corrections. All 5,133 personal-best rows across the 17 affected
events match the current eligibility, tie-breaking, and ranking rules; 88 of the
imported swims are selected as personal bests. All 3,300 team-record holder rows
match the database's current record-winner calculation.

Private source files and detailed receipts are archived at
`/Users/christianbogo/Documents/Velocity Archive/2026-12-01-ies-all-stars`.
They include membership identity evidence and must not be committed or published.
