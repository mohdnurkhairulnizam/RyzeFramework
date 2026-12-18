import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-approval-expiry-test-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-approval-expiry-owner");

const db = await import("./db");
const { approvalInputDigest } = await import("./approvalRequests");
let ownerId: number;

const requestInput = { action: "test-only", payload: { value: 1 } };
const inputDigest = approvalInputDigest(requestInput);
const bridgeRequest = () => ({
  userId: ownerId,
  sessionId: "opencode-approval-session",
  toolName: "ryze_controlled_test",
  risk: "L2_CONTROLLED_EXECUTION",
  inputDigest,
  input: requestInput,
});

beforeAll(async () => {
  await db.getDb();
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
});

beforeEach(async () => {
  await db.getDb();
  db.getSqlite().exec("DELETE FROM ryze_approval_requests");
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("generic durable approval expiry persistence", () => {
  it("creates a finite owner-visible expiry and lists only current requests", async () => {
    const created = await db.createApprovalRequest(bridgeRequest());
    expect(created.expiresAt).toBeInstanceOf(Date);
    expect(created.expiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(created.expiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + 15 * 60 * 1000);

    const pending = await db.listPendingApprovalRequests(ownerId);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ id: created.id, status: "pending", expiresAt: created.expiresAt, argumentKeys: ["action", "payload"] });
  });

  it("resolves and consumes a current approval exactly once", async () => {
    const created = await db.createApprovalRequest(bridgeRequest());
    expect(await db.resolveApprovalRequest(ownerId, created.id, "approved", "owner-test")).toBe(true);

    const consumed = await db.consumeApprovedApprovalRequest({ userId: ownerId, sessionId: created.sessionId, toolName: created.toolName, inputDigest });
    expect(consumed).toMatchObject({ id: created.id, status: "approved" });
    expect(await db.consumeApprovedApprovalRequest({ userId: ownerId, sessionId: created.sessionId, toolName: created.toolName, inputDigest })).toBeNull();
    expect(db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(created.id)).toEqual({ status: "consumed" });
  });

  it("marks expired pending requests and refuses later owner resolution", async () => {
    const created = await db.createApprovalRequest(bridgeRequest());
    db.getSqlite().prepare("UPDATE ryze_approval_requests SET expiresAt = ? WHERE id = ?").run(Date.now() - 1, created.id);

    expect(await db.listPendingApprovalRequests(ownerId)).toEqual([]);
    expect(await db.resolveApprovalRequest(ownerId, created.id, "approved", "owner-test")).toBe(false);
    expect(db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(created.id)).toEqual({ status: "expired" });
  });

  it("marks an expired approved request and refuses consumption", async () => {
    const created = await db.createApprovalRequest(bridgeRequest());
    expect(await db.resolveApprovalRequest(ownerId, created.id, "approved", "owner-test")).toBe(true);
    db.getSqlite().prepare("UPDATE ryze_approval_requests SET expiresAt = ? WHERE id = ?").run(Date.now() - 1, created.id);

    expect(await db.consumeApprovedApprovalRequest({ userId: ownerId, sessionId: created.sessionId, toolName: created.toolName, inputDigest })).toBeNull();
    expect(db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(created.id)).toEqual({ status: "expired" });
  });

  it("creates a fresh request rather than reusing an expired duplicate", async () => {
    const first = await db.createApprovalRequest(bridgeRequest());
    db.getSqlite().prepare("UPDATE ryze_approval_requests SET expiresAt = ? WHERE id = ?").run(Date.now() - 1, first.id);

    const second = await db.createApprovalRequest(bridgeRequest());
    expect(second.id).not.toBe(first.id);
    expect(second.status).toBe("pending");
    expect(db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(first.id)).toEqual({ status: "expired" });
  });
});
