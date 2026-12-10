import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { localDatabaseContainer } from "../scripts/local-supabase.mjs";

test("public Standards visibility is persisted and writable only by Admin staff", () => {
  const container = localDatabaseContainer();
  const label = execFileSync("docker", [
    "inspect", "--format", '{{index .Config.Labels "com.supabase.cli.project"}}', container,
  ], { encoding: "utf8", timeout: 20_000 }).trim();
  assert.ok(label && label !== "<no value>", "Tests require a labeled local Supabase database.");
  const output = execFileSync("docker", [
    "exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1",
  ], {
    input: readFileSync(new URL("./standards-visibility.integration.sql", import.meta.url), "utf8"),
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.match(output, /Standards visibility permissions and persistence passed/);
});
