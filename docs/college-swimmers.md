# College swimmers

The [College directory](../src/app/tools/(collection)/college/page.tsx) at `/tools/college` is available to verified accounts. It uses a [reviewed list](../src/data/college-swimmers.ts) and makes no live requests to college sites or SwimCloud. School names link to the swimmer’s college roster, meet coverage or SwimCloud profile. Select a swim count to see the available results, filter by event or choose **Bests only**. Each result links to its source.

## Coverage on December 14, 2026

This is a partial directory. The review started with the [Velocity all-season roster](https://www.swimcloud.com/team/10002750/roster/), Velocity’s published results and [Inland Empire Swimming](https://www.gomotionapp.com/team/wzielsc/page/athletes/ies-college-swimmers). Meet results and college biographies were used to check participation. Swimmers who only announced a commitment or only represented a predecessor club were left out. College club teams are labeled separately.

The directory has 47 swimmers at 39 schools. The [reviewed results](../src/data/college-results.json) cover 1,019 individual short course yards swims by 46 swimmers at 34 schools from 2010 through 2026. Sources include college athletics results, championship reports and individual SwimCloud event results. Some seasons, schools and events are missing. The fastest time shown is the best in this collection. The archive does not sync automatically.

- Alex Baker appears as AB Baker on [SwimCloud](https://www.swimcloud.com/swimmer/293454/) and as Alex on [Pacific Lutheran’s roster](https://golutes.com/sports/mens-swimming-and-diving/roster/alex-baker/1602). His Velocity athlete ID remains unresolved.
- [Connor Osterlund](https://golutes.com/sports/mens-swimming-and-diving/roster/connor-osterlund/1592) has published Velocity results and appears in [Velocity’s newsletter](https://www.gomotionapp.com/ievs/UserFiles/File/Newsletters/FEBRUARY%20NEWSLETTER%2012.pdf?team=ievs#page=2). His SwimCloud ID remains unresolved.
- [Audrey Parrish](https://www.swimcloud.com/swimmer/334297/) is listed as [Audrey Hyde](https://utahtechtrailblazers.com/sports/womens-swimming-and-diving/roster/audrey-hyde/7292) by Utah Tech. The Dixie State and Utah Tech names refer to one school.

## Updating the directory

1. Confirm Velocity participation and match the public athlete record using race history and club affiliation. Store the public athlete ID when known. Leave uncertain matches unlinked.
2. Verify that the swimmer competed for each school. Add a source link per team, set `club: true` for a campus club, and list schools in competition order. Keep a single entry per swimmer in last-name order. Use `alias` for alternate names.
3. Run `npm run test:swim-resources -- college-page tool-pages tools-access`. Check the linked sources manually when updating entries.

## Include College

The switch starts off and shares a browser preference across My Times, Rankings and [Records](public-records.md). The database retains its existing club results. The server combines a separate college dataset with public, unflagged club results on opted-in reads. A change to the dataset or swimmer list changes the server cache version. The preference travels with the browser, so sharing a link leaves the recipient’s setting intact.

- Rankings select the fastest eligible swim per athlete for Bests. Performances keeps separate rounds. Ranks and ties are calculated across both sources before athlete search and pagination. Recent orders all eligible swims by date.
- My Times includes college swims in Highlights, Bests Grid, Swim History and Race View. A best with an observed age is ranked against each peer’s fastest eligible swim in that age group. Comparisons, Meet Analysis, relays, Coach reports and Masters retain their existing sources.
- The public record board can compare individual college swims against the published club winners. Age-group records use only reported ages. Swims with missing or conflicting ages can appear in unfiltered results and Open, without an age-group rank. Open records do not count toward Hall of Fame totals.
- A range denotes a multi-day meet where the exact swim day is unavailable. Ordering and date filters use the meet start in those cases. Recorded exhibition swims are included when the results identify a valid individual finish. Campus club swims retain the club label and have unknown official status.

## Reviewing another result

1. Match the swimmer to a public Velocity athlete and an existing school in the directory. Confirm the represented school, individual event, course, round, meet dates and result in the original report. Leave out unattached swims, relay legs, splits, disqualifications, scratches, seeds and conflicting identities. Check a championship’s complete results against the separate session reports and the public club archive.
2. Add the meet, ISO date, optional inclusive end date and HTTPS source to `college-results.json`. Group swims from the same source and date together. Use the directory name and school key, the observed gender, an event code such as `100_FR`, integer milliseconds, and a round of `P`, `F`, `TT` or an empty string for unknown. Store the PDF page when available. Use `null` for missing page numbers and unverified ages. School year is not age evidence. All rows in this file are SCY. Extend the loader, identifiers, filters and College display before adding another course.
3. Run `npm run test:swim-resources -- college times-server times-pages public-records` and check the source link, school, filters and opt-in behavior. Correct or remove a disputed row in the reviewed file and rebuild. College rows have no club database moderation ID.
