import { type Draft, fieldLabels, isAddress, limits, MAX_DRAFTS } from "./campaign";

type Recipient = Omit<Draft, "id" | "done">;
type Column = keyof Recipient;
type PasteResult = { rows: Recipient[]; error?: string };
const labels = { ...fieldLabels, name: "Name", note: "Note" };

class PasteError extends Error {
  constructor(row: number, reason: string) {
    super(`Row ${row} ${reason}`);
  }
}

// Preserve newlines inside quoted notes and count physical lines for errors.
function* spreadsheet(input: string) {
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") + "\n";
  const firstLine = text.match(/^.*\S.*$/m)?.[0] ?? "";
  // Even segments are outside quotes. Doubled quotes leave an empty segment.
  const tabular = firstLine.split('"').some((part, i) => i % 2 === 0 && part.includes("\t"));
  const separator = tabular ? "\t" : ",";
  let row = 1, line = 1;
  let cells: string[] = [];
  let cell = "", quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === separator || ch === "\n") {
      if (cells.length >= MAX_DRAFTS) throw new PasteError(row, "has too many entries.");
      cells.push(cell);
      cell = "";
      closed = false;
      if (ch === "\n") {
        if (cells.some(value => value.trim())) yield { row, cells };
        cells = [];
        row = ++line;
      }
    } else if (closed || (ch === '"' && cell && separator === ",")) {
      throw new PasteError(row, "has misplaced quotation marks.");
    } else if (ch === '"' && !cell) {
      quoted = true;
    } else {
      cell += ch;
    }
  }
  if (quoted) throw new PasteError(row, "has an unclosed quotation mark.");
}

function readHeader(cells: string[], row: number) {
  const keys = cells.map(value => value.trim().toLowerCase().replace(/^email$/, "to"));
  if (!keys.includes("to")) return;
  if (new Set(keys).size !== keys.length || keys.some(key => !Object.hasOwn(limits, key))) {
    throw new PasteError(row, "has an unknown or repeated column heading.");
  }
  return keys as Column[];
}

function recipient(columns: Column[], cells: string[], row: number, seen: Set<string>) {
  if (cells.length !== columns.length) {
    throw new PasteError(row, "has the wrong number of columns. Check the headings or quote cells containing commas.");
  }
  const result: Recipient = { name: "", to: "", note: "" };
  const recipients = new Set<string>();
  columns.forEach((key, i) => {
    const raw = cells[i];
    const multiline = key === "note" || key === "body";
    if (raw.includes("\0") || (!multiline && /[\p{Cc}\u2028\u2029]/u.test(raw))) {
      throw new PasteError(row, `has an invalid line break or character in ${labels[key]}.`);
    }
    let value = multiline ? raw : raw.trim();
    // A blank Cc/Bcc cell explicitly clears the shared list for this draft.
    if (!value && key !== "to") {
      if (key === "cc" || key === "bcc") result[key] = "";
      return;
    }
    if (key === "to" || key === "cc" || key === "bcc" || key === "from") {
      const addresses = value.split(/[,;]/).map(address => address.trim());
      if (key === "from" && addresses.length !== 1) throw new PasteError(row, "needs one From address.");
      for (const address of addresses) {
        if (!isAddress(address)) throw new PasteError(row, `has an invalid ${labels[key]} address.`);
        if (key === "from") continue;
        const normalized = address.toLowerCase();
        if (recipients.has(normalized) || (key === "to" && seen.has(normalized))) {
          throw new PasteError(row, "repeats a recipient. Check To, Cc and Bcc.");
        }
        recipients.add(normalized);
        if (key === "to") seen.add(normalized);
      }
      value = addresses.join(", ");
    }
    if (value.length > limits[key]) throw new PasteError(row, `exceeds the ${limits[key]} character limit for ${labels[key]}.`);
    result[key] = value;
  });
  return result;
}

export function parseRecipients(input: string): PasteResult {
  const rows: Recipient[] = [];
  const seen = new Set<string>();
  let header: Column[] | undefined;
  let list: boolean | undefined;
  function add(columns: Column[], cells: string[], row: number) {
    if (rows.length >= MAX_DRAFTS) throw new PasteError(row, `exceeds the limit of ${MAX_DRAFTS} drafts.`);
    rows.push(recipient(columns, cells, row, seen));
  }
  try {
    for (const { row, cells } of spreadsheet(input)) {
      if (!rows.length && !header) {
        header = readHeader(cells, row);
        if (header) continue;
      }
      if (header) {
        add(header, cells, row);
        continue;
      }
      const bare = cells.length === 1 || cells[0].includes("@");
      if (list !== undefined && list !== bare) {
        throw new PasteError(row, "mixes a list of addresses with a table. Paste them separately.");
      }
      list = bare;
      if (bare) {
        // Never accidentally share a message between people in a bare list.
        for (const cell of cells) {
          for (const address of cell.split(/[,;]/)) add(["to"], [address], row);
        }
      } else {
        if (/[,;]/.test(cells[1]) || isAddress(cells[2]?.trim() ?? "")) {
          throw new PasteError(row, "has multiple addresses. Add column headings to specify who receives each draft.");
        }
        add(cells.length === 2 ? ["name", "to"] : ["name", "to", "note"], cells, row);
      }
    }
    if (!rows.length) throw new PasteError(1, "needs an address or a table with recipients.");
    return { rows };
  } catch (error) {
    if (!(error instanceof PasteError)) throw error;
    return { rows: [], error: error.message };
  }
}
