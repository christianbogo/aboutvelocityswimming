<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Coach meet reports

When adding or revising a Coach meet tab from an announcement, follow
[docs/coach-meets.md](docs/coach-meets.md). Use `npm run coach:meet -- validate`
and the reviewed JSON import tooling. Keep rules in the registry and calculate
athlete qualification from live results; never hardcode athlete lists or counts.

## Results and public records

- For meet files, use the [results import guide](docs/result-import-cli.md). Follow [Masters data](docs/masters-data.md) for historical affiliations and subgroup evidence. Keep source links, checksums and row references with the private import materials. Report gaps by meet, date range or event.
- Check the canonical meet and swimmer identity before applying changes. A name alone cannot establish a match. Hold disputed rows for review and preview the resolved packet again. Keep downloads, receipts and athlete identifiers out of Git and chat.
- Separate acquisition, preview, approval and publication. The [Data editor](docs/data-management.md) saves immediately. Only apply the authorized rows to the verified target. Check individual receipt outcomes even when a batch completed. Verify affected records and [public views](docs/public-records.md) separately.
- For import changes, use `npm run test:results:cli` or `npm run test:masters:cli`. See [verification](docs/verification.md) for seeded local database and browser checks.
