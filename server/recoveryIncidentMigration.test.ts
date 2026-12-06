import { readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

describe("recovery incident migration", () => {
  it("enforces owner scope, bounded service/state values, and append-only records", () => {
    const sqlite = new Database(":memory:");
    try {
      sqlite.exec("CREATE TABLE users (id INTEGER PRIMARY KEY);");
      sqlite.prepare("INSERT INTO users (id) VALUES (?)").run(1);
      const migration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0015_watchdog_recovery_incidents.sql"), "utf8");
      sqlite.exec(migration);
      sqlite.prepare(`INSERT INTO ryze_recovery_incidents
        (incidentId, userId, serviceKey, state, attempt, startedAt, finishedAt, probeStatus, httpCode, pid, installedRevision, diagnosticRef, notificationStatus)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        "incident-test-1", 1, "ryze", "recovered", 1, "2026-12-06T00:00:00Z", "2026-12-06T00:00:02Z", "healthy", 200, 123, "a1b2c3d4", "incident-1.json", "not_configured",
      );
      expect(() => sqlite.prepare("UPDATE ryze_recovery_incidents SET state='rollback_required' WHERE incidentId='incident-test-1'").run()).toThrow(/append-only/);
      expect(() => sqlite.prepare("DELETE FROM ryze_recovery_incidents WHERE incidentId='incident-test-1'").run()).toThrow(/append-only/);
      expect(() => sqlite.prepare(`INSERT INTO ryze_recovery_incidents
        (incidentId, userId, serviceKey, state, attempt, startedAt, finishedAt, probeStatus, installedRevision, diagnosticRef, notificationStatus)
        VALUES ('bad-service', 1, 'other', 'recovered', 0, 'a', 'b', 'healthy', 'unknown', 'incident.json', 'not_configured')`).run()).toThrow();
      expect(sqlite.prepare("SELECT incidentId FROM ryze_recovery_incidents WHERE userId=1").all()).toEqual([{ incidentId: "incident-test-1" }]);
    } finally {
      sqlite.close();
    }
  });
});
