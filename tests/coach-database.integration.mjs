import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { localDatabaseContainer } from "../scripts/local-supabase.mjs";

test("Coach database authorization and live snapshot", () => {
  const container = localDatabaseContainer();
  const database = `coach_test_${process.pid}`;
  const label = execFileSync("docker", ["inspect", "--format", '{{index .Config.Labels "com.supabase.cli.project"}}', container], { encoding: "utf8" }).trim();
  assert.ok(label && label !== "<no value>", "Tests require a local Supabase container.");
  const query = (db, sql) => execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", timeout: 60_000 });
  query("postgres", `create database ${database};`);
  try {
    const setup = readFileSync(new URL("./coach-database.setup.sql", import.meta.url), "utf8");
    const migration = readFileSync(new URL("../supabase/migrations/20261201192759_coach_meet_reports.sql", import.meta.url), "utf8");
    const ageMigration = readFileSync(new URL("../supabase/migrations/20261201224916_coach_snapshot_meet_ages_and_scm.sql", import.meta.url), "utf8");
    const migrationDirectory = new URL("../supabase/migrations/", import.meta.url);
    const rosterMigrationName = readdirSync(migrationDirectory).find(name => name.endsWith("_coach_snapshot_roster_scans.sql"));
    assert.ok(rosterMigrationName, "The Coach roster-scan migration must be included in database tests.");
    const rosterMigration = readFileSync(new URL(rosterMigrationName, migrationDirectory), "utf8");
    const assertions = readFileSync(new URL("./coach-database.integration.sql", import.meta.url), "utf8");
    assert.match(query(database, [setup, migration, ageMigration, rosterMigration, assertions].join("\n")), /Coach database passed/);
  } finally {
    query("postgres", `drop database ${database};`);
  }
});
