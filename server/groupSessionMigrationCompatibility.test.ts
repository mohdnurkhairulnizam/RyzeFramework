import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { afterEach, describe, expect, it } from "vitest";
import { migrateRyzeDatabase, runRyzeMigrations } from "./db";

const migrationsFolder = path.resolve(process.cwd(), "drizzle/sqlite");
const journal = JSON.parse(readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as {
  entries: Array<{ tag: string; when: number }>;
};
const governedGroups = journal.entries.find((entry) => entry.tag === "0020_governed_telegram_groups")!;
const migrations = readMigrationFiles({ migrationsFolder });
const governedGroupsIndex = migrations.findIndex((entry) => entry.folderMillis === governedGroups.when);

const databases: Database.Database[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

function makeDatabase() {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  return { sqlite, db: drizzle(sqlite) };
}

describe("Telegram group-session migration compatibility", () => {
  it("applies governed-group migration 0020 before reconciling a pre-existing session column", () => {
    const { sqlite, db } = makeDatabase();
    runRyzeMigrations(db, migrations.slice(0, governedGroupsIndex), migrationsFolder);
    sqlite.exec("ALTER TABLE `ryze_sessions` ADD COLUMN `telegramGroupChatId` text");
    sqlite.prepare("INSERT INTO users(id, openId) VALUES (?, ?)").run(1, "legacy-owner");
    sqlite.prepare("INSERT INTO ryze_sessions(id, userId, name, telegramGroupChatId) VALUES (?, ?, ?, ?)")
      .run("legacy-group-session", 1, "Legacy group", "-1001234567890");
    sqlite.exec("CREATE UNIQUE INDEX `ryze_sessions_telegram_group_uq` ON `ryze_sessions` (`userId`,`telegramGroupChatId`) WHERE `telegramGroupChatId` IS NOT NULL");

    migrateRyzeDatabase(db, sqlite, migrationsFolder);

    expect(sqlite.prepare("SELECT telegramGroupChatId FROM ryze_sessions WHERE id = ?")
      .get("legacy-group-session")).toEqual({ telegramGroupChatId: "-1001234567890" });
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ryze_telegram_groups'")
      .get()).toEqual({ name: "ryze_telegram_groups" });
    expect(sqlite.pragma("index_list('ryze_sessions')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "ryze_sessions_telegram_group_uq", unique: 1, partial: 1 }),
    ]));
    expect(sqlite.prepare("SELECT created_at FROM __drizzle_migrations WHERE created_at = ?")
      .get(journal.entries.find((entry) => entry.tag === "0021_telegram_group_sessions")!.when))
      .toEqual({ created_at: journal.entries.find((entry) => entry.tag === "0021_telegram_group_sessions")!.when });
  });

  it("adds the group-session column on fresh databases after preceding migrations create ryze_sessions", () => {
    const { sqlite, db } = makeDatabase();
    migrateRyzeDatabase(db, sqlite, migrationsFolder);
    expect(sqlite.pragma("table_info('ryze_sessions')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "telegramGroupChatId", type: "TEXT" }),
    ]));
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ryze_telegram_groups'")
      .get()).toEqual({ name: "ryze_telegram_groups" });
  });

  it("repairs a legacy partial unique index with the wrong owner/group scope without changing session data", () => {
    const { sqlite, db } = makeDatabase();
    runRyzeMigrations(db, migrations.slice(0, governedGroupsIndex), migrationsFolder);
    sqlite.exec("ALTER TABLE `ryze_sessions` ADD COLUMN `telegramGroupChatId` text");
    sqlite.prepare("INSERT INTO users(id, openId) VALUES (?, ?)").run(1, "legacy-owner");
    sqlite.prepare("INSERT INTO ryze_sessions(id, userId, name, telegramGroupChatId) VALUES (?, ?, ?, ?)")
      .run("legacy-group-session", 1, "Legacy group", "-1001234567890");
    sqlite.exec("CREATE UNIQUE INDEX `ryze_sessions_telegram_group_uq` ON `ryze_sessions` (`telegramGroupChatId`) WHERE `telegramGroupChatId` IS NOT NULL");

    migrateRyzeDatabase(db, sqlite, migrationsFolder);

    expect(sqlite.prepare("SELECT telegramGroupChatId FROM ryze_sessions WHERE id = ?")
      .get("legacy-group-session")).toEqual({ telegramGroupChatId: "-1001234567890" });
    expect(sqlite.pragma("index_info('ryze_sessions_telegram_group_uq')").map((column: { name: string }) => column.name))
      .toEqual(["userId", "telegramGroupChatId"]);
    expect(sqlite.pragma("index_list('ryze_sessions')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "ryze_sessions_telegram_group_uq", unique: 1, partial: 1 }),
    ]));
  });
});
