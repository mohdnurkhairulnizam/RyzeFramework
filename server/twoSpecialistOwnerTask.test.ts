import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";

const dataRoot = mkdtempSync(`${os.tmpdir()}/ryze-two-specialist-`);
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "two-specialist-owner");
const db = await import("./db");
const { runTwoSpecialistOwnerTask } = await import("./twoSpecialistOwnerTask");
const approvedSourceSnapshot = { snapshotId: "snapshot_test", repositoryRoot: dataRoot, commit: "a".repeat(40), tree: "b".repeat(40), manifestSha256: "c".repeat(64), files: [{ path: "src/parser.ts", bytes: 12, sha256: "d".repeat(64) }], excludedPolicy: "test" };

afterAll(async () => { await db.closeDb(); vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });
beforeAll(async () => { await db.getDb(); await db.ensureLocalOwner(); });

describe("two-specialist parent task", () => {
  it("runs separate read-only researcher and workspace-limited implementer under one parent", async () => {
    const owner = await db.getUserByOpenId("two-specialist-owner");
    const session = await db.createSession(owner!.id, "two-specialist test");
    const parent = await db.createTask(owner!.id, session.id, "Run two specialists", "specialist_workflow");
    const seen: Array<{ specialist: string; parentTaskId: string; workspaceId: string; round?: number }> = [];
    const result = await runTwoSpecialistOwnerTask({
      ownerId: owner!.id,
      ownerScope: `owner:${owner!.id}`,
      parentTaskId: parent.id,
      channel: "telegram",
      deliveryTarget: "telegram:700001",
      workspaceResearchId: "workspace_research_test",
      workspaceImplementerId: "workspace_implementer_test",
      allowedPaths: ["src/parser.ts"],
      sourceSnapshot: "synthetic-source",
      approvedSourceSnapshot,
      verificationCommand: { executable: "node", args: ["-e", "process.exit(0)"] },
      researchGoal: "Inspect parser context safely",
      implementationGoal: "Implement the bounded parser change",
      run: async ({ plan, round }) => {
        seen.push({ specialist: plan.specialist, parentTaskId: plan.parentTaskId, workspaceId: plan.workspaceId, round });
        return { delegationId: plan.delegationId, ownerScope: plan.ownerScope, parentTaskId: plan.parentTaskId, workspaceId: plan.workspaceId, status: "completed", summary: `${plan.specialist} verified`, evidenceDigest: `${plan.specialist}-evidence`, findings: plan.specialist === "researcher" ? { findings: ["parser source is bounded"], sourceReferences: ["src/parser.ts"], identifiedIssues: ["none"], uncertainties: ["none"], recommendations: ["preserve tests"] } : undefined };
      },
    });
    expect(result.status).toBe("completed");
    expect(seen).toHaveLength(2);
    expect(seen.map(item => item.specialist)).toEqual(["researcher", "implementer"]);
    expect(new Set(seen.map(item => item.workspaceId)).size).toBe(2);
    expect(seen.every(item => item.parentTaskId === parent.id)).toBe(true);
    expect((await db.getSessionTaskHistory(owner!.id, session.id)).tasks.find(task => task.id === parent.id)?.lifecycleState).toBe("COMPLETED");
  });

  it("reassigns up to three rounds and stops repeated unchanged failures", async () => {
    const owner = await db.getUserByOpenId("two-specialist-owner");
    const session = await db.createSession(owner!.id, "correction test");
    const parent = await db.createTask(owner!.id, session.id, "Run correction", "specialist_workflow");
    const calls: string[] = [];
    const result = await runTwoSpecialistOwnerTask({
      ownerId: owner!.id,
      ownerScope: `owner:${owner!.id}`,
      parentTaskId: parent.id,
      channel: "telegram",
      deliveryTarget: "telegram:700001",
      workspaceResearchId: "workspace_research_test_2",
      workspaceImplementerId: "workspace_implementer_test_2",
      allowedPaths: ["src/parser.ts"],
      sourceSnapshot: "synthetic-source",
      approvedSourceSnapshot,
      verificationCommand: { executable: "node", args: ["-e", "process.exit(0)"] },
      researchGoal: "Inspect parser context safely",
      implementationGoal: "Implement the bounded parser change",
      run: async ({ plan }) => {
        calls.push(plan.goal);
        if (plan.specialist === "researcher") return { summary: "research verified", evidence: { ok: true }, findings: { findings: ["parser source is bounded"], sourceReferences: ["src/parser.ts"], identifiedIssues: ["controlled failure"], uncertainties: [], recommendations: ["retry once"] } };
        throw new Error("same controlled evidence failure");
      },
    });
    expect(result.status).toBe("blocked");
    expect(calls).toHaveLength(3);
    expect(new Set(calls).size).toBe(3);
    expect((await db.getSessionTaskHistory(owner!.id, session.id)).tasks.find(task => task.id === parent.id)?.lifecycleState).toBe("BLOCKED");
  });

  it("blocks the parent on researcher failure and never launches the implementer", async () => {
    const owner = await db.getUserByOpenId("two-specialist-owner");
    const session = await db.createSession(owner!.id, "research failure test");
    const parent = await db.createTask(owner!.id, session.id, "Research failure", "specialist_workflow");
    const roles: string[] = [];
    const promise = runTwoSpecialistOwnerTask({
      ownerId: owner!.id, ownerScope: `owner:${owner!.id}`, parentTaskId: parent.id, channel: "telegram", deliveryTarget: "telegram:700001",
      workspaceResearchId: "workspace_research_failure", workspaceImplementerId: "workspace_implementer_failure", allowedPaths: ["src/parser.ts"],
      sourceSnapshot: "synthetic-source", approvedSourceSnapshot, verificationCommand: { executable: "node", args: ["-e", "process.exit(0)"] },
      researchGoal: "Inspect parser context safely", implementationGoal: "Implement the bounded parser change",
      run: async ({ plan }) => { roles.push(plan.specialist); throw new Error("research process exited 17"); },
    });
    await expect(promise).rejects.toThrow(/research process exited 17/);
    expect(roles).toEqual(["researcher"]);
    expect((await db.getSessionTaskHistory(owner!.id, session.id)).tasks.find(task => task.id === parent.id)?.lifecycleState).toBe("BLOCKED");
  });

  it("propagates cancellation between researcher completion and implementer launch", async () => {
    const owner = await db.getUserByOpenId("two-specialist-owner");
    const session = await db.createSession(owner!.id, "cancellation test");
    const parent = await db.createTask(owner!.id, session.id, "Cancellation", "specialist_workflow");
    const controller = new AbortController();
    const roles: string[] = [];
    const result = await runTwoSpecialistOwnerTask({
      ownerId: owner!.id, ownerScope: `owner:${owner!.id}`, parentTaskId: parent.id, channel: "telegram", deliveryTarget: "telegram:700001",
      workspaceResearchId: "workspace_research_cancel", workspaceImplementerId: "workspace_implementer_cancel", allowedPaths: ["src/parser.ts"],
      sourceSnapshot: "synthetic-source", approvedSourceSnapshot, verificationCommand: { executable: "node", args: ["-e", "process.exit(0)"] },
      researchGoal: "Inspect parser context safely", implementationGoal: "Implement the bounded parser change", signal: controller.signal,
      run: async ({ plan }) => {
        roles.push(plan.specialist);
        if (plan.specialist === "researcher") {
          controller.abort();
          return { summary: "research verified", evidence: { ok: true }, findings: { findings: ["parser source is bounded"], sourceReferences: ["src/parser.ts"], identifiedIssues: [], uncertainties: [], recommendations: [] } };
        }
        throw new Error("implementer must not launch after cancellation");
      },
    });
    expect(result.status).toBe("blocked");
    expect(roles).toEqual(["researcher"]);
    expect((await db.getSessionTaskHistory(owner!.id, session.id)).tasks.find(task => task.id === parent.id)?.lifecycleState).toBe("CANCELLED");
  });
});
