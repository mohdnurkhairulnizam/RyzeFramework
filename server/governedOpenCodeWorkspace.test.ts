import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-governed-workspace-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "workspace-owner");
const db = await import("./db");
const journal = await import("./governedActionJournal");
const workspace = await import("./governedOpenCodeWorkspace");

beforeAll(async () => { await db.getDb(); await db.ensureLocalOwner(); });
afterAll(async () => { await db.closeDb(); vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

describe("governed OpenCode workspace policy", () => {
  it("rejects traversal, absolute paths, and protected directories", () => {
    for (const value of ["../server/index.ts", "/tmp/x", "C:\\secret\\x", ".env/token", "data/out.txt"]) {
      expect(() => workspace.validateWorkspaceRelativePath(value)).toThrow();
    }
    expect(workspace.validateWorkspaceRelativePath("skills/example.ts")).toBe("skills/example.ts");
  });

  it("creates a sanitized bounded manifest and omits environment values", () => {
    const manifest = workspace.createWorkspaceManifest({ workspaceId: "ws_test_1234", jobId: "job_test_1234", proposalId: "proposal_test_1234", ownerScope: "owner:1", profile: "build", sourceSnapshot: "sha256:abc", allowedPaths: ["skills/example.ts"], environmentNames: ["API_KEY", "HOME"] });
    expect(manifest.limits.allowNetwork).toBe(false);
    expect(manifest.environment).toEqual({ names: ["API_KEY", "HOME"], valuesOmitted: true });
    expect(manifest.deniedPaths).toContain(".env");
  });

  it("redacts secrets and bounds evidence", () => {
    const evidence = workspace.sanitizeEvidence("Authorization: Bearer super-secret password=hunter2", 32);
    expect(evidence).not.toContain("super-secret");
    expect(evidence).not.toContain("hunter2");
    expect(Buffer.byteLength(evidence)).toBeLessThanOrEqual(32);
  });
});

describe("durable governed action journal", () => {
  it("writes before execution, enforces transitions, isolates owners, and recovers running work", async () => {
    const row = await journal.journalPreAction({ jobId: "job_test_1234", proposalId: "proposal_test_1234", ownerScope: "owner:1", workspaceId: "ws_test_1234", sequence: 0, actionType: "test", methodKey: "bounded-test", input: { password: "hidden" }, allowedScope: ["skills/example.ts"] });
    expect(row.status).toBe("planned");
    expect(await journal.startJournalAction("owner:1", row.jobId, row.id)).toBe(true);
    expect((await journal.listActionJournal("owner:2")).length).toBe(0);
    expect(await journal.recoverInterruptedActions("owner:1", "test restart")).toBe(1);
    const recovered = await journal.latestActionForJob("owner:1", row.jobId);
    expect(recovered?.status).toBe("interrupted");
    expect(recovered?.failureCategory).toBe("crash");
    expect(recovered?.evidence).not.toContain("hidden");
    await expect(journal.finishJournalAction({ ownerScope: "owner:1", jobId: row.jobId, id: row.id, status: "succeeded" })).resolves.toBe(false);
  });
});
