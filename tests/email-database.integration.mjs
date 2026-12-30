import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import test from "node:test";
import { localDatabaseContainer } from "../scripts/local-supabase.mjs";

const psql = ["-X", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-q"];
const options = { encoding: "utf8", timeout: 60_000 };

// CI already runs local Supabase. Create a separate empty database, with no
// copies of existing auth records or campaigns and no reset of the project.
function inLocalSupabase(sql) {
  const container = localDatabaseContainer();
  const project = execFileSync("docker", [
    "inspect", "--format", '{{index .Config.Labels "com.supabase.cli.project"}}', container,
  ], options).trim();
  assert.equal(container, `supabase_db_${project}`, "Expected the local Supabase database.");
  const database = `email_test_${randomUUID().replaceAll("-", "")}`;
  const query = (db, input) => execFileSync("docker", [
    "exec", "-i", container, "psql", ...psql, "-d", db,
  ], { ...options, input });
  // Check the local Auth schema and permission to read its columns without
  // retrieving a single account or session. Fixtures stay in the empty DB.
  query("postgres", "select auth.uid(), auth.jwt(), s.id, s.user_id, s.not_after from auth.sessions s where false;");
  query("postgres", `create database ${database};`);
  try {
    return query(database, sql);
  } finally {
    query("postgres", `drop database ${database};`);
  }
}

// Without Docker, point VELOCITY_TEST_PG_BIN at PostgreSQL's bin directory.
// This starts a disposable cluster accessible only via its own private socket.
function inTemporaryCluster(bin, sql) {
  assert.ok(isAbsolute(bin));
  const root = mkdtempSync(join(tmpdir(), "velocity-email-"));
  const run = (name, args, input) => execFileSync(join(bin, name), args, {
    ...options, input, env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  try {
    run("initdb", ["-D", root, "-U", "postgres", "--no-locale", "-E", "UTF8",
      "--auth-local=trust", "--auth-host=reject", "--no-sync"]);
    run("pg_ctl", ["-D", root, "-l", join(root, "log"), "-o",
      "-c listen_addresses='' -c unix_socket_directories='.'", "-w", "start"]);
    return run("psql", [...psql, "-h", root, "-d", "postgres"], [
      "create role anon; create role authenticated; create role service_role bypassrls;",
      sql,
    ].join("\n"));
  } finally {
    if (existsSync(join(root, "postmaster.pid"))) {
      run("pg_ctl", ["-D", root, "-w", "-m", "fast", "stop"]);
    }
    rmSync(root, { recursive: true });
  }
}

test("Email campaigns enforce live owner, scoped token, validation and revision checks", () => {
  const sql = [
    "./email-database.setup.sql",
    "../supabase/migrations/20261230181511_private_email_campaigns.sql",
    "./email-database.integration.sql",
  ].map(file => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");
  const bin = process.env.VELOCITY_TEST_PG_BIN;
  const result = bin ? inTemporaryCluster(bin, sql) : inLocalSupabase(sql);
  assert.match(result, /Email database passed/);
});
