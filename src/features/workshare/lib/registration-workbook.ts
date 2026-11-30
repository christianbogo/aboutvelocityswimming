import { strFromU8, unzipSync } from "fflate";
import { fixedGroupNames } from "./athletes";
import type { RegistrationFile, RegistrationRow } from "./registration";

const emailHeaders = [
  "Email",
  "Email Opt 1",
  "Email Opt 2",
  "Email Opt 3",
  "Memb. Email",
];
const needed = [
  ...emailHeaders,
  "Memb. First Name",
  "Memb. Last Name",
  "Acct. First Name",
  "Acct. Last Name",
  "Roster",
  "Account Status",
  "Member Status",
];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function elements(node: Document | Element, name: string) {
  return Array.from(node.getElementsByTagNameNS("*", name));
}
function textRuns(node?: Element) {
  return node
    ? elements(node, "t")
        .map((item) => item.textContent)
        .join("")
    : "";
}
function archived(value: string, row: number, header: string) {
  if (/^active$/i.test(value)) return false;
  if (/^(inactive|archived|cancelled|canceled|terminated)$/i.test(value))
    return true;
  throw new Error(
    `Row ${row} has an unrecognized ${header}: ${value || "(blank)"}.`,
  );
}

export function parseRegistrationWorkbook(
  bytes: Uint8Array,
  filename: string,
): RegistrationFile {
  if (bytes.length > 8 * 1024 * 1024)
    throw new Error("Choose a workbook smaller than 8 MB.");
  const extract = (names: string[]) => {
    let size = 0;
    return unzipSync(bytes, {
      filter(entry) {
        if (!names.includes(entry.name)) return false;
        size += entry.originalSize;
        if (size > 16 * 1024 * 1024)
          throw new Error("Worksheet exceeds the 16 MB unpacked limit.");
        return true;
      },
    });
  };
  const parseXml = (data?: Uint8Array) => {
    if (!data)
      throw new Error("The workbook is missing a required worksheet or index.");
    const xml = strFromU8(data);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml))
      throw new Error("Unsupported workbook XML.");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (elements(doc, "parsererror").length)
      throw new Error("Invalid workbook XML.");
    return doc;
  };
  const book = "xl/workbook.xml",
    rels = "xl/_rels/workbook.xml.rels",
    strings = "xl/sharedStrings.xml";
  const index = extract([book, rels, strings]);
  const firstSheet = elements(parseXml(index[book]), "sheet")[0];
  const id = firstSheet?.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "id",
  );
  const target = elements(parseXml(index[rels]), "Relationship")
    .find(
      (r) =>
        r.getAttribute("Id") === id &&
        r.getAttribute("TargetMode") !== "External",
    )
    ?.getAttribute("Target");
  if (!target) throw new Error("The first worksheet is missing.");
  const path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
  const shared = index[strings]
    ? elements(parseXml(index[strings]), "si").map(textRuns)
    : [];
  const sheet = parseXml(extract([path])[path]);
  const headers = new Map<string, string>();
  const rows: RegistrationRow[] = [];
  let foundHeaders = false;
  for (const node of elements(sheet, "row")) {
    const row = Number(node.getAttribute("r"));
    const values = new Map<string, string>();
    for (const cell of elements(node, "c")) {
      const col = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
      if (!col || (foundHeaders && !headers.has(col))) continue;
      const type = cell.getAttribute("t");
      const raw = elements(cell, "v")[0]?.textContent || "";
      if (type === "e") throw new Error(`Spreadsheet error in row ${row}.`);
      const value =
        type === "s"
          ? shared[Number(raw)]
          : type === "inlineStr"
            ? textRuns(cell)
            : raw;
      if (value === undefined)
        throw new Error(`Invalid text reference in row ${row}.`);
      if (value.trim()) values.set(headers.get(col) ?? col, value.trim());
    }
    if (!values.size) continue;
    if (!foundHeaders) {
      const seen = new Set<string>();
      for (const [col, value] of values) {
        if (!needed.includes(value)) continue;
        if (seen.has(value))
          throw new Error(`Duplicate registration header: ${value}.`);
        seen.add(value);
        headers.set(col, value);
      }
      const missing = needed.filter((name) => !seen.has(name));
      if (missing.length)
        throw new Error("Missing registration headers: " + missing.join(", "));
      foundHeaders = true;
      continue;
    }
    const get = (header: string) => values.get(header) ?? "";
    const primaryEmail = get("Email").toLowerCase();
    const emails = [
      ...new Set(
        emailHeaders.map((key) => get(key).toLowerCase()).filter(Boolean),
      ),
    ].sort();
    const accountName = [get("Acct. First Name"), get("Acct. Last Name")]
      .filter(Boolean)
      .join(" ");
    const first = get("Memb. First Name"),
      last = get("Memb. Last Name");
    if (
      !accountName ||
      !emailPattern.test(primaryEmail) ||
      emails.some((email) => !emailPattern.test(email))
    )
      throw new Error(
        `Check the account name and contact emails in row ${row}.`,
      );
    if (Boolean(first) !== Boolean(last))
      throw new Error(`Incomplete athlete name in row ${row}.`);
    const roster = get("Roster");
    const group =
      fixedGroupNames.find((g) => g.toLowerCase() === roster.toLowerCase()) ??
      (roster ? "Other" : "");
    rows.push({
      row,
      accountName,
      primaryEmail,
      emails,
      accountArchived: archived(get("Account Status"), row, "account status"),
      athleteName: [first, last].filter(Boolean).join(" "),
      group,
      athleteArchived:
        !!first && archived(get("Member Status"), row, "member status"),
    });
  }
  if (!rows.length)
    throw new Error("No registration rows found in the first worksheet.");
  return { filename, rows };
}
