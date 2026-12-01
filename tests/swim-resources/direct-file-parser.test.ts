import { describe, it, expect } from "vitest";
import { zipSync } from "fflate";
import { fileTime, parseMeetFiles } from "@/lib/results/parse-file";
import { validateFileRow } from "@/lib/results/validate";
import { individual, relayPair, hyIndividual, hy3 } from "../fixtures/results/files";
describe("direct meet files", () => {
  it("reads HY3 individuals and never reuses context after a mismatched entry", async () => {
    const parsed = await parseMeetFiles([hyIndividual(true)]);
    expect(parsed.rows).toHaveLength(1);
    expect(validateFileRow(parsed.rows[0])).toMatchObject({
      kind: "swim",
      timeMs: 65000,
      athlete: { first: "Synthetic", last: "Swimmer" },
    });
    expect(parsed.issues).toHaveLength(2);
    const paired = await parseMeetFiles([hyIndividual(), individual()]);
    expect(paired.rows).toHaveLength(1);
    expect(paired.rows[0].issue).toBeUndefined();
  });
  it("rejects damaged ZIP members before reading their results", async () => {
    const archive = zipSync({ "meet.sd3": individual().bytes }, { level: 0 });
    archive[50] ^= 1;
    await expect(
      parseMeetFiles([{ name: "damaged.zip", bytes: archive }]),
    ).rejects.toThrow(/checksum/);
  });
  it("accepts a repeated HY3 total when the paired round has no CL2 splits", async () => {
    const h = hyIndividual();
    const addSplit = (time: string) => ({
      ...h,
      bytes: new TextEncoder().encode(
        new TextDecoder().decode(h.bytes) + hy3("G1", { 2: `F 4${time.padStart(8)}` }) + "\r\n",
      ),
    });
    const paired = await parseMeetFiles([addSplit("65.00"), individual("cl2")]);
    expect(paired.rows).toHaveLength(1);
    expect(paired.rows[0].issue).toBeUndefined();
    expect(paired.rows[0].splits).toEqual([]);
    expect(paired.rows[0].splitCoverage).toBe("unavailable");
    expect(paired.rows[0].source.companion).toBeDefined();
    // A different timed mark still needs supported distance information.
    const conflict = await parseMeetFiles([addSplit("32.00"), individual("cl2")]);
    expect(conflict.rows[0].issue).toMatch(/split times disagree/);
  });
  it("retains the companion's explicit race age and its source evidence", async () => {
    const cl2 = individual("cl2");
    // The recorded age may follow the meet's age-up rule. It must remain the
    // source value even when an age calculated from the birthday would differ.
    cl2.bytes = new TextEncoder().encode(
      new TextDecoder().decode(cl2.bytes).split("\r\n").map((line) =>
        line.startsWith("D0") ? line.slice(0, 63) + "15" + line.slice(65) : line,
      ).join("\r\n"),
    );
    const paired = await parseMeetFiles([hyIndividual(), cl2]);
    expect(paired.rows).toHaveLength(1);
    expect(paired.rows[0]).toMatchObject({
      ageAtSwim: 15,
      source: { format: "hy3", companion: { filename: "synthetic.cl2", line: 4 } },
    });
    expect(paired.rows[0].issue).toBeUndefined();
    expect(paired.rows[0].source.companion?.sha256).toMatch(/^[a-f0-9]{64}$/);
    const mismatched = { ...cl2, bytes: new TextEncoder().encode(new TextDecoder().decode(cl2.bytes).replace("1:05.00", "1:06.00")) };
    const rejected = await parseMeetFiles([hyIndividual(), mismatched]);
    expect(rejected.rows[0].issue).toMatch(/disagree/);
    expect(rejected.rows[0].ageAtSwim).toBeUndefined();
    expect(rejected.rows[0].source.companion).toBeUndefined();
  });
  it("keeps age unknown when neither paired export records it", async () => {
    const cl2 = individual("cl2");
    cl2.bytes = new TextEncoder().encode(
      new TextDecoder().decode(cl2.bytes).split("\r\n").map((line) =>
        line.startsWith("D0") ? line.slice(0, 63) + "  " + line.slice(65) : line,
      ).join("\r\n"),
    );
    const paired = await parseMeetFiles([hyIndividual(), cl2]);
    expect(paired.rows[0].issue).toBeUndefined();
    expect(paired.rows[0].ageAtSwim).toBeUndefined();
    expect((await parseMeetFiles([hyIndividual()])).rows[0].ageAtSwim).toBeUndefined();
  });
  it.each(["sd3", "cl2"])(
    "reads %s identities, race dates, outcomes, and hundredths",
    async (format) => {
      const parsed = await parseMeetFiles([individual(format)]);
      expect(parsed.issues).toEqual([]);
      expect(parsed.rows).toHaveLength(1);
      expect(validateFileRow(parsed.rows[0])).toMatchObject({
        date: "2026-11-01",
        timeMs: 65000,
        status: "OK",
        round: "F",
        distance: 100,
        course: "SCY",
        ageAtSwim: 16,
        athlete: { first: "Synthetic", last: "Swimmer", dob: "2010-01-02" },
      });
      expect(parsed.rows[0].athlete?.memberHash).toMatch(/^[a-f0-9]{24}$/);
    },
  );
  it.each(["DQ", "DFS", "NS", "DNF", "SCR"])(
    "keeps %s outcomes",
    async (status) => {
      expect(
        (await parseMeetFiles([individual("sd3", status)])).rows[0],
      ).toMatchObject({ status, timeMs: 0 });
    },
  );
  it("pairs HY3/CL2 without duplicating totals or manufacturing individual lead-offs", async () => {
    const r = await parseMeetFiles(relayPair());
    expect(r.issues).toEqual([]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].issue).toBeUndefined();
    expect(r.rows[0]).toMatchObject({
      kind: "relay",
      timeMs: 120000,
      stroke: "IM",
      gender: "X",
      ageGroup: "12&U",
      splitCoverage: "complete",
    });
    expect(r.rows[0].members).toHaveLength(4);
    expect(r.rows[0].splits.map((s) => s.distance)).toEqual([
      50, 100, 150, 200,
    ]);
    expect(r.rows[0].source.companion?.filename).toBe("synthetic.cl2");
  });
  it("does not invent distances or lap times across missing splits", async () => {
    const pair = relayPair(1);
    const r = await parseMeetFiles(pair);
    expect(r.rows[0].issue).toBeUndefined();
    expect(r.rows[0].splitCoverage).toBe("partial");
    expect(r.rows[0].splits.map((s) => s.distance)).toEqual([50, 150, 200]);
    expect(r.rows[0].splits[1].lapMs).toBeUndefined();
    const h = await parseMeetFiles([pair[0]]);
    expect(h.rows[0].splits).toEqual([]);
    expect(h.issues[0].status).toBe("skipped");
  });
  it("rejects paired disagreements and damaged HY3 checksums", async () => {
    const pair = relayPair();
    pair[1].bytes = new TextEncoder().encode(
      new TextDecoder().decode(pair[1].bytes).replace("2:00.00", "2:01.00"),
    );
    expect((await parseMeetFiles(pair)).rows[0].issue).toMatch(/disagree/);
    pair[0].bytes[11] = 90;
    await expect(parseMeetFiles([pair[0]])).rejects.toThrow(/checksum/);
  });
  it("deduplicates identical files and accepts bounded ZIP containers", async () => {
    const f = individual();
    const r = await parseMeetFiles([
      {
        name: "meet.zip",
        bytes: zipSync({
          "meet.sd3": f.bytes,
          "again.sd3": f.bytes,
          "readme.txt": new TextEncoder().encode("ignored"),
        }),
      },
    ]);
    expect(r.rows).toHaveLength(1);
  });
  it("rejects arbitrary inputs, traversal, unsupported archives, and zip bombs", async () => {
    for (const name of ["data.json", "data.xlsx", "data.pdf"])
      await expect(
        parseMeetFiles([{ name, bytes: new Uint8Array() }]),
      ).rejects.toThrow(/Choose HY3/);
    await expect(
      parseMeetFiles([
        {
          name: "bad.zip",
          bytes: zipSync({ "../meet.sd3": individual().bytes }),
        },
      ]),
    ).rejects.toThrow(/Unsafe/);
    await expect(
      parseMeetFiles([
        { name: "bad.zip", bytes: zipSync({ "data.json": new Uint8Array() }) },
      ]),
    ).rejects.toThrow(/no HY3/);
    await expect(
      parseMeetFiles([
        {
          name: "bad.zip",
          bytes: zipSync({ "large.sd3": new Uint8Array(101 * 1024 * 1024) }),
        },
      ]),
    ).rejects.toThrow(/extraction/);
  });
  it("never rounds imprecise source times", () => {
    for (const time of ["12.3", "8.329998", "1:60.00", "-1.00"])
      expect(() => fileTime(time)).toThrow();
    expect(fileTime("1:02.37").timeMs).toBe(62370);
  });
});
