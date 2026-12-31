import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createGovernedTestExecutionFixture } from "./governedTestExecutionFixture";
import fs from "node:fs";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-specialist-runtime-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS", "true");
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "specialist-runtime-owner");
const db = await import("./db");
const { createSpecialistDelegationPlan } = await import("./governedSpecialistDelegation");
const { executeSpecialistThroughGovernedOpenCode } = await import("./governedSpecialistRuntime");
const { inspectApprovedGitSnapshot } = await import("./governedSourceSnapshot");
const sourceRepo = path.join(dataRoot, "source-repo");
fs.mkdirSync(path.join(sourceRepo, "src"), { recursive: true });
fs.writeFileSync(path.join(sourceRepo, "src/parser.ts"), 'export const parserMode = "baseline";\n');
fs.writeFileSync(path.join(sourceRepo, "package.json"), JSON.stringify({ name: "ws6-source-fixture", private: true, devDependencies: { typescript: "5.9.3" } }, null, 2) + "\n");
fs.writeFileSync(path.join(sourceRepo, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: true, noEmit: true }, include: ["src/**/*.ts"] }, null, 2) + "\n");
const fixtureNodeModules = path.resolve(process.cwd(), "node_modules");
if (!fs.existsSync(path.join(fixtureNodeModules, "typescript", "bin", "tsc"))) throw new Error("Runtime tests require TypeScript in the repository node_modules.");

execFileSync("git", ["-C", sourceRepo, "init", "-q"]);
execFileSync("git", ["-C", sourceRepo, "config", "user.email", "test@example.invalid"]);
execFileSync("git", ["-C", sourceRepo, "config", "user.name", "Test"]);
execFileSync("git", ["-C", sourceRepo, "add", "."]);
execFileSync("git", ["-C", sourceRepo, "commit", "-qm", "baseline"]);
const approvedSourceSnapshot = inspectApprovedGitSnapshot({ repositoryRoot: sourceRepo, commit: execFileSync("git", ["-C", sourceRepo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), snapshotId: "snapshot_runtime" });
fs.symlinkSync(fixtureNodeModules, path.join(sourceRepo, "node_modules"), process.platform === "win32" ? "junction" : "dir");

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
      sourceSnapshot: approvedSourceSnapshot.manifestSha256,
      approvedSourceSnapshot,
      verificationCommand: { executable: "node", args: ["-e", "process.exit(0)"] },
      overrides: { command: "fake-opencode", spawn: () => child as never, resolveExecutionProvider: async () => createGovernedTestExecutionFixture() },
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    const changed = `export const parserMode = "implemented";\n`;
    fs.mkdirSync(path.join(dataRoot, "governed-workspaces", "workspace_runtime", "src"), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, "governed-workspaces", "workspace_runtime", "src", "parser.ts"), changed);
    child.stdout.emit("data", `${JSON.stringify({ changedFiles: [{ path: "src/parser.ts", change: "added", bytes: Buffer.byteLength(changed), digest: crypto.createHash("sha256").update(changed).digest("hex") }], reports: [{ kind: "test_report", name: "parser tests", status: "passed", command: "npm test -- parser", summary: "bounded parser tests passed", durationMs: 1 }], exactDiff: "+ implemented parser change" })}\n`);
    child.emit("close", 0, null);
    const report = await promise;
    expect(report).toMatchObject({ delegationId: "delegation_runtime", status: "completed", parentTaskId: parentTask.id });
    expect(report.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  }, 15_000);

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
    await expect(executeSpecialistThroughGovernedOpenCode({ plan, ownerScope: "owner:1", ownerId: 1, parentTaskId: "task_runtime_2", channel: "telegram", deliveryTarget: "telegram:private", workspaceId: "workspace_readonly", sourceSnapshot: "sha256:source", approvedSourceSnapshot, verificationCommand: { executable: "node", args: ["-e", "process.exit(0)"] } })).rejects.toThrow(/Inspect-only/);
  });

  it("launches a distinct research profile that cannot write its workspace", async () => {
    const owner = await db.getUserByOpenId("specialist-runtime-owner");
    const session = await db.createSession(owner!.id, "research test");
    const parentTask = await db.createTask(owner!.id, session.id, "Run research specialist", "safe_analysis");
    const plan = createSpecialistDelegationPlan({ delegationId: "delegation_research", ownerScope: "owner:1", parentTaskId: parentTask.id, specialist: "researcher", goal: "Inspect the bounded parser safely.", workspaceId: "workspace_research", workspaceProfile: "research", allowedPaths: ["src/parser.ts"], permissions: ["L0_READ"] });
    const child = new FakeChild();
    let mutationBlocked = false;
    const promise = executeSpecialistThroughGovernedOpenCode({ plan, ownerScope: "owner:1", ownerId: 1, parentTaskId: parentTask.id, channel: "telegram", deliveryTarget: "telegram:private", workspaceId: "workspace_research", sourceSnapshot: approvedSourceSnapshot.manifestSha256, approvedSourceSnapshot, verificationCommand: { executable: "node", args: ["-e", "process.exit(0)"] }, overrides: {
      command: "fake-researcher",
      spawn: (_command, _args, options) => {
        try { fs.writeFileSync(path.join(options.cwd, "unauthorized.txt"), "blocked"); } catch { mutationBlocked = true; }
        return child as never;
      },
    } });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.stdout.emit("data", `${JSON.stringify({ researchFindings: { findings: ["parser baseline is readable"], sourceReferences: ["src/parser.ts"], identifiedIssues: [], uncertainties: ["synthetic"], recommendations: ["preserve baseline"] } })}\n`);
    child.emit("close", 0, null);
    const report = await promise;
    expect(report.status).toBe("completed");
    expect(mutationBlocked).toBe(true);
  });
});
