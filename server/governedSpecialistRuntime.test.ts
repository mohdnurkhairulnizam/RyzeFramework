import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-specialist-runtime-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "specialist-runtime-owner");
const db = await import("./db");
const { createSpecialistDelegationPlan } = await import("./governedSpecialistDelegation");
const { executeSpecialistThroughGovernedOpenCode } = await import("./governedSpecialistRuntime");

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill(signal?: NodeJS.Signals) { setImmediate(() => this.emit("close", null, signal ?? "SIGTERM")); return true; }
}

beforeAll(async () => { await db.getDb(); await db.ensureLocalOwner(); });
afterAll(async () => { await db.closeDb(); vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

describe("governed specialist production composition", () => {
  it("launches the real governed process boundary and returns journal/evidence-bound output", async () => {
    const owner = await db.getUserByOpenId("specialist-runtime-owner");
    const session = await db.createSession(owner!.id, "runtime test");
    const parentTask = await db.createTask(owner!.id, session.id, "Run specialist runtime", "safe_analysis");
    const plan = createSpecialistDelegationPlan({
      delegationId: "delegation_runtime",
      ownerScope: "owner:1",
      parentTaskId: parentTask.id,
      specialist: "implementer",
      goal: "Implement the bounded parser change.",
      workspaceId: "workspace_runtime",
      workspaceProfile: "build",
      allowedPaths: ["src/parser.ts"],
      permissions: ["L0_READ", "L1_WRITE_GOVERNED_WORKSPACE", "L2_EXECUTE_GOVERNED_TESTS"],
    });
    const child = new FakeChild();
    const promise = executeSpecialistThroughGovernedOpenCode({
      plan,
      ownerScope: "owner:1",
      ownerId: 1,
      parentTaskId: parentTask.id,
      workspaceId: "workspace_runtime",
      channel: "telegram",
      deliveryTarget: "telegram:private",
      sourceSnapshot: "sha256:source",
      overrides: { command: "fake-opencode", spawn: () => child as never },
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.stdout.emit("data", "specialist evidence");
    child.emit("close", 0, null);
    const report = await promise;
    expect(report).toMatchObject({ delegationId: "delegation_runtime", status: "completed", parentTaskId: parentTask.id });
    expect(report.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses an inspect-only specialist before launching a process", async () => {
    const plan = createSpecialistDelegationPlan({
      delegationId: "delegation_readonly",
      ownerScope: "owner:1",
      parentTaskId: "task_runtime_2",
      specialist: "researcher",
      goal: "Inspect the bounded parser safely.",
      workspaceId: "workspace_readonly",
      workspaceProfile: "inspect",
      allowedPaths: ["src/parser.ts"],
      permissions: ["L0_READ"],
    });
    await expect(executeSpecialistThroughGovernedOpenCode({ plan, ownerScope: "owner:1", ownerId: 1, parentTaskId: "task_runtime_2", channel: "telegram", deliveryTarget: "telegram:private", workspaceId: "workspace_readonly", sourceSnapshot: "sha256:source" })).rejects.toThrow(/Inspect-only/);
  });
});
