import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The migrations are the schema's history, and a fresh database applies them in
// the order their file names sort in. Two files with the same timestamp prefix
// have no order between them: a new project, a test project or a restore can
// apply them either way and end up with a schema that differs from production.
//
// This runs inside the app's own test suite, which every pull request already
// runs, so a new duplicate cannot reach main without a red build. Nothing here
// touches a database: it reads the folder.
// The tests run from the app package (npm --workspace original-site-copy run
// test), so the folder sits directly under the working directory. The second
// path is there for a run started from the repository root.
function findMigrationsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "supabase/migrations"),
    path.resolve(process.cwd(), "original-site-copy/supabase/migrations"),
  ];
  const found = candidates.find((dir) => existsSync(dir));
  if (!found) throw new Error(`Could not find the migrations folder. Looked in: ${candidates.join(", ")}`);
  return found;
}

const migrationsDir = findMigrationsDir();

// The pairs (and one triple) that were already there when this check was added.
// Renaming an applied migration rewrites history and needs the owner's decision,
// so they stay as they are and this list keeps them from spreading. Anything not
// on this list is a new collision and fails the build.
const KNOWN_DUPLICATE_PREFIXES = new Set([
  "20261212040000",
  "20261212120000",
  "20261212190000",
  "20261212210000",
  "20261212230000",
  "20261213120000",
  "20261213130000",
  "20261213220000",
  "20261215090000",
  "20261215120000",
  "20261215190000",
  "20261215210000",
  "20261215230000",
  "20261216050000",
  "20261216080000",
  "20261216180000",
  "20261221100000",
  "20261224150000",
  "20261224200000",
]);

function migrationFiles(): string[] {
  return readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

function duplicatePrefixes(): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const name of migrationFiles()) {
    const prefix = name.slice(0, 14);
    groups.set(prefix, [...(groups.get(prefix) ?? []), name]);
  }
  const duplicates = new Map<string, string[]>();
  for (const [prefix, names] of groups) {
    if (names.length > 1) duplicates.set(prefix, names);
  }
  return duplicates;
}

describe("supabase migrations", () => {
  it("has migrations to check", () => {
    expect(migrationFiles().length).toBeGreaterThan(50);
  });

  it("names every migration with a 14-digit timestamp prefix", () => {
    const bad = migrationFiles().filter((name) => !/^\d{14}_[a-z0-9_]+\.sql$/.test(name));
    expect(bad).toEqual([]);
  });

  it("does not add a timestamp prefix that another migration already uses", () => {
    const duplicates = duplicatePrefixes();
    const added = [...duplicates.entries()]
      .filter(([prefix]) => !KNOWN_DUPLICATE_PREFIXES.has(prefix))
      .map(([prefix, names]) => `${prefix}: ${names.join(", ")}`);
    expect(added).toEqual([]);
  });

  it("keeps the list of known duplicates honest", () => {
    // If a group disappears (the files were merged or renamed by a decision),
    // this fails so the list is trimmed instead of hiding a future collision.
    const duplicates = duplicatePrefixes();
    const stale = [...KNOWN_DUPLICATE_PREFIXES].filter((prefix) => !duplicates.has(prefix));
    expect(stale).toEqual([]);
  });
});
