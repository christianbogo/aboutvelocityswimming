# Time standards

Browse **More → Standards** at `/standards` on the main website, without signing in. The page uses the site’s Schedule styling while retaining the boxed Standard, Course, Gender, Age group, and Tier controls. Filter selections stay in the URL for bookmarks and sharing; former Tools standards links redirect to the public page.

In **Admin → Settings → Time standards**, use each **Show on website** switch to choose which editions appear in that public picker. Changes save immediately and are shared across visitors. Existing editions and newly added editions are shown unless explicitly hidden. Hidden editions stay available in Data, rankings, and coach calculations. Shared URLs cannot select a hidden edition; the picker falls back to a displayed edition. If all editions are hidden, the public page shows an empty state.

Visibility is stored separately in `standards_public_visibility`, with public reads and writes restricted to verified Admin staff. Apply `20261210204714_standards_public_visibility.sql` before releasing the UI. The public picker waits for visibility settings and shows a retryable error if they cannot load, rather than exposing editions that may be hidden. Verify permissions with `npm run test:standards:database` against local Supabase, and interactions with `node scripts/standards/settings-browser-check.mjs` against its isolated local preview.

Open Data → Standards to create or edit an edition. Enter its name, governing body, season, effective and expiration dates, and official source URL. Add cuts by course, category, age group, event, and tier. Save writes the complete edition atomically and refreshes the standard-cut projection.

All times must be positive integer milliseconds derived from an exact displayed time. Courses and events must agree; dates must be chronological; duplicate tiers are rejected. A stale version cannot overwrite another edit. No PDF extraction or prepared-import service remains. Keep original reference documents in the private archive outside the checkout.

The public Standards view preserves every canonical edition, including historical and future sets. It never converts or invents a cut. Check the printed source carefully before saving.

Validation: `npm run test:swim-resources`, `npm run test:data:database`, and `npm run test:data:browser`.
