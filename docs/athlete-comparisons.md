# Nemeses

An athlete's Highlights page shows up to five swimmers with comparable performances in their strongest events. The site's published archive contains Velocity results from current and former swimmers. All years are eligible. A swimmer from 2005 can appear beside a swimmer from 2026 without a shared meet.

## Selecting the events

1. Take the athlete's fastest eligible career swim in each event/course. A tied best uses the most recent date, then the result ID. The Highlights course selector applies. All courses treats SCY, LCM and SCM as distinct performances. The best-times date filter has no effect.
2. Sort these bests by the highest USA Swimming age-group motivational tier achieved on the swim date (B through AAAA), then by the percentage under that cut. Standards use the recorded gender, age, event and course for that swim.
3. Break ties, including events with no achieved standard, by standing among all published athletes in that event, course, gender and age group. Sort by (1 + number faster) / (1 + number in group), lowest first. This gives first of 100 more weight than first of two. Remaining ties use distance, event code and course.
4. Keep up to three event/course pairs. The card lists the actual selections. Historical peer standing can break ties differently from the team rank shown on the Highlights event cards.

Only eligible individual times from public athletes and visible teams enter the calculation. DQs, other non-finishes, ordinary relay legs, splits, 25-distance events, future swims, flagged results and swims from flagged parent relays are excluded. Eligible relay leadoffs can supply an individual best. Age and gender come from published swims. For swimmers with F and X records, only F-coded swims count. For swimmers with M and X records, only M-coded swims count. Swimmers with only X records can match each other. An athlete with both F and M records is excluded until the conflicting records are reconciled.

## Ranking the rivals

For each selected event, compare the target time with every other athlete's fastest eligible swim in the same event, course, gender and age group at the swim. A former swimmer's 13–14 time can match even if their last result was at 18. There is no meet requirement, shortlist, or maximum time gap.

The percentage gap is the absolute time difference divided by the selected athlete's time, multiplied by 100. Each matched event earns **100 / (1 + percentage gap / 5)** points. An exact match earns 100, a 5% gap earns 50, and a 10% gap earns about 33. A missing event earns zero. Average over the number of selected events, including missing events in the denominator. A swimmer with one exact match out of three earns 33.3, while a swimmer within 2% in all three earns at least 71.4. If the selected athlete only has two eligible events, those two make up the entire score.

Include anyone with at least one matching event. Sort by unrounded score, then more shared events, smaller mean gap over shared events, and athlete ID. Show five or fewer and round the displayed score to one decimal. The closest best is the shared event with the smallest percentage gap. Rankings are specific to the selected swimmer because both event selection and percentage gaps depend on that swimmer.

## Refresh and verification

Supabase builds version 2 snapshots for SCY, LCM, SCM and All in the background. The comparison endpoint reads the saved result. An invalid or incomplete snapshot shows as pending while the database worker processes its queue. The client loads the section independently of the rest of Highlights.

Apply the historical Nemeses migration before releasing the frontend. It queues the archive backfill. The existing database cron runs `private.refresh_athlete_comparisons(25)` every minute. To inspect progress, count rows in `private.athlete_comparison_dirty` (athletes awaiting indexed bests) and `private.athlete_comparison_jobs` (athletes awaiting ranked snapshots).

Run `npm run test:comparisons:database` against a local Supabase test container for rollback-only ranking and publication fixtures. Run `npm run test:comparisons:browser` against the local fixture frontend for the Highlights interaction checks.
