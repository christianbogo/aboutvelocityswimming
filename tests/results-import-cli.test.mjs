import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtemp, writeFile, readFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createBatches, batchSql, runBatches, summarize, compactSummary } from "../scripts/results/import-core.mjs";
import { sourceSelection, fetchSources } from "../scripts/results/fetch-sources.mjs";
import { hash } from "../scripts/results/import-core.mjs";

register("../scripts/results/typescript-loader.mjs", import.meta.url);
const { individual } = await import("./fixtures/results/files.ts");
const { parseMeetFiles } = await import("../src/lib/results/parse-file.ts");
const row = {
  kind: "swim", eventNumber: "1", distance: 100, stroke: "FR", course: "SCY", gender: "M",
  meet: { name: "Synthetic", startsOn: "2026-11-01", endsOn: "2026-11-01" },
  team: { lscCode: "IE", clubCode: "IES" }, athlete: { first: "Synthetic", last: "Swimmer", gender: "M" },
};

test("event batches are bounded and exact meet mappings are validated", () => {
  const rows = Array.from({ length: 103 }, () => structuredClone(row));
  rows.push({ ...row, eventNumber: "2", distance: 200 });
  const batches = createBatches(rows, { meetMap: { "Synthetic|2026-11-01": "existing_meet" }, includeRepresentativeTeams: true, dryRun: true });
  assert.deepEqual(batches.map((b) => b.rows.length), [50, 50, 3, 1]);
  assert.ok(batches.every((b) => b.meetId === "existing_meet" && b.dryRun && b.includeRepresentativeTeams));
  assert.throws(() => createBatches([row], { meetMap: { typo: "id" } }), /Unknown meet/);
  assert.throws(() => createBatches([{ ...row, large: "x".repeat(1000000) }]), /bounded request/);
});

test("SQL export quotes source strings and independently rolls back previews", () => {
  const input = { rows: [{ ...row, extra: "'); drop table swims; --" }], dryRun: true };
  const sql = batchSql(input, "00000000-0000-4000-8000-000000000001");
  assert.match(sql, /''\); drop table swims/);
  assert.ok(sql.endsWith("rollback;\n"));
  assert.ok(batchSql({ ...input, dryRun: false }, "00000000-0000-4000-8000-000000000001").endsWith("commit;\n"));
  assert.throws(() => batchSql(input, "bad' owner"), /verified owner/);
});

test("completed batches remain in receipt when a later request fails", async () => {
  const snapshots = [];
  let calls = 0;
  await assert.rejects(runBatches([{ rows: [row] }, { rows: [row] }], async () => {
    if (++calls === 2) throw new Error("Connection interrupted");
    return { saved: 1, outcomes: [{ status: "saved", id: "synthetic_result" }] };
  }, async (value) => snapshots.push(structuredClone(value))), /interrupted/);
  assert.equal(snapshots.at(-1).completedBatches, 1);
  assert.equal(snapshots.at(-1).saved, 1);
  assert.equal(snapshots.at(-1).completed, false);
});

test("receipt preview rejects unexpected writing responses", async () => {
  await assert.rejects(runBatches([{ rows: [row], dryRun: true }], async () => ({ saved: 1, outcomes: [] }), async () => {}), /non-writing preview/);
});

test("compact stdout omits athlete identities and detailed errors", () => {
  const result = compactSummary({ summary: summarize([row], [{ status: "error", message: "Private birthday" }]) });
  assert.equal(result.athletes, 1);
  assert.ok(!JSON.stringify(result).includes("Swimmer"));
  assert.ok(!JSON.stringify(result).includes("birthday"));
});

test("real CLI parses shared fixtures, caches unchanged inputs, filters and preserves source URLs privately", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velocity-import-cli-"));
  try {
    const file = join(dir, "synthetic.sd3"), output = join(dir, "packet.json");
    await writeFile(file, individual().bytes);
    const args = ["scripts/results/import-meet.mjs", "parse", "--file", file, "--source-url", "https://example.org/official.sd3", "--output", output, "--team", "IE:VS"];
    const first = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    assert.equal(JSON.parse(first.stdout).rows, 1);
    const packet = JSON.parse(await readFile(output, "utf8"));
    assert.equal(packet.rows[0].source.url, "https://example.org/official.sd3");
    assert.equal(packet.rows[0].athlete.dob, "2010-01-02");
    assert.equal((await stat(output)).mode & 0o777, 0o600);
    assert.ok(!first.stdout.includes("2010-01-02"));
    const cached = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(cached.status, 0, cached.stderr);
    assert.equal(JSON.parse(cached.stdout).cached, true);
    const collision = spawnSync(process.execPath, [...args, "--individual-only"], { encoding: "utf8" });
    assert.notEqual(collision.status, 0);
    assert.match(collision.stderr, /different inputs/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("preview probes an older database with zero rows and refuses to send performances", async () => {
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    requests.push(JSON.parse(body));
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ saved: 0, outcomes: [] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = await mkdtemp(join(tmpdir(), "velocity-import-preview-"));
  try {
    const parsed = await parseMeetFiles([individual()]);
    await writeFile(join(dir, "packet.json"), JSON.stringify({ schemaVersion: 1, ...parsed }));
    await writeFile(join(dir, "config.json"), JSON.stringify({ API_URL: `http://127.0.0.1:${server.address().port}`,
      PUBLISHABLE_KEY: "synthetic", OWNER_ACCESS_TOKEN: "synthetic" }));
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["scripts/results/import-meet.mjs", "preview", "--input", join(dir, "packet.json"),
        "--config", join(dir, "config.json"), "--output", join(dir, "preview.json")]);
      let stderr = "";
      child.stderr.on("data", (data) => { stderr += data; });
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /no result rows were sent/);
    assert.deepEqual(requests, [{ input: { rows: [], dryRun: true } }]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test("source acquisition verifies content, caches it, and never overwrites a changed file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velocity-source-cache-"));
  const bytes = Buffer.from("Synthetic meet export");
  const source = { id: "synthetic", kind: "zones", url: "https://example.org/results.zip", sha256: hash(bytes) };
  let calls = 0;
  const fetcher = async () => { calls++; return new Response(bytes); };
  try {
    const first = await fetchSources([source], dir, async () => {}, fetcher);
    assert.equal(first.sources[0].cached, false);
    assert.equal((await stat(first.sources[0].path)).mode & 0o777, 0o600);
    const second = await fetchSources([source], dir, async () => {}, fetcher);
    assert.equal(second.sources[0].cached, true);
    assert.equal(calls, 1);
    await writeFile(first.sources[0].path, "changed local bytes");
    await assert.rejects(fetchSources([source], dir, async () => {}, fetcher), /existing file was preserved/);
    assert.equal(await readFile(first.sources[0].path, "utf8"), "changed local bytes");
    assert.equal(calls, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("source acquisition bounds downloads and rejects HTTPS downgrade redirects", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velocity-source-limits-"));
  const source = { id: "synthetic", kind: "zones", url: "https://example.org/results.zip" };
  try {
    await assert.rejects(fetchSources([source], dir, async () => {}, async () => new Response(null,
      { status: 302, headers: { location: "http://example.org/results.zip" } })), /require HTTPS/);
    await assert.rejects(fetchSources([source], dir, async () => {}, async () => new Response("too large",
      { headers: { "content-length": String(21 * 1024 * 1024) } })), /20 MB/);
    await assert.rejects(fetchSources([source], dir, async () => {}, async () => new Response("login page",
      { headers: { "content-type": "text/html" } })), /HTML page/);
    await assert.rejects(stat(join(dir, "synthetic.zip")), /ENOENT/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("source selection validates unique IDs and rejects unknown filters", () => {
  const catalog = [
    { id: "zones-2025", kind: "zones", url: "https://example.org/zones.zip" },
    { id: "senior-2025", kind: "senior", url: "https://example.org/senior.zip" },
  ];
  assert.deepEqual(sourceSelection(catalog, [], ["zones"]).map((s) => s.id), ["zones-2025"]);
  assert.throws(() => sourceSelection(catalog, ["typo"]), /Unknown source ID/);
  assert.throws(() => sourceSelection(catalog, [], ["typo"]), /Unknown source kind/);
  assert.throws(() => sourceSelection([...catalog, catalog[0]]), /unique/);
});
