import { createHash } from "node:crypto";

export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const meetKey = (row) => `${row.meet.name}|${row.meet.startsOn}`;
const count = (items, key) => {
  const result = {};
  for (const item of items) {
    const value = key(item);
    result[value] = (result[value] ?? 0) + 1;
  }
  return result;
};

export function summarize(rows, outcomes = []) {
  return {
    rows: rows.length,
    meets: count(rows, meetKey),
    teams: count(rows, (r) => `${r.team.lscCode}:${r.team.clubCode}`),
    athletes: count(rows.filter((r) => r.athlete), (r) =>
      `${r.athlete.last}, ${r.athlete.first} (${r.athlete.gender})`),
    kinds: count(rows, (r) => r.kind),
    outcomes: count(outcomes, (r) => r.status),
  };
}

export function compactSummary(document) {
  const summary = document.summary ?? summarize(document.rows ?? [], document.outcomes ?? []);
  return {
    rows: summary.rows,
    meets: Object.keys(summary.meets).length,
    teams: summary.teams,
    athletes: Object.keys(summary.athletes).length,
    kinds: summary.kinds,
    outcomes: summary.outcomes,
    ...(document.saved !== undefined ? { saved: document.saved } : {}),
    ...(document.wouldSave !== undefined ? { wouldSave: document.wouldSave } : {}),
  };
}

export function createBatches(rows, options = {}) {
  const groups = new Map();
  const mapping = options.meetMap ?? {};
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping))
    throw new Error("Meet map must be an object keyed by meet name|start date.");
  for (const [key, value] of Object.entries(mapping)) {
    if (!rows.some((r) => meetKey(r) === key)) throw new Error(`Unknown meet map key: ${key}`);
    if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(value))
      throw new Error("Meet map values must be existing meet IDs.");
  }
  for (const row of rows) {
    const key = JSON.stringify([meetKey(row), row.kind, row.distance, row.stroke, row.course]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const batches = [];
  for (const group of groups.values()) {
    const envelope = {
      meetId: mapping[meetKey(group[0])] ?? null,
      includeRepresentativeTeams: options.includeRepresentativeTeams === true,
      includeHistoricalCuda: options.includeHistoricalCuda === true,
      dryRun: options.dryRun === true,
    };
    let current = [];
    for (const row of group) {
      const candidate = [...current, row];
      if (candidate.length > 50 || Buffer.byteLength(JSON.stringify({ ...envelope, rows: candidate })) > 1000000) {
        if (!current.length) throw new Error("One result exceeds the bounded request size.");
        batches.push({ ...envelope, rows: current });
        current = [];
      }
      current.push(row);
      if (Buffer.byteLength(JSON.stringify({ ...envelope, rows: current })) > 1000000)
        throw new Error("One result exceeds the bounded request size.");
    }
    if (current.length) batches.push({ ...envelope, rows: current });
  }
  return batches;
}

export function batchSql(input, ownerId) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(ownerId ?? ""))
    throw new Error("SQL export requires --owner-id with the verified owner's UUID.");
  // SQL string literals, not shell quoting. User data cannot escape the payload.
  const payload = JSON.stringify(input).replaceAll("'", "''");
  return `begin;\nset local role authenticated;\nselect set_config('request.jwt.claim.sub', '${ownerId}', true);\nselect public.import_meet_results('${payload}'::jsonb) as receipt;\n${input.dryRun ? "rollback" : "commit"};\n`;
}

export async function runBatches(batches, call, checkpoint, initialOutcomes = []) {
  const receipt = { completed: false, completedBatches: 0, batches: batches.length,
    saved: 0, wouldSave: 0, outcomes: [...initialOutcomes], batchReceipts: [] };
  await checkpoint(receipt);
  for (const input of batches) {
    try {
      const result = await call(input);
      if (!result || !Array.isArray(result.outcomes) || typeof result.saved !== "number")
        throw new Error("Invalid import response; inspect the database before retrying.");
      if (input.dryRun && (result.dryRun !== true || result.saved !== 0))
        throw new Error("Database does not support the requested non-writing preview.");
      receipt.saved += result.saved;
      receipt.wouldSave += result.wouldSave ?? 0;
      receipt.outcomes.push(...result.outcomes);
      receipt.batchReceipts.push({ sha256: hash(JSON.stringify(input)), ...result });
      receipt.completedBatches++;
      await checkpoint(receipt);
    } catch (error) {
      receipt.error = error instanceof Error ? error.message : String(error);
      await checkpoint(receipt);
      throw error;
    }
  }
  receipt.completed = true;
  await checkpoint(receipt);
  return receipt;
}
