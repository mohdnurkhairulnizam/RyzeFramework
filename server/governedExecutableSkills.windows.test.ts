import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getVerifiedSandboxProvider, inspectSandboxBoundary } from "./sandboxBoundary";
import { activateExecutableSkill, runActiveExecutableSkill, stageExecutableSkill } from "./governedExecutableSkills";
import { cleanupSkill, fixtureSkill } from "./governedExecutableSkillTestFixtures";

const provider = process.platform === "win32" ? await getVerifiedSandboxProvider() : null;
describe.skipIf(!provider)("Windows AppContainer executable skill lifecycle (hosted-runner evidence)", () => {
  let sqlite: Database.Database; let root: string; let source: string;
  beforeAll(() => { sqlite = new Database(":memory:"); root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-ws2-windows-skill-")); source = fixtureSkill(); });
  afterAll(() => { sqlite.close(); cleanupSkill(root); cleanupSkill(source); });
  it("uses the real Windows provider for bounded staged tests, owner approval, immutable run and validated output", async () => {
    const boundary = await inspectSandboxBoundary();
    expect(boundary.status).toBe("enforced"); expect(boundary.provider).toBe("windows-appcontainer-job");
    expect(boundary.childProcessCoverage).toBe("verified"); expect(boundary.filesystemIsolation).toBe("verified");
    const runtime = await provider!.run({ command: process.execPath, args: ["-e", "process.stdout.write('ryze-node-runtime-ok')"], cwd: root, env: { HOME: root, TMPDIR: root, TZ: "UTC", NODE_NO_WARNINGS: "1" }, readOnlyPaths: [root, path.dirname(process.execPath)], writablePaths: [root], timeoutMs: 5_000, maxOutputBytes: 4_096 });
    expect(runtime.status, `${runtime.status}/${runtime.exitCode}; stderr=${runtime.stderr.slice(0, 200)}`).toBe("succeeded");
    expect(runtime.exitCode).toBe(0);
    const options = { sqlite, dataRoot: root };
    const staged = await stageExecutableSkill({ ownerId: 1, sourcePath: source, authorizeTestExecution: true, options });
    expect(staged.status, staged.reason).toBe("tested"); expect(staged.revisionStatus).toBe("TESTED"); expect(staged.approvalRequirement).not.toBeNull();
    await expect(activateExecutableSkill(1, staged.revisionId!, "windows-approval", () => false, options)).rejects.toThrow(/approval callback/);
    const active = await activateExecutableSkill(1, staged.revisionId!, "windows-approval", () => true, options);
    expect(active.status).toBe("ACTIVE");
    const run = await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options);
    expect(run.status).toBe("completed"); expect(run.output).toEqual({ sum: 14 }); expect(run.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
    const evidence = JSON.parse(fs.readFileSync(path.join(root, "governed-workspaces", "skills", staged.stageId, "evidence.json"), "utf8"));
    expect(evidence.boundary.provider).toBe("windows-appcontainer-job");
    expect(evidence.boundary.evidence.passed).toBe(true);
    expect(evidence.networkAttempt.status).toBe("denied");
    expect(evidence.fileChanges.changedPaths).toContain("output.json");
  }, 90_000);
});
