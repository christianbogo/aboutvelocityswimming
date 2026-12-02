import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const container =
  process.env.VELOCITY_DATA_TEST_CONTAINER ??
  "supabase_db_aboutvelocityswimming";
assert.match(container, /^supabase_db_[a-z0-9_-]+$/i);
test("owner management, stale edits, projections, partial imports and safe retries", () => {
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
    ],
    {
      input: readFileSync("tests/fixtures/results/direct-management.sql"),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
});
test("representative imports require verified Velocity identity and previews roll back every effect", () => {
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
    ],
    {
      input: readFileSync("tests/fixtures/results/representative-import.sql"),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
});
test("owner record filters apply before pagination and compose across fields", () => {
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
    ],
    {
      input: readFileSync("tests/fixtures/results/list-filters.sql"),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
});
