import type { WorkshareAccount } from "@/features/workshare/lib/accounts";
import {
  AccountValidationError,
  parseAccountWrite,
} from "@/features/workshare/lib/accounts-validation";
import { fixedGroupNames } from "@/features/workshare/lib/athletes";
import type {
  Decision,
  RegistrationChange,
  RegistrationFile,
  RegistrationReview,
  RegistrationRow,
} from "@/features/workshare/lib/registration";
import { planRegistration } from "@/features/workshare/lib/registration-plan";
import {
  readWorkshareBody,
  withWorkshareStaff,
  workshareDatabaseError,
  workshareResponse,
} from "@/features/workshare/lib/server-api";
import type { Json } from "@/lib/supabase/database.types";
import type { serverClient } from "@/lib/supabase/server";

type StaffClient = Awaited<ReturnType<typeof serverClient>>;
interface State {
  revision: string | null;
  source: RegistrationFile | null;
  decisions: Record<string, { status: Decision; change: RegistrationChange }>;
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function bounded(value: unknown, max: number): value is string {
  return (
    typeof value === "string" && value.length <= max && value.trim() === value
  );
}
function email(value: unknown): value is string {
  return (
    bounded(value, 254) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) &&
    value === value.toLowerCase()
  );
}
function parseSource(source: unknown): RegistrationFile {
  if (
    !object(source) ||
    !bounded(source.filename, 255) ||
    !source.filename ||
    !Array.isArray(source.rows) ||
    !source.rows.length ||
    source.rows.length > 5000
  )
    throw new AccountValidationError("Choose an export with 1 to 5,000 rows.");
  const rows = source.rows.map((r: unknown): RegistrationRow => {
    if (
      !object(r) ||
      typeof r.row !== "number" ||
      !Number.isSafeInteger(r.row) ||
      r.row < 1 ||
      !bounded(r.accountName, 200) ||
      !r.accountName ||
      !bounded(r.athleteName, 200) ||
      !email(r.primaryEmail) ||
      !Array.isArray(r.emails) ||
      r.emails.length > 5 ||
      !r.emails.every(email) ||
      !r.emails.includes(r.primaryEmail) ||
      typeof r.accountArchived !== "boolean" ||
      typeof r.athleteArchived !== "boolean" ||
      !bounded(r.group, 100) ||
      !["", ...fixedGroupNames].includes(r.group)
    )
      throw new AccountValidationError("Invalid registration row.");
    return {
      row: r.row,
      accountName: r.accountName,
      athleteName: r.athleteName,
      primaryEmail: r.primaryEmail,
      emails: r.emails,
      accountArchived: r.accountArchived,
      athleteArchived: r.athleteArchived,
      group: r.group,
    };
  });
  return { filename: source.filename, rows };
}

async function load(client: StaffClient) {
  const [review, roster] = await Promise.all([
    client.rpc("read_workshare_registration"),
    client.rpc("list_workshare_accounts"),
  ]);
  if (review.error?.code === "PGRST202") {
    return { error: workshareResponse({ error: "Registration review needs the latest registration database migration." }, 503) };
  }
  const error = review.error ?? roster.error;
  if (error) return { error: workshareDatabaseError(error) };
  const state = review.data as unknown as State;
  const accounts = roster.data as unknown as WorkshareAccount[];
  const allChanges = state.source
    ? planRegistration(state.source.rows, accounts)
    : [];
  const decisions = Object.values(state.decisions);
  const alwaysDeclinedKeys = new Set(
    decisions
      .filter((d) => d.status === "always_declined")
      .flatMap((d) => d.change.ruleKeys ?? [d.change.key]),
  );
  const plan =
    state.source && alwaysDeclinedKeys.size
      ? planRegistration(state.source.rows, accounts, alwaysDeclinedKeys)
      : allChanges;
  const changesByRule = new Map(
    allChanges.flatMap((p) =>
      (p.change.ruleKeys ?? []).map((key) => [key, p.change] as const),
    ),
  );
  const changes = new Map(plan.map((p) => [p.change.key, p.change]));
  const deferred = (statuses: Decision[]) =>
    decisions
      .filter((d) => statuses.includes(d.status))
      .map((d) => {
        if (d.status === "always_declined") {
          const match = (d.change.ruleKeys ?? [d.change.key])
            .map((key) => changesByRule.get(key))
            .find((change) => !!change);
          return {
            ...d.change,
            rows: match?.rows ?? d.change.rows,
            decision: d.status,
            current: !!match,
          };
        }
        return {
          ...(changes.get(d.change.key) ?? d.change),
          decision: d.status,
          current: changes.has(d.change.key),
        };
      });
  const view: RegistrationReview = {
    revision: state.revision,
    filename: state.source?.filename ?? "",
    rowCount: state.source?.rows.length ?? 0,
    accountCount: new Set(state.source?.rows.map((r) => r.primaryEmail)).size,
    pending: plan
      .filter((p) => !state.decisions[p.change.key])
      .map((p) => p.change),
    archived: deferred(["archived"]),
    declined: deferred(["declined", "always_declined"]),
  };
  return { state, accounts, plan, view };
}
export async function GET(request: Request) {
  return withWorkshareStaff(request, false, async (client) => {
    const result = await load(client);
    return result.error ?? workshareResponse({ data: result.view });
  });
}
export async function POST(request: Request) {
  return withWorkshareStaff(request, true, async (client) => {
    const input = await readWorkshareBody(request);
    if (!object(input))
      throw new AccountValidationError("Choose a registration review action.");
    const result = await load(client);
    if (result.error) return result.error;
    const { state, accounts, plan } = result;
    if (input.revision !== state.revision)
      return workshareResponse(
        { error: "A newer export is available. Refresh the review." },
        409,
      );
    const { action } = input;
    let command: Record<string, unknown>;
    if (action === "upload") {
      command = {
        action,
        revision: state.revision,
        source: parseSource(input.source),
      };
    } else {
      if (typeof input.key !== "string" || !/^[0-9a-f]{64}$/.test(input.key))
        throw new AccountValidationError("Invalid change.");
      const previous = state.decisions[input.key]?.status ?? null;
      if (input.expected !== previous)
        return workshareResponse(
          { error: "This decision changed. Refresh the review." },
          409,
        );
      const item = plan.find((p) => p.change.key === input.key);
      command = {
        action,
        key: input.key,
        revision: state.revision,
        expected: previous,
        expectedDecisions: state.decisions,
      };
      if (action === "restore" || action === "resolve") {
        if (
          !previous ||
          (action === "resolve" && (previous !== "archived" || item))
        )
          return workshareResponse(
            {
              error:
                "This item still differs from the export. Restore it to review or decline it.",
            },
            409,
          );
      } else if (action === "always_declined") {
        // Older saved decisions have no field rules. Upgrade from the live
        // proposal when possible; modern snapshots retain their exact rules.
        const change = item?.change ?? state.decisions[input.key]?.change;
        if (change?.manual)
          throw new AccountValidationError(
            "Resolve the account or athlete match before using Always decline.",
          );
        if (previous === "always_declined" || !change?.ruleKeys?.length)
          return workshareResponse(
            { error: "Refresh the review and choose a current change to always decline." },
            409,
          );
        command.change = change;
      } else {
        if (!item || previous)
          return workshareResponse(
            {
              error:
                "The roster or review changed. Refresh to see the latest differences.",
            },
            409,
          );
        if (action === "approve" && item.save) {
          const { id, updatedAt, fullName, emails, athletes, isArchived } =
            item.save;
          command.save = parseAccountWrite(
            {
              ...(id ? { id, updatedAt } : {}),
              fullName,
              emails,
              athletes,
              isArchived,
            },
            id ? "update" : "create",
          );
          command.versions = Object.fromEntries(
            accounts.map((a) => [a.id!, a.updatedAt]),
          );
        } else if (action === "archived" || action === "declined") {
          command.change = item.change;
        } else
          throw new AccountValidationError("This item needs manual review.");
      }
    }
    const { error } = await client.rpc("review_workshare_registration", {
      input: command as Json,
    });
    return error
      ? workshareDatabaseError(error)
      : workshareResponse({ data: true });
  });
}
