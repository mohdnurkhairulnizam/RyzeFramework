import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-specialist-assignment-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "specialist-assignment-owner");
const db = await import("./db");
const delegation = await import("./governedSpecialistDelegation");
const assignments = await import("./specialistAssignments");

beforeAll(async () => { await db.getDb(); await db.ensureLocalOwner(); });
afterAll(async () => { await db.closeDb(); vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

describe("durable specialist assignments", () => {
  it("persists owner/task-bound lifecycle and refuses invalid transitions", async () => {
    const owner = await db.getUserByOpenId("specialist-assignment-owner");
    const session = await db.createSession(owner!.id, "assignment test");
    const task = await db.createTask(owner!.id, session.id, "Run bounded specialist work", "safe_analysis");
    const plan = delegation.createSpecialistDelegationPlan({ delegationId: "delegation_persist", ownerScope: `owner:${owner!.id}`, parentTaskId: task.id, specialist: "implementer", goal: "Implement the bounded parser change.", workspaceId: "workspace_persist", workspaceProfile: "build", allowedPaths: ["src/parser.ts"], permissions: ["L0_READ", "L1_WRITE_GOVERNED_WORKSPACE", "L2_EXECUTE_GOVERNED_TESTS"] });
    const row = await assignments.createSpecialistAssignment({ ownerId: owner!.id, parentTaskId: task.id, channel: "telegram", deliveryTarget: "telegram:private", plan, sourceSnapshot: "sha256:source", workspaceManifestHash: "sha256:manifest", budgetRemaining: 3 });
    await expect(assignments.transitionSpecialistAssignment({ assignmentId: row.id, ownerId: owner!.id, from: "PLANNED", to: "RUNNING" })).rejects.toThrow(/transition/);
    await assignments.transitionSpecialistAssignment({ assignmentId: row.id, ownerId: owner!.id, from: "PLANNED", to: "QUEUED" });
    await assignments.transitionSpecialistAssignment({ assignmentId: row.id, ownerId: owner!.id, from: "QUEUED", to: "RUNNING" });
    const interrupted = await assignments.reconcileSpecialistAssignments(owner!.id);
    expect(interrupted.interrupted).toContain(row.id);
  });

  it("does not blindly relaunch an interrupted assignment and supports cancellation requests", async () => {
    const owner = await db.getUserByOpenId("specialist-assignment-owner");
    const session = await db.createSession(owner!.id, "assignment cancel test");
    const task = await db.createTask(owner!.id, session.id, "Cancel bounded specialist work", "safe_analysis");
    const plan = delegation.createSpecialistDelegationPlan({ delegationId: "delegation_cancel", ownerScope: `owner:${owner!.id}`, parentTaskId: task.id, specialist: "implementer", goal: "Implement the bounded parser change.", workspaceId: "workspace_cancel", workspaceProfile: "build", allowedPaths: ["src/parser.ts"], permissions: ["L0_READ", "L1_WRITE_GOVERNED_WORKSPACE", "L2_EXECUTE_GOVERNED_TESTS"] });
    const row = await assignments.createSpecialistAssignment({ ownerId: owner!.id, parentTaskId: task.id, channel: "telegram", deliveryTarget: "telegram:private", plan, sourceSnapshot: "sha256:source", workspaceManifestHash: "sha256:manifest", budgetRemaining: 3 });
    await assignments.requestSpecialistAssignmentCancellation(owner!.id, row.id);
    await expect(assignments.requestSpecialistAssignmentCancellation(owner!.id, row.id)).rejects.toThrow(/cannot be cancelled/);
    expect(await assignments.isParentSpecialistCancellationRequested(owner!.id, task.id)).toBe(true);
  });

  it("propagates a parent cancellation request to eligible child assignments", async () => {
    const owner = await db.getUserByOpenId("specialist-assignment-owner");
    const session = await db.createSession(owner!.id, "parent cancellation test");
    const task = await db.createTask(owner!.id, session.id, "Cancel parent specialists", "safe_analysis");
    const plan = delegation.createSpecialistDelegationPlan({ delegationId: "delegation_parent_cancel", ownerScope: `owner:${owner!.id}`, parentTaskId: task.id, specialist: "researcher", goal: "Inspect the bounded parser safely.", workspaceId: "workspace_parent_cancel", workspaceProfile: "research", allowedPaths: ["src/parser.ts"], permissions: ["L0_READ"] });
    const row = await assignments.createSpecialistAssignment({ ownerId: owner!.id, parentTaskId: task.id, channel: "telegram", deliveryTarget: "telegram:private", plan, sourceSnapshot: "sha256:source", workspaceManifestHash: "sha256:manifest", budgetRemaining: 3 });
    const changed = await assignments.requestParentSpecialistCancellation(owner!.id, task.id);
    expect(changed.map(item => item.id)).toContain(row.id);
    expect(changed[0]?.cancellationRequested).toBe(true);
  });
});
