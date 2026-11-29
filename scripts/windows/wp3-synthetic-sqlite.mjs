import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve, sep } from "node:path";
import Database from "better-sqlite3";

const [, , operation, inputPath] = process.argv;
if (!new Set(["create", "fingerprint"]).has(operation) || !inputPath) {
  throw new Error("Usage: wp3-synthetic-sqlite.mjs <create|fingerprint> <synthetic-temp-db>");
}

const temporaryRoot = realpathSync(tmpdir()) + sep;
const databasePath = resolve(inputPath);
const realParent = realpathSync(dirname(databasePath));
const pathParts = realParent.split(/[\\/]/);
if (!realParent.toLowerCase().startsWith(temporaryRoot.toLowerCase()) ||
    !pathParts.some((part) => part.startsWith("RyzeWP3Synthetic-")) ||
    basename(databasePath) !== "unrelated-synthetic.sqlite") {
  throw new Error("Refusing SQLite access outside the generated WP-3 synthetic temp workspace.");
}
if (operation === "create" && existsSync(databasePath)) {
  throw new Error("Refusing to overwrite an existing synthetic SQLite file.");
}
if (operation === "fingerprint" && !existsSync(databasePath)) {
  throw new Error("Synthetic SQLite sentinel is missing.");
}

const database = operation === "create"
  ? new Database(databasePath)
  : new Database(databasePath, { readonly: true, fileMustExist: true });
try {
  if (operation === "create") {
    database.pragma("journal_mode = DELETE");
    database.exec("CREATE TABLE unrelated_synthetic (id TEXT PRIMARY KEY, value TEXT NOT NULL)");
    database.prepare("INSERT INTO unrelated_synthetic (id, value) VALUES (?, ?)")
      .run("fixture-only", "unchanged-synthetic-sentinel");
  }
  const integrityCheck = database.pragma("integrity_check", { simple: true });
  const rows = database.prepare("SELECT id, value FROM unrelated_synthetic ORDER BY id").all();
  const sha256 = createHash("sha256").update(JSON.stringify(rows), "utf8").digest("hex");
  if (integrityCheck !== "ok" || rows.length !== 1 || rows[0].id !== "fixture-only" ||
      rows[0].value !== "unchanged-synthetic-sentinel") {
    throw new Error("Synthetic SQLite sentinel failed its integrity or content check.");
  }
  process.stdout.write(JSON.stringify({
    status: "PASS",
    integrityCheck,
    rowCount: rows.length,
    sha256,
    syntheticOnly: true,
  }));
} finally {
  database.close();
}
