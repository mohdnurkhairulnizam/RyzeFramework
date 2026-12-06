import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("catalog adapter archive migration", () => {
  it("adds only a nullable archive timestamp and preserves existing proposal rows and indexes", () => {
    const sqlite = new Database(":memory:");
    try {
      sqlite.exec(`
        CREATE TABLE ryze_catalog_adapter_proposals (
          id TEXT PRIMARY KEY NOT NULL,
          userId INTEGER NOT NULL,
          status TEXT NOT NULL
        );
        CREATE INDEX existing_adapter_status_idx
          ON ryze_catalog_adapter_proposals (userId, status);
        INSERT INTO ryze_catalog_adapter_proposals (id, userId, status)
          VALUES ('catalog_adapter_retained_001', 42, 'active');
      `);

      const migration = readFileSync(
        path.resolve(process.cwd(), "drizzle/sqlite/0014_catalog_adapter_archive.sql"),
        "utf8",
      );
      sqlite.exec(migration);

      expect(sqlite.prepare("SELECT id, userId, status, archivedAt FROM ryze_catalog_adapter_proposals").get()).toEqual({
        id: "catalog_adapter_retained_001",
        userId: 42,
        status: "active",
        archivedAt: null,
      });
      expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get("existing_adapter_status_idx")).toEqual({
        name: "existing_adapter_status_idx",
      });
    } finally {
      sqlite.close();
    }
  });
});
