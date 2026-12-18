import { readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { migrateRyzeDatabase } from "./db";

describe("durable approval expiry migration", () => {
  let sqlite: Database.Database | null = null;

  afterEach(() => {
    sqlite?.close();
    sqlite = null;
  });

  it("backfills existing requests to a finite 15-minute expiry and adds an expiry index", () => {
    sqlite = new Database(":memory:");
    sqlite.exec("CREATE TABLE users (id INTEGER PRIMARY KEY);");
    sqlite.exec("INSERT INTO users (id) VALUES (7);");
    const oldMigration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0011_durable_approval_requests.sql"), "utf8");
    const expiryMigration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0031_approval_request_expiry.sql"), "utf8");
    sqlite.exec(oldMigration.replaceAll("--> statement-breakpoint", ""));
    sqlite.prepare("INSERT INTO ryze_approval_requests (id,userId,sessionId,toolName,risk,inputDigest,requestedAt,status) VALUES (?,?,?,?,?,?,?,?)")
      .run("approval_legacy", 7, "session_legacy", "ryze_write", "L2_CONTROLLED_EXECUTION", "digest", 1_000, "approved");

    sqlite.exec(expiryMigration.replaceAll("--> statement-breakpoint", ""));

    const row = sqlite.prepare("SELECT expiresAt FROM ryze_approval_requests WHERE id = ?").get("approval_legacy") as { expiresAt: number };
    expect(row.expiresAt).toBe(1_000 + 15 * 60 * 1000);
    const indexes = sqlite.pragma("index_list('ryze_approval_requests')") as Array<{ name: string }>;
    expect(indexes.some(index => index.name === "ryze_approval_requests_expiry_idx")).toBe(true);
  });

  it("applies all 33 journaled migrations through the production runner on a fresh database", () => {
    sqlite = new Database(":memory:");
    const migrationsFolder = path.resolve(process.cwd(), "drizzle/sqlite");
    const journal = JSON.parse(readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as { entries: Array<{ tag: string; when: number }> };

    migrateRyzeDatabase(drizzle(sqlite), sqlite, migrationsFolder);

    expect(journal.entries).toHaveLength(33);
    expect(journal.entries.at(-1)?.tag).toBe("0032_planner_opencode_sessions");
    const applied = sqlite.prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at").all() as Array<{ created_at: number }>;
    expect(applied).toHaveLength(33);
    expect(applied.some(migration => migration.created_at === journal.entries.at(-1)?.when)).toBe(true);
    expect(sqlite.pragma("table_info('ryze_approval_requests')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "expiresAt", type: "INTEGER" }),
    ]));
    expect(sqlite.pragma("index_list('ryze_approval_requests')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "ryze_approval_requests_expiry_idx" }),
    ]));
    expect(sqlite.pragma("table_info('ryze_planner_opencode_sessions')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "contractId", type: "TEXT" }),
      expect.objectContaining({ name: "openCodeSessionId", type: "TEXT" }),
    ]));
    expect(sqlite.pragma("index_list('ryze_planner_opencode_sessions')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "ryze_planner_opencode_sessions_opencode_id_uq", unique: 1 }),
    ]));
  });
});
