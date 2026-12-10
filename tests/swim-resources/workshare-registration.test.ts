// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { parseRegistrationWorkbook } from "@/features/workshare/lib/registration-workbook";
import { planRegistration } from "@/features/workshare/lib/registration-plan";
import type { RegistrationRow } from "@/features/workshare/lib/registration";
import { emptyAccount, type WorkshareAccount } from "@/features/workshare/lib/accounts";

const source: RegistrationRow = {
  row: 2,
  primaryEmail: "coach@example.test",
  emails: ["coach@example.test"],
  accountName: "Example Family",
  accountArchived: false,
  athleteName: "A. Swimmer",
  athleteArchived: false,
  group: "Prep",
};
const existing = {
  ...emptyAccount(),
  id: "family",
  fullName: source.accountName,
  emails: source.emails,
  workshareNote: "Local note",
  athletes: [
    {
      id: "swimmer",
      fullName: source.athleteName,
      trainingGroup: "Other",
      isArchived: false,
      timesAthleteId: "times-link",
    },
  ],
};

function workbook(extra: Record<string, string> = {}) {
  const entries = Object.entries({
    "Member Status": "Active",
    Roster: "Masters",
    "Acct. Last Name": "Family",
    "Memb. Email": "",
    "Memb. First Name": "A.",
    "Acct. First Name": "Example",
    "Email Opt 3": "",
    Email: source.primaryEmail,
    "Email Opt 2": "",
    "Account Status": "Active",
    "Memb. Last Name": "Swimmer",
    "Email Opt 1": "",
    ...extra,
  });
  entries.push(["Phone", "unused"], ["Phone", "unused"]);
  const rows = [0, 1].map(
    (value) =>
      `<row r="${value + 1}">${entries
        .map(
          (e, i) =>
            `<c r="${String.fromCharCode(65 + i)}${value + 1}" t="inlineStr"><is><t>${e[value]}</t></is></c>`,
        )
        .join("")}</row>`,
  );
  return zipSync({
    "xl/workbook.xml": strToU8(
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet r:id="r1"/></sheets></workbook>',
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships><Relationship Id="r1" Target="/xl/worksheets/export.xml"/></Relationships>',
    ),
    "xl/worksheets/export.xml": strToU8(
      `<worksheet><dimension ref="A1"/><sheetData>${rows.join("")}</sheetData></worksheet>`,
    ),
  });
}
describe("TeamUnify registration", () => {
  it("reads by header, ignores repeated irrelevant headers and limits the projection to registration data", () => {
    const file = parseRegistrationWorkbook(workbook(), "registration.xlsx");
    expect(file.rows).toEqual([{ ...source, group: "Other" }]);
    expect(() =>
      parseRegistrationWorkbook(
        workbook({ "Member Status": "Unknown" }),
        "export.xlsx",
      ),
    ).toThrow(/member status/i);
    for (const group of [
      "Seniors",
      "Juniors",
      "Age Groupers",
      "Prep",
      "",
      "Splash",
      "Rec Team",
      "Pre-Team",
    ]) {
      expect(
        parseRegistrationWorkbook(workbook({ Roster: group }), "x.xlsx").rows[0]
          .group,
      ).toEqual(
        ["Splash", "Rec Team", "Pre-Team"].includes(group) ? "Other" : group,
      );
    }
  });
  it("keeps athlete IDs, Times links and account preferences on a group change and converges after approval", () => {
    const changes = planRegistration([source], [existing]);
    expect(changes).toHaveLength(1);
    expect(changes[0].change.fields).toEqual([
      { label: "Practice group", before: "Other", after: "Prep" },
    ]);
    expect(changes[0].save).toEqual({
      ...existing,
      athletes: [{ ...existing.athletes[0], trainingGroup: "Prep" }],
    });
    expect(planRegistration([source], [changes[0].save!])).toEqual([]);
  });
  it("separates account changes from athletes and proposes reversible archives for absences", () => {
    const sibling = {
      ...existing.athletes[0],
      id: "sibling",
      fullName: "Former Member",
    };
    const plans = planRegistration(
      [{ ...source, accountName: "Renamed Family" }],
      [{ ...existing, athletes: [...existing.athletes, sibling] }],
    );
    expect(plans.map((p) => p.change.title)).toEqual([
      "Update account",
      "Update A. Swimmer",
      "Archive Former Member",
    ]);
    expect(plans[2].save!.athletes[1]).toMatchObject({
      id: "sibling",
      isArchived: true,
      trainingGroup: "",
      timesAthleteId: "times-link",
    });
    const missing = planRegistration(
      [source],
      [
        {
          ...existing,
          id: "absent",
          fullName: "Absent",
          emails: [],
          athletes: [],
        },
      ],
    );
    expect(missing.map((p) => p.change.title)).toEqual([
      "Create account",
      "Archive household missing from export",
    ]);
  });
  it("holds possible renames, ambiguous households, and transfers for manual matching", () => {
    const rename = planRegistration(
      [{ ...source, athleteName: "Different Name" }],
      [existing],
    );
    expect(rename).toHaveLength(1);
    expect(rename[0].change.manual).toBeTruthy();
    expect(rename[0].save).toBeUndefined();
    const other = {
      ...existing,
      id: "other",
      emails: ["other@example.test"],
      fullName: "Other",
    };
    const transfer = planRegistration(
      [source],
      [{ ...existing, athletes: [] }, other],
    );
    expect(transfer).toHaveLength(1);
    expect(transfer[0].change.manual).toBeTruthy();
    const shared = planRegistration(
      [
        source,
        {
          ...source,
          primaryEmail: "second@example.test",
          emails: [...source.emails, "second@example.test"],
          athleteName: "Sibling",
        },
      ],
      [],
    );
    expect(shared.every((p) => !!p.change.manual && !p.save)).toBe(true);
  });
});

describe("remembered registration declines", () => {
  const aligned = {
    ...existing,
    athletes: [{ ...existing.athletes[0], trainingGroup: source.group }],
  };
  const lowercaseAccount = {
    ...source,
    accountName: source.accountName.toLowerCase(),
  };
  const lowercaseAthlete = {
    ...source,
    athleteName: source.athleteName.toLowerCase(),
  };

  function remember(change: ReturnType<typeof planRegistration>[number]) {
    expect(change.change.ruleKeys?.length).toBeGreaterThan(0);
    return new Set(change.change.ruleKeys);
  }

  it("keeps ordinary decision keys compatible with previously reviewed requests", () => {
    expect(planRegistration([source], [existing])[0].change.key).toBe(
      "1c0557321523c7d49f123f26901bc39b016c3b9942a6188b65007c9c1e64e25e",
    );
  });

  it("remembers exact account capitalization without hiding later email changes", () => {
    const original = planRegistration([lowercaseAccount], [aligned]);
    expect(original).toHaveLength(1);
    const remembered = remember(original[0]);
    expect(planRegistration([lowercaseAccount], [aligned], remembered)).toEqual([]);

    const emails = [...source.emails, "second@example.test"];
    const changed = planRegistration(
      [{ ...lowercaseAccount, emails }],
      [aligned],
      remembered,
    );
    expect(changed).toHaveLength(1);
    expect(changed[0].change.fields).toEqual([
      {
        label: "Emails",
        before: source.emails.join(", "),
        after: emails.join(", "),
      },
    ]);
    expect(changed[0].save).toEqual({ ...aligned, emails });
  });

  it("preserves corrected athlete names when approving a later practice-group change", () => {
    const original = planRegistration([lowercaseAthlete], [aligned]);
    expect(original).toHaveLength(1);
    const remembered = remember(original[0]);
    expect(planRegistration([lowercaseAthlete], [aligned], remembered)).toEqual([]);

    const changed = planRegistration(
      [{ ...lowercaseAthlete, group: "Juniors" }],
      [aligned],
      remembered,
    );
    expect(changed).toHaveLength(1);
    expect(changed[0].change.fields).toEqual([
      { label: "Practice group", before: source.group, after: "Juniors" },
    ]);
    expect(changed[0].save).toEqual({
      ...aligned,
      athletes: [{ ...aligned.athletes[0], trainingGroup: "Juniors" }],
    });
    expect(planRegistration([lowercaseAthlete], [aligned])).toHaveLength(1);
  });

  it("matches stable account and athlete IDs despite export row and contact ordering changes", () => {
    const secondaryEmail = "second@example.test";
    const emails = [...source.emails, secondaryEmail];
    const account = { ...aligned, emails };
    const row = {
      ...lowercaseAthlete,
      accountName: lowercaseAccount.accountName,
      emails,
    };
    const original = planRegistration([row], [account]);
    expect(original).toHaveLength(2);
    const remembered = new Set(original.flatMap((p) => [...remember(p)]));
    expect(
      planRegistration(
        [{ ...row, row: 47, primaryEmail: secondaryEmail, emails: [...emails].reverse() }],
        [account],
        remembered,
      ),
    ).toEqual([]);
  });

  it("does not suppress a different account or different account-name before/after values", () => {
    const remembered = remember(planRegistration([lowercaseAccount], [aligned])[0]);
    for (const [row, account] of [
      [lowercaseAccount, { ...aligned, id: "another-family" }],
      [lowercaseAccount, { ...aligned, fullName: source.accountName.toUpperCase() }],
      [{ ...source, accountName: source.accountName.toUpperCase() }, aligned],
    ] satisfies [RegistrationRow, WorkshareAccount][]) {
      const changed = planRegistration([row], [account], remembered);
      expect(changed).toHaveLength(1);
      expect(changed[0].change.fields[0].label).toBe("Account name");
    }
  });

  it("does not suppress a different athlete or different athlete-name before/after values", () => {
    const remembered = remember(planRegistration([lowercaseAthlete], [aligned])[0]);
    for (const [row, account] of [
      [lowercaseAthlete, { ...aligned, id: "another-family" }],
      [lowercaseAthlete, {
        ...aligned,
        athletes: [{ ...aligned.athletes[0], id: "another-athlete" }],
      }],
      [lowercaseAthlete, {
        ...aligned,
        athletes: [{ ...aligned.athletes[0], fullName: source.athleteName.toUpperCase() }],
      }],
      [{ ...source, athleteName: source.athleteName.toUpperCase() }, aligned],
    ] satisfies [RegistrationRow, WorkshareAccount][]) {
      const changed = planRegistration([row], [account], remembered);
      expect(changed).toHaveLength(1);
      expect(changed[0].change.fields[0].label).toBe("Name");
    }
  });

  it("remembers every field in a declined request while allowing a newly changed field", () => {
    const row = { ...lowercaseAthlete, group: "Juniors" };
    const original = planRegistration([row], [aligned]);
    expect(original[0].change.fields).toHaveLength(2);
    const remembered = remember(original[0]);
    expect(remembered.size).toBe(2);
    expect(planRegistration([row], [aligned], remembered)).toEqual([]);

    const changed = planRegistration(
      [{ ...row, group: "Seniors" }],
      [aligned],
      remembered,
    );
    expect(changed[0].change.fields).toEqual([
      { label: "Practice group", before: source.group, after: "Seniors" },
    ]);
    expect(changed[0].save!.athletes[0]).toEqual({
      ...aligned.athletes[0],
      trainingGroup: "Seniors",
    });
  });

  it("remembers whole create requests without suppressing a different household or changed request", () => {
    const original = planRegistration([source], []);
    expect(original[0].change.title).toBe("Create account");
    const remembered = remember(original[0]);
    expect(remembered.size).toBe(1);
    expect(planRegistration([{ ...source, row: 62 }], [], remembered)).toEqual([]);
    for (const row of [
      { ...source, accountName: "Different Family" },
      { ...source, group: "Juniors" },
      { ...source, primaryEmail: "different@example.test", emails: ["different@example.test"] },
    ]) {
      expect(planRegistration([row], [], remembered)).toHaveLength(1);
    }
  });
});
