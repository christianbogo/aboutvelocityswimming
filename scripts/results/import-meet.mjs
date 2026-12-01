import { register } from "node:module";
import { readFile, writeFile, mkdir, chmod, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve, dirname, basename } from "node:path";
import { parseArgs } from "node:util";
import { hash, summarize, compactSummary, createBatches, batchSql, runBatches } from "./import-core.mjs";
import { sourceSelection, fetchSources } from "./fetch-sources.mjs";

register("./typescript-loader.mjs", import.meta.url);
const { parseMeetFiles } = await import("../../src/lib/results/parse-file.ts");
const { validateFileRow } = await import("../../src/lib/results/validate.ts");

const help = `Meet results CLI (private files; compact stdout)
  sources [--input catalog.json] [--id zones-2025] [--kind zones]
  fetch [--input catalog.json] [--id zones-2025] [--kind zones]
        --output-dir DIR --output downloads.json
  parse --file meet.zip [--file paired.cl2] --output packet.json
        [--source-url URL per --file] [--team IE:IES] [--individual-only]
  parse --input downloads.json --id zones-2025 --output packet.json [same filters]
  preview --input packet.json --output preview.json [connection options]
  apply --input packet.json --output receipt.json [connection options]
  sql --input packet.json --output manifest.json --sql-dir DIR --owner-id UUID [--dry-run]
  summary --input packet.json-or-receipt.json
Import options: --meet-map map.json --include-representative-teams --include-historical-cuda
Connection: --config private.json with API_URL, PUBLISHABLE_KEY, OWNER_ACCESS_TOKEN;
or SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, VELOCITY_OWNER_ACCESS_TOKEN.
SQL export only prepares files. Execute each transaction using an authorized database connection.
Replaying an import uses database duplicate checks; receipts record every completed batch.
`;

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  file: { type: "string", multiple: true }, "source-url": { type: "string", multiple: true },
  team: { type: "string", multiple: true }, "individual-only": { type: "boolean" },
  id: { type: "string", multiple: true }, kind: { type: "string", multiple: true }, "output-dir": { type: "string" },
  input: { type: "string" }, output: { type: "string" }, config: { type: "string" },
  "meet-map": { type: "string" }, "sql-dir": { type: "string" }, "owner-id": { type: "string" },
  "include-representative-teams": { type: "boolean" }, "include-historical-cuda": { type: "boolean" },
  "dry-run": { type: "boolean" }, help: { type: "boolean" },
} });
const command = positionals[0];
if (values.help || !command) { console.log(help); process.exit(0); }
if (positionals.length !== 1 || !["sources", "fetch", "parse", "preview", "apply", "sql", "summary"].includes(command))
  throw new Error(help);
if (values["dry-run"] && command !== "sql") throw new Error("Use preview for a non-writing database run.");
if (!["summary", "sources"].includes(command) && !values.output) throw new Error("Choose a private --output file.");
const output = values.output && resolve(values.output);
if ([values.input, values.config, values["meet-map"], ...(values.file ?? [])].filter(Boolean)
  .some((path) => resolve(path) === output)) throw new Error("Output must not overwrite an input or credentials.");
const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const privateWrite = async (path, value, exclusive = true) => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const contents = typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n";
  if (exclusive) {
    await writeFile(path, contents, { mode: 0o600, flag: "wx" });
    await chmod(path, 0o600);
  } else {
    // Preserve the last complete receipt if the process stops during a checkpoint.
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, contents, { mode: 0o600, flag: "wx" });
      await rename(temporary, path);
    } finally { await rm(temporary, { force: true }); }
  }
};
const print = (document, extra = {}) => console.log(JSON.stringify({ ...compactSummary(document), ...extra }));

if (command === "sources" || command === "fetch") {
  const catalogPath = values.input ?? new URL("./sources.json", import.meta.url);
  const catalog = await readJson(catalogPath);
  const selected = sourceSelection(catalog, values.id ?? [], values.kind ?? []);
  if (command === "sources") {
    console.log(JSON.stringify({ sources: selected.map(({ id, kind, startsOn, endsOn }) => ({ id, kind, startsOn, endsOn })) }));
  } else {
    if (!values["output-dir"]) throw new Error("Choose an explicit private --output-dir for downloads.");
    const metadata = { sourceCatalogSha256: hash(await readFile(catalogPath)), startedAt: new Date().toISOString() };
    await privateWrite(output, { ...metadata, completed: false });
    const receipt = await fetchSources(selected, resolve(values["output-dir"]),
      async (state) => privateWrite(output, { ...metadata, ...state }, false));
    console.log(JSON.stringify({ sources: receipt.sources.length, downloaded: receipt.sources.filter((s) => !s.cached).length,
      cached: receipt.sources.filter((s) => s.cached).length, bytes: receipt.sources.reduce((n, s) => n + s.bytes, 0) }));
  }
} else if (command === "parse") {
  if (values.input) {
    if (values.file?.length || values["source-url"]?.length) throw new Error("Choose downloaded --input or explicit --file options, not both.");
    const downloads = await readJson(values.input);
    if (downloads.schemaVersion !== 1 || downloads.completed !== true || !Array.isArray(downloads.sources))
      throw new Error("Parse input must be a completed download receipt.");
    const selected = sourceSelection(downloads.sources, values.id ?? [], values.kind ?? []);
    values.file = selected.map((s) => s.path);
    values["source-url"] = selected.map((s) => s.url);
    if (values.file.some((p) => resolve(p) === output)) throw new Error("Output must not overwrite a downloaded source.");
  }
  if (!values.file?.length) throw new Error("Parse requires at least one --file.");
  const urls = values["source-url"] ?? [];
  if (urls.length && urls.length !== values.file.length)
    throw new Error("Supply one --source-url per --file, in matching order.");
  for (const url of urls) if (!["https:", "http:"].includes(new URL(url).protocol))
    throw new Error("Source URLs must use HTTP or HTTPS.");
  const files = await Promise.all(values.file.map(async (path, i) => {
    const bytes = new Uint8Array(await readFile(path));
    return { path: resolve(path), name: basename(path), bytes, sha256: hash(bytes), url: urls[i] ?? null };
  }));
  if (new Set(files.map((f) => f.name)).size !== files.length)
    throw new Error("Input files need distinct filenames for unambiguous provenance.");
  const parserFiles = ["../../src/lib/results/parse-file.ts", "../../src/lib/results/zip-integrity.ts", "../../src/lib/results/validate.ts",
    "../../src/features/swim-resources/lib/domain/date.ts", "../../src/features/swim-resources/lib/domain/relay.ts",
    "../../src/features/swim-resources/lib/domain/swim-time.ts", "../../src/features/swimming/domain/validate-standard.ts",
    "./import-core.mjs", "./import-meet.mjs"];
  const parserHash = hash(Buffer.concat(await Promise.all(parserFiles.map((p) => readFile(new URL(p, import.meta.url))))));
  const fingerprint = hash(JSON.stringify({ parserHash, files: files.map(({ name, sha256, url }) => ({ name, sha256, url })), teams: values.team ?? [], individualOnly: values["individual-only"] === true }));
  try {
    const cached = await readJson(output);
    if (cached.schemaVersion !== 1 || cached.fingerprint !== fingerprint)
      throw new Error("Output exists with different inputs. Choose a new output path.");
    print(cached, { cached: true });
    process.exit(0);
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  const parsed = await parseMeetFiles(files.map(({ name, bytes }) => ({ name, bytes })));
  const rows = parsed.rows.filter((r) => (!values["individual-only"] || r.kind === "swim") &&
    (!values.team?.length || values.team.includes(`${r.team.lscCode}:${r.team.clubCode}`)));
  for (const row of rows) {
    const source = files.find((f) => row.source.filename === f.name || row.source.filename.startsWith(f.name + "/"));
    if (source?.url) row.source.url = source.url;
  }
  const packet = { schemaVersion: 1, fingerprint, parserHash, createdAt: new Date().toISOString(),
    files: files.map(({ path, name, bytes, sha256, url }) => ({ path, name, bytes: bytes.byteLength, sha256, url })),
    excludedRows: parsed.rows.length - rows.length, rows, issues: parsed.issues,
    summary: summarize(rows, parsed.issues) };
  await privateWrite(output, packet);
  print(packet, { cached: false, excludedRows: packet.excludedRows });
} else {
  if (!values.input) throw new Error("Choose --input.");
  const packet = await readJson(values.input);
  if (command === "summary") { print(packet); process.exit(0); }
  if (packet.schemaVersion !== 1 || !Array.isArray(packet.rows)) throw new Error("Input must be a parsed meet packet.");
  const rows = [], issues = [...(packet.issues ?? [])];
  for (const row of packet.rows) {
    try {
      validateFileRow(row);
      if (row.issue) throw new Error(row.issue);
      rows.push(row);
    } catch (error) {
      issues.push({ filename: row?.source?.filename ?? "", line: row?.source?.line ?? 0,
        status: "error", message: error.message });
    }
  }
  const options = { dryRun: command === "preview" || values["dry-run"] === true,
    includeRepresentativeTeams: values["include-representative-teams"] === true,
    includeHistoricalCuda: values["include-historical-cuda"] === true,
    meetMap: values["meet-map"] ? await readJson(values["meet-map"]) : {} };
  const batches = createBatches(rows, options);
  const metadata = { schemaVersion: 1, inputSha256: hash(await readFile(values.input)),
    sourceFiles: packet.files, options, startedAt: new Date().toISOString() };
  if (command === "sql") {
    if (!values["sql-dir"]) throw new Error("Choose --sql-dir.");
    // Validate all SQL before opening output files or writing any partial export.
    const sql = batches.map((batch) => batchSql(batch, values["owner-id"]));
    await mkdir(resolve(values["sql-dir"]), { recursive: true, mode: 0o700 });
    await privateWrite(output, { ...metadata, completed: false });
    const manifest = [];
    for (let i = 0; i < sql.length; i++) {
      const path = resolve(values["sql-dir"], `${String(i + 1).padStart(4, "0")}.sql`);
      await privateWrite(path, sql[i]);
      manifest.push({ path, sha256: hash(sql[i]), rows: batches[i].rows.length });
    }
    const document = { ...metadata, completed: true, batches: manifest, issues, summary: summarize(rows, issues) };
    await privateWrite(output, document, false);
    print(document, { sqlBatches: batches.length, dryRun: options.dryRun });
  } else {
    const config = values.config ? await readJson(values.config) : {};
    const url = config.API_URL || process.env.SUPABASE_URL;
    const key = config.PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
    const token = config.OWNER_ACCESS_TOKEN || process.env.VELOCITY_OWNER_ACCESS_TOKEN;
    if (!url || !key || !token) throw new Error("Supply the API URL, publishable key, and verified owner access token. See --help; service-role credentials do not substitute for owner authentication.");
    const endpoint = new URL("/rest/v1/rpc/import_meet_results", url);
    if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)))
      throw new Error("Use HTTPS, or HTTP for a local database only.");
    const call = async (input) => {
      const response = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(60000),
        headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${token}` }, body: JSON.stringify({ input }) });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(`Import RPC failed (${response.status}): ${error.message ?? "No database error details."}`);
      }
      return response.json();
    };
    // Old database functions ignored unknown flags. Probe with no rows before
    // trusting dryRun, so preview cannot accidentally write to an older schema.
    if (options.dryRun) {
      const probe = await call({ rows: [], dryRun: true });
      if (probe.dryRun !== true || probe.saved !== 0)
        throw new Error("Database preview support is not installed; no result rows were sent.");
    }
    await privateWrite(output, { ...metadata, completed: false });
    const receipt = await runBatches(batches, call,
      async (state) => privateWrite(output, { ...metadata, ...state, summary: summarize(rows, state.outcomes) }, false), issues);
    print({ ...receipt, summary: summarize(rows, receipt.outcomes) });
    if (receipt.outcomes.some((o) => o.status === "error")) process.exitCode = 2;
  }
}
