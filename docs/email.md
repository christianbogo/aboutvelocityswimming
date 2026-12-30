# Email

[Open Email](https://www.aboutvelocityswimming.com/tools/email) with the verified site owner account. Staff, coach and Workshare permissions do not give access. The editor and Codex share the same private drafts. Neither has Gmail access or a send action.

## Write and review a campaign

1. Give the campaign a name. Paste a list of bare email addresses, or paste rows from a spreadsheet. Each address in a plain list makes a separate draft. You can also start with no recipients.
2. In **Shared message**, enter From, optional Cc and Bcc, subject and body. Insert `{{firstName}}`, `{{name}}` or `{{note}}` where personal details belong. First name uses the first word of Name. Check greetings before copying.
3. Choose **Review drafts**. Expand a person's name to edit their name and note. Changes to other fields on **Draft** customize only that message. **Use shared** restores inheritance. Check **Needs info** for missing details, repeated recipients in a message or unresolved fields.
4. Copy From, To, Cc, Bcc, subject and body separately into the correct fields of your email app. Keep blind copies in Bcc. **Mark done** tracks your own review. Editing a completed message reopens it if its resolved content changes.

For example, paste this CSV into **Paste recipients**.

```csv
Name,To,Note
Alex Jones,alex@example.test,Please check in at 8 a.m.
Sam Rivera,sam@example.test,Your warm-up starts in lane 3.
```

A shared body of `Hi {{firstName}},` followed by `{{note}}` gives each person a different greeting and reminder.

- Tab-separated or CSV headers can include Name, To (or Email), From, Cc, Bcc, Subject, Body and Note. Only To is required. Without headers use Name, To and optionally Note.
- Omit Cc and Bcc columns to inherit shared lists. An empty cell in either column explicitly clears that list for that person. Use an explicit To header and semicolons within a cell for one message addressed to multiple people.
- A campaign holds up to 200 drafts and 3 MiB of stored content. Split unusually long campaigns into smaller groups.
- Wait for **Saved** before closing. Returning to the tab checks for newer versions. Use **Load latest** or the refresh button to see Codex edits. If another writer saved first, **Save as copy** keeps both versions. Loading the saved version discards the unsaved local edits.

## Connect Codex

The website works without a connection. In **Connect Codex**, create a 30-day key and save it in a password manager. Anyone with the key can read and edit all of your campaigns. Keep it out of chat, command history, screenshots, Git and shared files.

For the [Codex CLI](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), register the production server once.

```sh
codex mcp add velocity_email --url https://www.aboutvelocityswimming.com/api/mcp/email --bearer-token-env-var VELOCITY_EMAIL_TOKEN
```

On a Mac with zsh, start each CLI session using the command below. Paste the key only at the hidden prompt. The variable is scoped to that launch.

```zsh
(read -rs 'key?Paste Email key and press Return: ' && echo && VELOCITY_EMAIL_TOKEN="$key" codex)
```

If you already configured a different credential helper, keep that configuration. For another local launcher, provide `VELOCITY_EMAIL_TOKEN` through its secret manager. Website sign-out leaves the independent key active until expiration. **Revoke key** disables it immediately. **Replace key** invalidates the old key and shows a new one once. Remove the CLI registration with `codex mcp remove velocity_email`.

Try asking Codex in plain English.

> Use Velocity Email to create a campaign from this list of 100 recipients. Keep each person's reminder in their note. Use the shared subject “Saturday practice” and greet them by first name. Flag anything missing and leave everything for my review.

> Shorten the shared paragraph to two sentences. Keep the names, times, addresses and customized messages unchanged. Show me the first and last draft.

The connection only knows the facts and addresses you supply in the drafts or the conversation. Check AI edits before copying.

## Storage and verification

- The browser uses the owner session at `/api/email` and manages its single credential at `/api/email/connection`. Supabase verifies the current owner and live session. The private tables have row-level security enabled and no direct client grants.
- Streamable HTTP at `/api/mcp/email` requires a separate bearer key. Only its digest is stored. The four MCP tools are `list_email_campaigns`, `get_email_campaign`, `create_email_campaign` and `update_email_campaign`. Read up to 25 drafts per page using `nextOffset`. Updates require the latest revision, identify individual edits by draft ID and accept `null` to restore a shared field. The key cannot remove drafts, mark them done or issue other keys.
- Run `npm run test:swim-resources` for parsing, campaign, API and navigation coverage. `npm run test:email:database` uses a temporary database inside a local Supabase stack, or an isolated PostgreSQL cluster with `VELOCITY_TEST_PG_BIN` set. `npm run test:email:browser` needs Playwright Chromium and WebKit. It uses loopback fixtures, real Next routes and the MCP client SDK, with synthetic recipients and no hosted credentials.
