import { readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

describe("Telegram sub-admin migrations", () => {
  it("applies migrations 0015–0018 on a fresh SQLite schema without replacing recovery history", () => {
    const sqlite = new Database(":memory:");
    try {
      sqlite.pragma("foreign_keys = ON");
      sqlite.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY);
        CREATE TABLE ryze_sessions (
          id TEXT PRIMARY KEY,
          userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
        );
        INSERT INTO users (id) VALUES (1);
        INSERT INTO ryze_sessions (id, userId) VALUES ('owner-session', 1);
      `);
      const apply = (name: string) => sqlite.exec(readFileSync(path.resolve(process.cwd(), `drizzle/sqlite/${name}`), "utf8"));
      apply("0015_watchdog_recovery_incidents.sql");
      sqlite.prepare(`INSERT INTO ryze_recovery_incidents
        (incidentId, userId, serviceKey, state, attempt, startedAt, finishedAt, probeStatus, installedRevision, diagnosticRef, notificationStatus)
        VALUES ('keep-this-incident', 1, 'ryze', 'recovered', 1, 'start', 'finish', 'healthy', 'abc123', 'incident.json', 'not_configured')`).run();
      apply("0016_fearless_storm.sql");
      apply("0017_flashy_lizard.sql");
      apply("0018_slim_wasp.sql");

      expect(sqlite.prepare("SELECT incidentId FROM ryze_recovery_incidents").all()).toEqual([{ incidentId: "keep-this-incident" }]);
      const columns = sqlite.prepare("PRAGMA table_info(ryze_sessions)").all() as Array<{ name: string }>;
      expect(columns.map(column => column.name)).toContain("telegramSubadminId");
      expect(columns.map(column => column.name)).toContain("telegramSubadminVersion");
      sqlite.prepare(`INSERT INTO ryze_telegram_subadmins (userId, telegramUserId, displayName, permission) VALUES (1, '12345', 'Helper', 'assistant')`).run();
      expect(() => sqlite.prepare(`INSERT INTO ryze_telegram_subadmins (userId, telegramUserId, displayName, permission) VALUES (1, '0123', 'Invalid', 'assistant')`).run()).toThrow();
      expect(() => sqlite.prepare(`INSERT INTO ryze_telegram_subadmins (userId, telegramUserId, displayName, permission) VALUES (1, '23456', 'Helper', 'admin')`).run()).toThrow();
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      sqlite.close();
    }
  });

  it("preserves sub-admin records and accepts numeric IDs or legacy usernames", () => {
    const sqlite = new Database(":memory:");
    try {
      sqlite.pragma("foreign_keys = ON");
      sqlite.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY);
        CREATE TABLE ryze_sessions (id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE);
        INSERT INTO users (id) VALUES (1);
        INSERT INTO ryze_sessions (id, userId) VALUES ('owner-session', 1);
      `);
      const apply = (name: string) => sqlite.exec(readFileSync(path.resolve(process.cwd(), `drizzle/sqlite/${name}`), "utf8"));
      apply("0015_watchdog_recovery_incidents.sql");
      apply("0016_fearless_storm.sql");
      apply("0017_flashy_lizard.sql");
      apply("0018_slim_wasp.sql");
      sqlite.prepare(`INSERT INTO ryze_telegram_subadmins (userId, telegramUserId, displayName, permission) VALUES (1, '12345', 'Numeric helper', 'assistant')`).run();

      apply("0022_telegram_subadmin_username_compat.sql");

      sqlite.prepare(`INSERT INTO ryze_telegram_subadmins (userId, telegramUserId, displayName, permission) VALUES (1, '@legacyhelper', 'Legacy helper', 'assistant')`).run();
      expect(sqlite.prepare("SELECT telegramUserId, displayName FROM ryze_telegram_subadmins ORDER BY id").all()).toEqual([
        { telegramUserId: "12345", displayName: "Numeric helper" },
        { telegramUserId: "@legacyhelper", displayName: "Legacy helper" },
      ]);
      expect(sqlite.pragma("index_list('ryze_telegram_subadmins')")).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "ryze_telegram_subadmins_owner_tg_active_uq", unique: 1, partial: 1 }),
        expect.objectContaining({ name: "ryze_telegram_subadmins_owner_status_idx", unique: 0 }),
      ]));
      expect(sqlite.pragma("foreign_key_list('ryze_telegram_subadmins')")).toEqual(expect.arrayContaining([
        expect.objectContaining({ table: "users", from: "userId", to: "id", on_delete: "CASCADE" }),
      ]));
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      sqlite.close();
    }
  });
});
