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

  it("preserves legacy requests as unbound while adding finite expiry and planner identity constraints", () => {
    sqlite = new Database(":memory:");
    sqlite.exec("CREATE TABLE users (id INTEGER PRIMARY KEY);");
    sqlite.exec("INSERT INTO users (id) VALUES (7);");
    const oldMigration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0011_durable_approval_requests.sql"), "utf8");
    const expiryMigration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0031_approval_request_expiry.sql"), "utf8");
    const plannerIdentityMigration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0033_approval_planner_identity.sql"), "utf8");
    sqlite.exec(oldMigration.replaceAll("--> statement-breakpoint", ""));
    sqlite.prepare("INSERT INTO ryze_approval_requests (id,userId,sessionId,toolName,risk,inputDigest,requestedAt,status) VALUES (?,?,?,?,?,?,?,?)")
      .run("approval_legacy", 7, "session_legacy", "ryze_write", "L2_CONTROLLED_EXECUTION", "digest", 1_000, "approved");
    sqlite.prepare("INSERT INTO ryze_approval_requests (id,userId,sessionId,toolName,risk,inputDigest,requestedAt,status) VALUES (?,?,?,?,?,?,?,?)")
      .run("approval_planner_legacy", 7, "opencode_legacy", "ryze_write", "L2_CONTROLLED_EXECUTION", "planner-digest", 2_000, "pending");

    sqlite.exec(expiryMigration.replaceAll("--> statement-breakpoint", ""));
    sqlite.exec(`CREATE TABLE ryze_planner_contracts (contractId TEXT PRIMARY KEY, ownerId INTEGER NOT NULL, taskId TEXT NOT NULL, sessionId TEXT NOT NULL, contractDigest TEXT NOT NULL);
      CREATE TABLE ryze_planner_opencode_sessions (contractId TEXT PRIMARY KEY, ownerId INTEGER NOT NULL, ryzeSessionId TEXT NOT NULL, openCodeSessionId TEXT NOT NULL);
      INSERT INTO ryze_planner_contracts (contractId,ownerId,taskId,sessionId,contractDigest) VALUES ('legacy_contract',7,'legacy_task','legacy_session','${"a".repeat(64)}');
      INSERT INTO ryze_planner_opencode_sessions (contractId,ownerId,ryzeSessionId,openCodeSessionId) VALUES ('legacy_contract',7,'legacy_session','opencode_legacy');`);
    sqlite.exec(plannerIdentityMigration.replaceAll("--> statement-breakpoint", ""));

    const row = sqlite.prepare("SELECT expiresAt, plannerContractId, plannerTaskId, plannerContractDigest FROM ryze_approval_requests WHERE id = ?").get("approval_legacy") as { expiresAt: number; plannerContractId: string | null; plannerTaskId: string | null; plannerContractDigest: string | null };
    expect(row.expiresAt).toBe(1_000 + 15 * 60 * 1000);
    expect(row).toMatchObject({ plannerContractId: null, plannerTaskId: null, plannerContractDigest: null });
    const [plannerRow] = sqlite.prepare("SELECT plannerContractId, plannerTaskId, plannerContractDigest FROM ryze_approval_requests WHERE id = ?").all("approval_planner_legacy") as Array<{ plannerContractId: string | null; plannerTaskId: string | null; plannerContractDigest: string | null }>;
    expect(plannerRow).toEqual({ plannerContractId: "legacy_contract", plannerTaskId: "legacy_task", plannerContractDigest: "a".repeat(64) });
    const indexes = sqlite.pragma("index_list('ryze_approval_requests')") as Array<{ name: string }>;
    expect(indexes.some(index => index.name === "ryze_approval_requests_expiry_idx")).toBe(true);
    expect(indexes.some(index => index.name === "ryze_approval_requests_planner_binding_idx")).toBe(true);
    expect(() => sqlite!.prepare("UPDATE ryze_approval_requests SET plannerContractId = ? WHERE id = ?").run("contract_partial", "approval_legacy")).toThrow(/planner approval identity/);
  });

  it("applies every journaled migration through the production runner on a fresh database", () => {
    sqlite = new Database(":memory:");
    const migrationsFolder = path.resolve(process.cwd(), "drizzle/sqlite");
    const journal = JSON.parse(readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as { entries: Array<{ tag: string; when: number }> };

    migrateRyzeDatabase(drizzle(sqlite), sqlite, migrationsFolder);

    expect(journal.entries.length).toBeGreaterThan(0);
    expect(journal.entries.at(-1)?.tag).toBe("0035_local_ai_registry_and_benchmarks");
    const applied = sqlite.prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at").all() as Array<{ created_at: number }>;
    expect(applied).toHaveLength(journal.entries.length);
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
    expect(sqlite.pragma("table_info('ryze_approval_requests')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "plannerContractId", type: "TEXT" }),
      expect.objectContaining({ name: "plannerTaskId", type: "TEXT" }),
      expect.objectContaining({ name: "plannerContractDigest", type: "TEXT" }),
    ]));
    expect(sqlite.pragma("index_list('ryze_approval_requests')")).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "ryze_approval_requests_planner_binding_idx" }),
    ]));
    const approvalTriggers = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'ryze_approval_requests_planner_binding_%'").all();
    expect(approvalTriggers).toHaveLength(2);
  });
});
