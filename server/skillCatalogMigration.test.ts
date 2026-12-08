import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("skill catalog SQLite migration", () => {
  it("adds catalog metadata and lifecycle events without rewriting existing registry revisions", () => {
    const sqlite = new Database(":memory:");
    try {
      sqlite.pragma("foreign_keys = ON");
      sqlite.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY);
        INSERT INTO users (id) VALUES (42);
        CREATE TABLE ryze_skill_registry_revisions (
          id TEXT PRIMARY KEY NOT NULL, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          ownerScope TEXT NOT NULL, skillId TEXT NOT NULL, name TEXT NOT NULL, tier TEXT NOT NULL,
          revision TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'proposed', description TEXT NOT NULL,
          permissions TEXT NOT NULL DEFAULT '[]', dependencies TEXT NOT NULL DEFAULT '[]',
          inputContract TEXT NOT NULL DEFAULT '{}', outputContract TEXT NOT NULL DEFAULT '{}',
          contentHash TEXT NOT NULL, previousRevision TEXT, validationStatus TEXT NOT NULL DEFAULT 'not-run',
          validationEvidence TEXT, ownerApprovalId TEXT, ownerApprovalAt INTEGER,
          createdAt INTEGER NOT NULL DEFAULT 1, updatedAt INTEGER NOT NULL DEFAULT 1,
          UNIQUE (userId, skillId, revision)
        );
        INSERT INTO ryze_skill_registry_revisions (id, userId, ownerScope, skillId, name, tier, revision, status, description, contentHash)
        VALUES ('legacy-rev', 42, 'owner:42', 'legacy-skill', 'Legacy', 'evolving', 'v1', 'active', 'Existing metadata-only row', '${"a".repeat(64)}');
      `);
      const migration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0019_skill_catalog_lifecycle.sql"), "utf8");
      sqlite.exec(migration);
      const row = sqlite.prepare("SELECT id, status, sourceCatalog, sourceHash, activationMode, instructionContent FROM ryze_skill_registry_revisions WHERE id = ?").get("legacy-rev");
      expect(row).toEqual({ id: "legacy-rev", status: "active", sourceCatalog: null, sourceHash: null, activationMode: "declarative", instructionContent: "" });
      expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get("ryze_skill_registry_events")).toEqual({ name: "ryze_skill_registry_events" });
      expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get("ryze_skill_registry_events_owner_skill_idx")).toEqual({ name: "ryze_skill_registry_events_owner_skill_idx" });
      expect(() => sqlite.prepare("INSERT INTO ryze_skill_registry_events (id, userId, ownerScope, skillId, revision, action) VALUES (?, ?, ?, ?, ?, ?)").run("bad", 42, "owner:42", "legacy-skill", "v1", "execute")).toThrow();
    } finally {
      sqlite.close();
    }
  });
});
