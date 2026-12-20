import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", async () => {
  const Database = (await import("better-sqlite3")).default;
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const sqlite = new Database(":memory:");
  sqlite.exec(`CREATE TABLE ryze_approval_requests (id text primary key, userId integer not null, sessionId text not null, plannerContractId text, plannerTaskId text, plannerContractDigest text, toolName text not null, risk text not null, inputDigest text not null, argumentKeys text not null default '[]', status text not null default 'pending', requestedAt integer, resolvedAt integer, resolutionRef text, expiresAt integer);`);
  const db = drizzle(sqlite);
  return { getDb: async () => db, getSqliteDatabase: async () => sqlite };
});

const { getDb } = await import("./db") as unknown as { getDb: () => Promise<any> };
const { bindingDigest, resolveExecutableSkillActivationApproval, verifyAndConsumeExecutableSkillApproval, requestExecutableSkillActivationApproval, EXECUTABLE_SKILL_APPROVAL_TOOL } = await import("./executableSkillApproval");
const { parseExecutableSkillTelegramCommand } = await import("./governedExecutableSkillsTelegram");

const binding = { ownerId: 7, skillId: "demo", revisionId: "skill_revision_abcdefgh12", contentDigest: "a".repeat(64), permissionsDigest: "b".repeat(64), findingsDigest: "c".repeat(64), approvalId: "approval_test1234567890" };

async function seed(status: string, approvalId = binding.approvalId, digest = bindingDigest(binding), expiresAt = new Date(Date.now() + 60_000)) {
  const db = await getDb();
  const { ryzeApprovalRequests } = await import("../drizzle/schema");
  await db.delete(ryzeApprovalRequests);
  await db.insert(ryzeApprovalRequests).values({ id: approvalId, userId: 7, sessionId: "s", toolName: EXECUTABLE_SKILL_APPROVAL_TOOL, risk: "L2_CONTROLLED_EXECUTION", inputDigest: digest, status, expiresAt });
}

describe("executable skill owner approval verifier", () => {
  beforeEach(async () => { const db = await getDb(); await db.delete((await import("../drizzle/schema")).ryzeApprovalRequests); });
  it("rejects pending, denied, unknown and already-consumed approvals", async () => {
    await seed("pending");
    expect(await verifyAndConsumeExecutableSkillApproval(binding)).toBe(false);
    await seed("denied");
    expect(await verifyAndConsumeExecutableSkillApproval(binding)).toBe(false);
    expect(await verifyAndConsumeExecutableSkillApproval({ ...binding, approvalId: "approval_unknown00000000" })).toBe(false);
    await seed("consumed");
    expect(await verifyAndConsumeExecutableSkillApproval(binding)).toBe(false);
  });
  it("consumes an approved binding exactly once and rejects digest mismatch or replay", async () => {
    await seed("approved");
    expect(await verifyAndConsumeExecutableSkillApproval(binding)).toBe(true);
    expect(await verifyAndConsumeExecutableSkillApproval(binding)).toBe(false);
    await seed("approved", "approval_other0000000001", bindingDigest({ ...binding, contentDigest: "d".repeat(64) }));
    expect(await verifyAndConsumeExecutableSkillApproval({ ...binding, approvalId: "approval_other0000000001" })).toBe(false);
  });
  it("refuses to resolve or consume expired approvals and marks them expired", async () => {
    await seed("pending", binding.approvalId, bindingDigest(binding), new Date(Date.now() - 1));
    expect(await resolveExecutableSkillActivationApproval(7, binding.approvalId, "approved", "telegram")).toBe(false);
    let db = await getDb();
    let [row] = await db.select().from((await import("../drizzle/schema")).ryzeApprovalRequests).limit(1);
    expect(row?.status).toBe("expired");

    await seed("approved", binding.approvalId, bindingDigest(binding), new Date(Date.now() - 1));
    expect(await verifyAndConsumeExecutableSkillApproval(binding)).toBe(false);
    db = await getDb();
    [row] = await db.select().from((await import("../drizzle/schema")).ryzeApprovalRequests).limit(1);
    expect(row?.status).toBe("expired");
  });
  it("owner resolves only own pending request and cannot resolve twice", async () => {
    await seed("pending");
    expect(await resolveExecutableSkillActivationApproval(8, binding.approvalId, "approved", "x")).toBe(false);
    expect(await resolveExecutableSkillActivationApproval(7, binding.approvalId, "approved", "telegram")).toBe(true);
    expect(await resolveExecutableSkillActivationApproval(7, binding.approvalId, "denied", "telegram")).toBe(false);
  });
  it("request requires an existing TESTED revision", async () => {
    await expect(requestExecutableSkillActivationApproval(7, "skill_revision_missing0000")).rejects.toThrow(/not found/);
  });
  it("parses request/approve/deny Telegram commands strictly", () => {
    expect(parseExecutableSkillTelegramCommand("/skills executable request skill_revision_abcdefgh12")).toEqual({ action: "request", revisionId: "skill_revision_abcdefgh12" });
    expect(parseExecutableSkillTelegramCommand("/skills executable approve approval_test1234567890")).toEqual({ action: "approve", approvalId: "approval_test1234567890" });
    expect(parseExecutableSkillTelegramCommand("/skills executable deny approval_test1234567890")).toEqual({ action: "deny", approvalId: "approval_test1234567890" });
    expect(parseExecutableSkillTelegramCommand("/skills executable approve not-an-approval")).toBeNull();
    expect(parseExecutableSkillTelegramCommand("/skills executable request ../../etc")).toBeNull();
    expect(parseExecutableSkillTelegramCommand("/skills executable activate skill_revision_abcdefgh12")).toBeNull();
  });
});
