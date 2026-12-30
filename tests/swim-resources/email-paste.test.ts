import { describe, expect, it } from "vitest";
import { parseRecipients } from "@/lib/email/paste";

describe("Email recipient paste", () => {
  it("makes one draft per bare address, including mixed lists and empty lines", () => {
    const result = parseRecipients('  one@example.test; two@example.test\r\n\r\n"three@example.test,four@example.test",five@example.test');
    expect(result).toEqual({
      rows: ["one", "two", "three", "four", "five"].map(local => ({
        name: "", to: `${local}@example.test`, note: "",
      })),
    });
  });

  it("imports name, address and optional note with no header", () => {
    expect(parseRecipients('"Rivera, Alex",alex@example.test,"See you at 5, sharp!\tLane 1"').rows).toEqual([
      { name: "Rivera, Alex", to: "alex@example.test", note: "See you at 5, sharp!\tLane 1" },
    ]);
    expect(parseRecipients("Alex\talex@example.test\tBring goggles, too\rCasey\tcasey@example.test").rows).toEqual([
      { name: "Alex", to: "alex@example.test", note: "Bring goggles, too" },
      { name: "Casey", to: "casey@example.test", note: "" },
    ]);
  });

  it("supports reordered headings, escaped quotation marks and multiline text", () => {
    const input = '\uFEFFBody,EMAIL,Subject,cc,Name,note,bcc,From\r\n' +
      '"Hi {{name}},\r\n\r\n{{note}}","a@example.test; b@example.test","Week 1, details",c@example.test,' +
      'Alex,"Your coach said ""Well done!""\r\nSee you soon.",d@example.test,f@example.test';
    expect(parseRecipients(input)).toEqual({ rows: [{
      name: "Alex", to: "a@example.test, b@example.test", from: "f@example.test",
      cc: "c@example.test", bcc: "d@example.test", subject: "Week 1, details",
      note: 'Your coach said "Well done!"\nSee you soon.', body: "Hi {{name}},\n\n{{note}}",
    }] });
  });

  it("only clears shared copies for explicitly supplied blank Cc or Bcc cells", () => {
    expect(parseRecipients("To\tCC\tBcc\tSubject\tBody\tFrom\na@example.test\t\t\t\t\t").rows).toEqual([
      { name: "", note: "", to: "a@example.test", cc: "", bcc: "" },
    ]);
    expect(parseRecipients("Email\na@example.test").rows).toEqual([
      { name: "", note: "", to: "a@example.test" },
    ]);
  });

  it("allows a common Cc and counts 100 or 200 personalized drafts in order", () => {
    const lines = Array.from({ length: 201 }, (_, i) => `person${i}@example.test,coach@example.test,Note ${i}`);
    const table = (n: number) => ["to,cc,note", ...lines.slice(0, n)].join("\n");
    for (const size of [100, 200]) {
      const { rows } = parseRecipients(table(size));
      expect(rows).toHaveLength(size);
      expect(rows.at(-1)?.note).toBe(`Note ${size - 1}`);
    }
    expect(parseRecipients(table(201))).toEqual({ rows: [], error: expect.stringContaining("Row 202") });
  });

  it.each([
    ["to,email\na@example.test,b@example.test", 1],
    ["to,anything\na@example.test,anything", 1],
    ["name,to,note\nAlex,a@example.test", 2],
    ["name,to\nAlex,", 2],
    ["a@example.test;other@example.test\nOTHER@example.test", 2],
    ["cc,to\nA@example.test,a@example.test", 2],
    ["to,bcc\na@example.test,b@example.test;b@example.test", 2],
    ["to,from\na@example.test,multiple@example.test;senders@example.test", 2],
    ["to,cc\na@example.test,not-an-email", 2],
    ["a@example.test, other@", 1],
    ["Alice,alice@example.test,parent@example.test", 1],
    ["Alice\talice@example.test;parent@example.test", 1],
    ["Alice,alice@example.test,private\nbob@example.test", 2],
    ["to,subject\na@example.test,\"Hello\r\nBcc: blind@example.test\"", 2],
    ["to\n\"a@example.test\n\"", 2],
    ["to,name\na@example.test,\"Alex\u2028Bcc: blind@example.test\"", 2],
    ["to,note\na@example.test,\"unclosed", 2],
    ["name,to\n\"Alex\"broken,a@example.test", 2],
    ["to,note\na@example.test,\"line\r\nbreak\"\r\ninvalid,private", 4],
    ["to,note\na@example.test,private\0", 2],
    [`to,name\na@example.test,${"x".repeat(151)}`, 2],
    [`to,subject\na@example.test,${"x".repeat(501)}`, 2],
    [`to,body\na@example.test,${"x".repeat(30001)}`, 2],
    ["", 1],
  ])("rejects the entire paste on invalid row %# without echoing the input", (input, row) => {
    const result = parseRecipients(input);
    expect(result.rows).toEqual([]);
    expect(result.error).toContain(`Row ${row}`);
    expect(result.error).not.toMatch(/@|private|anything/);
  });
});
