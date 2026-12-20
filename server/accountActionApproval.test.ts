import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", async () => {
  const Database = (await import("better-sqlite3")).default;
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const sqlite = new Database(":memory:");
  sqlite.exec(`CREATE TABLE ryze_approval_requests (id text primary key, userId integer not null, sessionId text not null, plannerContractId text, plannerTaskId text, plannerContractDigest text, toolName text not null, risk text not null, inputDigest text not null, argumentKeys text not null, status text not null default 'pending', requestedAt integer not null default 0, resolvedAt integer, resolutionRef text, expiresAt integer)`);
  sqlite.exec(`CREATE TABLE ryze_account_prepared_actions (
    actionId TEXT PRIMARY KEY NOT NULL, ownerId INTEGER NOT NULL, provider TEXT NOT NULL,
    accountId TEXT NOT NULL, operation TEXT NOT NULL, parametersJson TEXT NOT NULL, digest TEXT NOT NULL,
    status TEXT NOT NULL, readOnly INTEGER NOT NULL, requiresApproval INTEGER NOT NULL, requiredScopes TEXT NOT NULL, approvalId TEXT,
    expiresAt INTEGER NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, approvedAt INTEGER, executedAt INTEGER,
    resultJson TEXT, resultDigest TEXT, errorClass TEXT)`);
  const db = drizzle(sqlite);
  return { getDb: async () => db, getSqliteDatabase: async () => sqlite };
});

const { getDb, getSqliteDatabase } = await import("./db") as unknown as { getDb: () => Promise<any>; getSqliteDatabase: () => Promise<any> };
const { ACCOUNT_ACTION_APPROVAL_TOOL, accountActionBindingDigest, requestAccountActionApproval, resolveAccountActionApproval, verifyAccountActionApproval } = await import("./accountActionApproval");
const { parseAccountTelegramCommand } = await import("./governedAccountTelegram");

const ACTION_ID = "acct_abcdefghijklmnop1234";

async function seedAction(status = "PREPARED", readOnly = 0, requiresApproval = 1, expiresAt = Date.now() + 60_000) {
  const sqlite = await getSqliteDatabase();
  sqlite.prepare("DELETE FROM ryze_account_prepared_actions").run();
  sqlite.prepare("INSERT INTO ryze_account_prepared_actions (actionId,ownerId,provider,accountId,operation,parametersJson,digest,status,readOnly,requiresApproval,requiredScopes,expiresAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(ACTION_ID, 7, "github", "owner/repo", "issue.create", "{}", "d".repeat(64), status, readOnly, requiresApproval, "", expiresAt, Date.now(), Date.now());
}

async function setApproval(approvalId: string, status: string, digest: string, toolName = ACCOUNT_ACTION_APPROVAL_TOOL, expiresAt = new Date(Date.now() + 60_000)) {
  const db = await getDb();
  const { ryzeApprovalRequests } = await import("../drizzle/schema");
  await db.delete(ryzeApprovalRequests);
  await db.insert(ryzeApprovalRequests).values({ id: approvalId, userId: 7, sessionId: `account_action:${ACTION_ID}`.slice(0, 100), toolName, risk: "L2_CONTROLLED_EXECUTION", inputDigest: digest, argumentKeys: "[]", status, expiresAt });
}

describe("account action owner approval binding (WS5)", () => {
  beforeEach(async () => { await seedAction(); const db = await getDb(); await db.delete((await import("../drizzle/schema")).ryzeApprovalRequests); });

  it("requests approval only for an unexpired PREPARED write action", async () => {
    const request = await requestAccountActionApproval(7, ACTION_ID);
    expect(request.approvalId).toMatch(/^approval_/);
    const db = await getDb();
    const [row] = await db.select().from((await import("../drizzle/schema")).ryzeApprovalRequests);
    expect(row).toMatchObject({ id: request.approvalId, status: "pending", toolName: ACCOUNT_ACTION_APPROVAL_TOOL, expiresAt: request.expiresAt });
    expect(request.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 15 * 60 * 1000);
    await expect(requestAccountActionApproval(8, ACTION_ID)).rejects.toThrow(/not found/);
    await seedAction("EXECUTED");
    await expect(requestAccountActionApproval(7, ACTION_ID)).rejects.toThrow(/PREPARED/);
    await seedAction("PREPARED", 1, 0);
    await expect(requestAccountActionApproval(7, ACTION_ID)).rejects.toThrow(/read-only/);
    await seedAction("PREPARED", 0, 1, Date.now() - 1);
    await expect(requestAccountActionApproval(7, ACTION_ID)).rejects.toThrow(/expired|PREPARED/);
  });

  it("verifies only owner-resolved approvals bound to the exact action, once", async () => {
    const approvalId = "approval_test1234567890";
    const digest = accountActionBindingDigest(ACTION_ID, approvalId);
    const input = { ownerId: 7, actionId: ACTION_ID, digest: "d".repeat(64), approvalId };
    await setApproval(approvalId, "pending", digest);
    expect(await verifyAccountActionApproval(input)).toBe(false);
    await setApproval(approvalId, "denied", digest);
    expect(await verifyAccountActionApproval(input)).toBe(false);
    await setApproval(approvalId, "approved", digest);
    expect(await verifyAccountActionApproval({ ...input, ownerId: 8 })).toBe(false);
    expect(await verifyAccountActionApproval({ ...input, actionId: "acct_othereditedaction00" })).toBe(false);
    expect(await verifyAccountActionApproval(input)).toBe(true);
    expect(await verifyAccountActionApproval(input)).toBe(false);
    await setApproval(approvalId, "approved", digest, "ryze_write_memory");
    expect(await verifyAccountActionApproval(input)).toBe(false);
  });

  it("owner resolves only their own pending approval, once", async () => {
    const approvalId = "approval_ownerbound00001";
    await setApproval(approvalId, "pending", accountActionBindingDigest(ACTION_ID, approvalId));
    expect(await resolveAccountActionApproval(8, approvalId, "approved", "x")).toBe(false);
    expect(await resolveAccountActionApproval(7, approvalId, "denied", "telegram-owner:7")).toBe(true);
    expect(await resolveAccountActionApproval(7, approvalId, "approved", "telegram-owner:7")).toBe(false);
  });

  it("marks expired approvals and refuses both owner resolution and execution consumption", async () => {
    const approvalId = "approval_expired00000001";
    const digest = accountActionBindingDigest(ACTION_ID, approvalId);
    await setApproval(approvalId, "pending", digest, ACCOUNT_ACTION_APPROVAL_TOOL, new Date(Date.now() - 1));
    expect(await resolveAccountActionApproval(7, approvalId, "approved", "telegram-owner:7")).toBe(false);
    const db = await getDb();
    const { ryzeApprovalRequests } = await import("../drizzle/schema");
    let [row] = await db.select().from(ryzeApprovalRequests);
    expect(row?.status).toBe("expired");

    await setApproval(approvalId, "approved", digest, ACCOUNT_ACTION_APPROVAL_TOOL, new Date(Date.now() - 1));
    expect(await verifyAccountActionApproval({ ownerId: 7, actionId: ACTION_ID, digest: "d".repeat(64), approvalId })).toBe(false);
    [row] = await db.select().from(ryzeApprovalRequests);
    expect(row?.status).toBe("expired");
  });

  it("parses request/approve/deny commands and refuses credential-like text", () => {
    expect(parseAccountTelegramCommand(`/account request ${ACTION_ID}`)).toEqual({ action: "request", actionId: ACTION_ID });
    expect(parseAccountTelegramCommand(`/account deny ${ACTION_ID} approval_x1`)).toEqual({ action: "deny", actionId: ACTION_ID, approvalId: "approval_x1" });
    expect(parseAccountTelegramCommand(`/account approve ${ACTION_ID} token=abc`)).toMatchObject({ action: "invalid" });
  });
});
