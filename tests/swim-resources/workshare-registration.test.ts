// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { parseRegistrationWorkbook } from "@/features/workshare/lib/registration-workbook";
import { planRegistration } from "@/features/workshare/lib/registration-plan";
import type { RegistrationRow } from "@/features/workshare/lib/registration";
import { emptyAccount } from "@/features/workshare/lib/accounts";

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
