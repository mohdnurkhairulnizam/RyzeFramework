import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { reconcileTelegramGroupSessionMigration } from "./db";

const migrationsFolder = path.resolve(process.cwd(), "drizzle/sqlite");
const journal = JSON.parse(readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as {
  entries: Array<{ tag: string; when: number }>;
};
const migrationIndex = journal.entries.findIndex((entry) => entry.tag === "0021_telegram_group_sessions");
const migration = journal.entries[migrationIndex]!;
const previous = journal.entries[migrationIndex - 1]!;

const databases: Database.Database[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

function makeDatabase(withGroupColumn: boolean) {
  const database = new Database(":memory:");
  databases.push(database);
  database.exec(`CREATE TABLE ryze_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    userId INTEGER NOT NULL,
    ${withGroupColumn ? "telegramGroupChatId TEXT" : "name TEXT NOT NULL"}
  );
  CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC);
  INSERT INTO __drizzle_migrations(hash, created_at) VALUES ('prior-migration', ${previous.when});`);
  return database;
}

describe("Telegram group-session migration compatibility", () => {
  it("records an already-present column, creates its scoped index, and preserves existing group session data", () => {
    const database = makeDatabase(true);
    database.prepare("INSERT INTO ryze_sessions(id, userId, telegramGroupChatId) VALUES (?, ?, ?)")
      .run("legacy-group-session", 1, "-1001234567890");

    expect(reconcileTelegramGroupSessionMigration(database, migrationsFolder)).toBe(true);
    expect(database.prepare("SELECT telegramGroupChatId FROM ryze_sessions WHERE id = ?")
      .get("legacy-group-session")).toEqual({ telegramGroupChatId: "-1001234567890" });
    expect(database.pragma("index_list('ryze_sessions')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "ryze_sessions_telegram_group_uq", unique: 1, partial: 1 }),
    ]));
    expect(database.prepare("SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1")
      .get()).toEqual({
      hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      created_at: migration.when,
    });
    expect(reconcileTelegramGroupSessionMigration(database, migrationsFolder)).toBe(true);
    expect(database.prepare("SELECT count(*) AS count FROM ryze_sessions").get()).toEqual({ count: 1 });
  });

  it("leaves fresh databases to the normal sequential migration", () => {
    const database = makeDatabase(false);
    expect(reconcileTelegramGroupSessionMigration(database, migrationsFolder)).toBe(false);
    expect(database.prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1")
      .get()).toEqual({ created_at: previous.when });
  });
});
