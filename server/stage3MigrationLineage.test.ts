import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { migrateRyzeDatabase, runRyzeMigrations } from "./db";

const folder = path.resolve(process.cwd(), "drizzle/sqlite");
const migrations = readMigrationFiles({ migrationsFolder: folder });

function assertCurrentSchema(sqlite: Database.Database) {
  expect(sqlite.prepare("SELECT COUNT(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: 40 });
  expect(sqlite.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);
  expect(sqlite.pragma("table_info('ryze_local_ai_preferences')")).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "providerMode", type: "TEXT", notnull: 1, dflt_value: "'AUTO'" }),
  ]));
  expect(sqlite.pragma("table_info('ryze_sessions')")).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "telegramPrivateChatId", type: "TEXT" }),
  ]));
  for (const name of ["ryze_automations", "ryze_subagents", "ryze_local_ai_models", "ryze_recovery_incidents"]) {
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)).toEqual({ name });
  }
}

describe("Stage 3 SQLite migration lineage", () => {
  it("applies all forty migrations to an isolated fresh database and is idempotent", () => {
    const sqlite = new Database(":memory:");
    try {
      const db = drizzle(sqlite);
      expect(migrations).toHaveLength(40);
      migrateRyzeDatabase(db, sqlite, folder);
      assertCurrentSchema(sqlite);
      migrateRyzeDatabase(db, sqlite, folder);
      assertCurrentSchema(sqlite);
    } finally { sqlite.close(); }
  });

  it("upgrades the gptWS6 35-migration lineage without erasing newer valid memory", () => {
    const sqlite = new Database(":memory:");
    try {
      const db = drizzle(sqlite);
      runRyzeMigrations(db, migrations.slice(0, 20), folder);
      // Historical gptWS6 installs predated the migration that creates this
      // nullable group-session column, while the index migration followed it.
      sqlite.exec("ALTER TABLE `ryze_sessions` ADD COLUMN `telegramGroupChatId` text");
      runRyzeMigrations(db, migrations.slice(20, 35), folder);
      sqlite.prepare("INSERT INTO users(id, openId) VALUES (?, ?)").run(1, "synthetic-stage3-owner");
      // Retain a valid existing memory row without invoking any restoration path.
      sqlite.prepare("INSERT INTO ryze_memory(id, userId, scope, kind, content, tags, outcome) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run("synthetic-newer-memory", 1, "private", "experience", "Retain current-lineage record", "[]", "NEUTRAL");
      migrateRyzeDatabase(db, sqlite, folder);
      assertCurrentSchema(sqlite);
      expect(sqlite.prepare("SELECT id, content FROM ryze_memory WHERE userId = 1").all()).toEqual([
        { id: "synthetic-newer-memory", content: "Retain current-lineage record" },
      ]);
    } finally { sqlite.close(); }
  });
});
