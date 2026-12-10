import { createHash } from "node:crypto";
import {
  emptyAccount,
  type WorkshareAccount,
  type RosterAthlete,
} from "./accounts";
import type {
  PlannedChange,
  RegistrationChange,
  RegistrationRow,
} from "./registration";

const norm = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const status = (archived: boolean) => (archived ? "Archived" : "Active");
const field = (label: string, before: string, after: string) => ({
  label,
  before,
  after,
});
const group = (value: string) => value || "Unassigned";
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
function athleteFrom(row: RegistrationRow): RosterAthlete {
  return {
    fullName: row.athleteName,
    trainingGroup: row.athleteArchived ? "" : row.group,
    isArchived: row.athleteArchived,
    timesAthleteId: null,
  };
}
function describe(athlete: RosterAthlete) {
  return `${athlete.fullName} · ${group(athlete.trainingGroup)} · ${status(athlete.isArchived)}`;
}

export function planRegistration(
  rows: RegistrationRow[],
  accounts: WorkshareAccount[],
  alwaysDeclinedKeys: ReadonlySet<string> = new Set(),
) {
  // Field rules use roster IDs and exact values, independent of export contacts,
  // row positions, or other changes bundled into the same review item.
  function reviewFields(
    identity: string[],
    fields: RegistrationChange["fields"],
  ) {
    const proposals = fields
      .filter((f) => f.before !== f.after)
      .map((f) => ({
        field: f,
        key: hash(["registration-field-v1", identity, f]),
      }))
      .filter((f) => !alwaysDeclinedKeys.has(f.key));
    return {
      fields: proposals.map((p) => p.field),
      ruleKeys: proposals.map((p) => p.key),
    };
  }
  const families = new Map<string, RegistrationRow[]>();
  const contactOwners = new Map<string, Set<string>>();
  const sourceNames = new Map<string, Set<string>>();
  for (const row of rows) {
    const family = families.get(row.primaryEmail) ?? [];
    family.push(row);
    families.set(row.primaryEmail, family);
    for (const email of row.emails) {
      const owners = contactOwners.get(email) ?? new Set();
      owners.add(row.primaryEmail);
      contactOwners.set(email, owners);
    }
    if (row.athleteName) {
      const owners = sourceNames.get(norm(row.athleteName)) ?? new Set();
      owners.add(row.primaryEmail);
      sourceNames.set(norm(row.athleteName), owners);
    }
  }
  const claimed = new Map<string, number>();
  const protectedAccounts = new Set<string>();
  const households = [...families.values()].map((family) => {
    const first = family[0];
    const emails = [...new Set(family.flatMap((r) => r.emails))].sort();
    const names = new Set(family.map((r) => norm(r.accountName)));
    const members = family.filter((r) => r.athleteName);
    const memberNames = new Set(members.map((r) => norm(r.athleteName)));
    const candidates = accounts.filter(
      (a) =>
        names.has(norm(a.fullName)) ||
        a.emails.some((email) => emails.includes(norm(email))),
    );
    const relatives = accounts.filter((a) =>
      a.athletes.some((athlete) => memberNames.has(norm(athlete.fullName))),
    );
    for (const a of candidates)
      claimed.set(a.id!, (claimed.get(a.id!) ?? 0) + 1);
    for (const a of [...candidates, ...relatives]) protectedAccounts.add(a.id!);
    return {
      first,
      family,
      emails,
      members,
      memberNames,
      candidates,
      relatives,
    };
  });

  const plan: PlannedChange[] = [];
  function add(
    identity: string[],
    info: Omit<RegistrationChange, "key">,
    save?: WorkshareAccount,
    ruleKeys?: string[],
  ) {
    // Keep existing decision keys stable for previously declined/archived items.
    const key = hash([identity, info.title, info.fields, info.manual]);
    const rules = ruleKeys ?? [key];
    if (rules.every((rule) => alwaysDeclinedKeys.has(rule))) return;
    plan.push({ change: { ...info, key, ruleKeys: rules }, save });
  }
  for (const {
    first,
    family,
    emails,
    members,
    memberNames,
    candidates,
    relatives,
  } of households) {
    const account = candidates.length === 1 ? candidates[0] : undefined;
    const base = {
      accountName: first.accountName,
      accountId: account?.id,
      rows: family.map((r) => r.row),
    };
    const identity = [first.primaryEmail, account?.id ?? ""];
    const conflict =
      emails.some((email) => contactOwners.get(email)!.size > 1) ||
      candidates.length > 1 ||
      candidates.some((a) => claimed.get(a.id!)! > 1) ||
      relatives.some((a) => a.id !== account?.id) ||
      family.some(
        (r) =>
          r.accountName !== first.accountName ||
          r.accountArchived !== first.accountArchived,
      ) ||
      (account &&
        !account.emails.some((email) => emails.includes(norm(email))) &&
        !relatives.includes(account)) ||
      members.length !== memberNames.size ||
      members.some((r) => sourceNames.get(norm(r.athleteName))!.size > 1);
    const exportedMembers = members.map(athleteFrom);
    if (conflict) {
      const possible = [...new Set([...candidates, ...relatives])];
      add(identity, {
        ...base,
        title: "Check registration match",
        manual: "Household or athlete identity needs a manual check.",
        fields: [
          field(
            "Account",
            possible.map((a) => a.fullName).join(" / "),
            first.accountName,
          ),
          field(
            "Contacts",
            [...new Set(possible.flatMap((a) => a.emails))].sort().join(", "),
            emails.join(", "),
          ),
          field(
            "Athletes",
            possible.flatMap((a) => a.athletes.map(describe)).join("\n"),
            exportedMembers.map(describe).join("\n"),
          ),
        ],
      });
      continue;
    }
    if (!account) {
      const save = {
        ...emptyAccount(),
        fullName: first.accountName,
        emails,
        isArchived: first.accountArchived,
        athletes: exportedMembers,
      };
      add(
        identity,
        {
          ...base,
          title: "Create account",
          fields: [
            field("Account", "", first.accountName),
            field("Status", "", status(save.isArchived)),
            field("Emails", "", emails.join(", ")),
            ...exportedMembers.map((a) => field("Athlete", "", describe(a))),
          ],
        },
        save,
      );
      continue;
    }
    const contacts = reviewFields(["account", account.id!], [
      field("Account name", account.fullName, first.accountName),
      field("Emails", [...account.emails].sort().join(", "), emails.join(", ")),
      field(
        "Account status",
        status(account.isArchived),
        status(first.accountArchived),
      ),
    ]);
    const contactChanged = (label: string) =>
      contacts.fields.some((f) => f.label === label);
    if (contacts.fields.length)
      add(
        identity,
        { ...base, title: "Update account", fields: contacts.fields },
        {
          ...account,
          fullName: contactChanged("Account name")
            ? first.accountName
            : account.fullName,
          emails: contactChanged("Emails") ? emails : account.emails,
          isArchived: contactChanged("Account status")
            ? first.accountArchived
            : account.isArchived,
        },
        contacts.ruleKeys,
      );

    const unmatchedSite = account.athletes.filter(
      (a) => !a.isArchived && !memberNames.has(norm(a.fullName)),
    );
    const unmatchedExport = members.filter(
      (r) =>
        !account.athletes.some((a) => norm(a.fullName) === norm(r.athleteName)),
    );
    const possibleRename =
      unmatchedSite.length > 0 && unmatchedExport.length > 0;
    if (possibleRename) {
      add(identity, {
        ...base,
        title: "Check athlete names",
        manual:
          "Check for a rename before adding or archiving an athlete. Existing Times links belong to the original athlete record.",
        fields: [
          field(
            "Unmatched athletes",
            unmatchedSite.map(describe).join("\n"),
            unmatchedExport.map((r) => describe(athleteFrom(r))).join("\n"),
          ),
        ],
      });
    }
    for (const row of members) {
      const matches = account.athletes.filter(
        (a) => norm(a.fullName) === norm(row.athleteName),
      );
      const athlete = athleteFrom(row);
      const athleteBase = { ...base, rows: [row.row] };
      if (matches.length > 1) {
        add([...identity, row.athleteName], {
          ...athleteBase,
          title: "Check duplicate athlete",
          fields: [
            field(
              "Athlete",
              matches.map(describe).join("\n"),
              describe(athlete),
            ),
          ],
          manual: "Multiple site records match this athlete.",
        });
      } else if (matches.length === 0) {
        if (!possibleRename)
          add(
            [...identity, row.athleteName],
            {
              ...athleteBase,
              title: "Add athlete",
              fields: [field("Athlete", "", describe(athlete))],
            },
            { ...account, athletes: [...account.athletes, athlete] },
          );
      } else {
        const old = matches[0];
        const changes = reviewFields(["athlete", account.id!, old.id!], [
          field("Name", old.fullName, athlete.fullName),
          field(
            "Practice group",
            group(old.trainingGroup),
            group(athlete.trainingGroup),
          ),
          field(
            "Athlete status",
            status(old.isArchived),
            status(athlete.isArchived),
          ),
        ]);
        const changed = (label: string) =>
          changes.fields.some((f) => f.label === label);
        if (changes.fields.length)
          add(
            [...identity, old.id!],
            {
              ...athleteBase,
              title: `Update ${changed("Name") ? athlete.fullName : old.fullName}`,
              fields: changes.fields,
            },
            {
              ...account,
              athletes: account.athletes.map((a) =>
                a === old
                  ? {
                      ...a,
                      fullName: changed("Name") ? athlete.fullName : a.fullName,
                      trainingGroup: changed("Practice group")
                        ? athlete.trainingGroup
                        : a.trainingGroup,
                      isArchived: changed("Athlete status")
                        ? athlete.isArchived
                        : a.isArchived,
                    }
                  : a,
              ),
            },
            changes.ruleKeys,
          );
      }
    }
    for (const old of unmatchedSite) {
      if (possibleRename || sourceNames.has(norm(old.fullName))) continue;
      add(
        [...identity, old.id!],
        {
          ...base,
          title: `Archive ${old.fullName}`,
          fields: [
            field(
              "Athlete missing from export",
              describe(old),
              "Archived · Unassigned",
            ),
          ],
        },
        {
          ...account,
          athletes: account.athletes.map((a) =>
            a === old ? { ...a, isArchived: true, trainingGroup: "" } : a,
          ),
        },
      );
    }
  }
  for (const account of accounts) {
    if (
      protectedAccounts.has(account.id!) ||
      (account.isArchived && account.athletes.every((a) => a.isArchived))
    )
      continue;
    const active = account.athletes.filter((a) => !a.isArchived);
    add(
      [account.id!],
      {
        accountName: account.fullName,
        accountId: account.id,
        rows: [],
        title: "Archive household missing from export",
        fields: [
          field("Account", status(account.isArchived), "Archived"),
          ...active.map((a) =>
            field(a.fullName, describe(a), "Archived · Unassigned"),
          ),
        ],
      },
      {
        ...account,
        isArchived: true,
        athletes: account.athletes.map((a) => ({
          ...a,
          isArchived: true,
          trainingGroup: "",
        })),
      },
    );
  }
  return plan;
}
