import express from "express";
import crypto from "node:crypto";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("./governedOpenCodeRunner", async importOriginal => {
  const actual = await importOriginal<typeof import("./governedOpenCodeRunner")>();
  const { createGovernedTestExecutionFixture } = await import("./governedTestExecutionFixture");
  return {
    ...actual,
    runGovernedOpenCodeProcess: (input: Parameters<typeof actual.runGovernedOpenCodeProcess>[0]) =>
      actual.runGovernedOpenCodeProcess(input, {
        resolveExecutionProvider: async () => createGovernedTestExecutionFixture(),
      }),
  };
});

const root = mkdtempSync(path.join(os.tmpdir(), "ryze-governed-worker-e2e-"));
const sourceRoot = path.join(root, "source");
const fakeBin = path.join(root, "bin");
const dataRoot = path.join(root, "data");
mkdirSync(sourceRoot, { recursive: true });
mkdirSync(fakeBin, { recursive: true });
mkdirSync(dataRoot, { recursive: true });

execFileSync("git", ["init", "-q", sourceRoot]);
writeFileSync(path.join(sourceRoot, "README.md"), "synthetic governed source\n");
execFileSync("git", ["-C", sourceRoot, "config", "user.email", "synthetic@example.invalid"]);
execFileSync("git", ["-C", sourceRoot, "config", "user.name", "Synthetic Acceptance"]);
execFileSync("git", ["-C", sourceRoot, "add", "README.md"]);
execFileSync("git", ["-C", sourceRoot, "commit", "-qm", "synthetic baseline"]);
const sourceCommit = execFileSync("git", ["-C", sourceRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const sourceTree = execFileSync("git", ["-C", sourceRoot, "rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
const artifactText = "synthetic governed artifact\n";
const artifactDigest = execFileSync("sha256sum", [], { input: artifactText, encoding: "utf8" }).split(" ")[0];
const fakeOpenCode = path.join(fakeBin, "opencode");
writeFileSync(fakeOpenCode, `#!/bin/sh\nmkdir -p artifacts\nprintf '%s' '${artifactText}' > artifacts/result.txt\nprintf '%s\\n' '{"status":"synthetic-success"}'\n`);
chmodSync(fakeOpenCode, 0o755);

process.env.RYZE_DATA_DIR = dataRoot;
process.env.RYZE_LOCAL_MODE = "true";
process.env.RYZE_LOCAL_OWNER_OPEN_ID = "synthetic-governed-owner";
process.env.RYZE_WORKER_OWNER_OPEN_ID = "synthetic-governed-owner";
process.env.RYZE_WORKER_TOKEN = "synthetic-worker-token";
process.env.RYZE_FREELLMAPI_API_KEY = "synthetic-only-key";
process.env.RYZE_GOVERNED_SOURCE_REPOSITORY_ROOT = sourceRoot;
process.env.RYZE_GOVERNED_SOURCE_COMMIT = sourceCommit;
process.env.RYZE_GOVERNED_SOURCE_TREE = sourceTree;
process.env.PATH = `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`;

const db = await import("./db");
const { registerWorkerRoutes } = await import("./workerApi");
const { buildExactSelfEvolutionProposal } = await import("./governedSelfEvolution");
const { createExactSelfEvolutionProposal } = await import("./selfModification");
const { readGovernedActiveRevision, governedRevisionStoreRoot } = await import("./governedRevisionStore");
const { eq } = await import("drizzle-orm");
const { ryzeWorkerCommands } = await import("../drizzle/schema");

let server: Server;
let baseUrl = "";
let ownerId = 0;
let proposalId = "";
let proposalHash = "";
const auth = { Authorization: "Bearer synthetic-worker-token", "Content-Type": "application/json" };

async function inbound(text: string, messageId: string, senderId = "700001", chatId = senderId) {
  return fetch(`${baseUrl}/api/worker/v1/inbound`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ workerId: "primary", chatId, senderId, senderUsername: "synthetic-owner", senderName: "Synthetic Owner", text, messageId, isPrivate: true }),
  });
}

beforeAll(async () => {
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.setTelegramAdminIdentity(ownerId, "700001");
  await db.setSelfModificationApprovalCode(ownerId, "synthetic-master-code");
  await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "synthetic", version: "test", status: "online", automationPaused: false });
  const session = await db.ensureSession(ownerId);
  const task = await db.createTask(ownerId, session.id, "Create the synthetic governed artifact", "governed_opencode");
  proposalId = "proposal_synthetic_e2e";
  const proposal = buildExactSelfEvolutionProposal({
    proposalId,
    ownerScope: `owner:${ownerId}`,
    goal: "Create the synthetic governed artifact",
    baselineRevision: sourceCommit,
    workspaceRevision: "candidate-synthetic-e2e",
    allowedPaths: ["artifacts/result.txt"],
    methodKey: "opencode.synthetic-artifact-v1",
    providerBoundary: "local-fake-opencode",
    deliveryTarget: "telegram:700001",
    evidence: {
      jobId: "job_synthetic_e2e",
      proposalId,
      ownerScope: `owner:${ownerId}`,
      baselineRevision: sourceCommit,
      workspaceRevision: sourceCommit,
      changedFiles: [],
      artifacts: [{ path: "artifacts/result.txt", bytes: Buffer.byteLength(artifactText), digest: artifactDigest, mediaType: "text/plain" }],
      reports: [{ kind: "test_report", name: "synthetic acceptance", status: "passed", command: "synthetic", summary: "passed", durationMs: 1 }],
    },
    maxAttempts: 1,
    timeLimitSeconds: 10,
    recoveryLimit: 1,
  });
  proposalHash = proposal.proposalHash;
  const storedProposal = await createExactSelfEvolutionProposal(ownerId, task.id, proposal);
  if (!storedProposal) throw new Error("Synthetic governed proposal was not persisted.");
  proposalId = storedProposal.id;
  const app = express();
  app.use(express.json());
  registerWorkerRoutes(app);
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Synthetic worker server did not bind.");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await db.closeDb();
  rmSync(root, { recursive: true, force: true });
});

describe("authenticated Telegram governed execution", () => {
  it("runs request, exact approval, governed process, artifact validation, candidate creation, and delivery through the worker API", async () => {
    const activeBefore = path.join(governedRevisionStoreRoot(), "active-revision.json");
    const beforeBytes = existsSync(activeBefore) ? readFileSync(activeBefore) : null;
    const request = await inbound(`/governed-opencode request ${proposalId}`, "10000001");
    expect(request.status).toBe(202);
    const requestBody = await request.json() as { phase: string; approvalId: string };
    expect(requestBody.phase).toBe("approval_requested");
    expect(requestBody.approvalId).toMatch(/^selfmod_approval_/);

    const approved = await inbound(`/governed-opencode approve ${proposalId} ${requestBody.approvalId} ${proposalHash} 10000001`, "10000002");
    expect(approved.status).toBe(202);
    const approvedBody = await approved.json() as { phase: string; candidateId: string; dispatchJobId: string };
    expect(approvedBody).toMatchObject({ phase: "candidate_created" });
    expect(approvedBody.candidateId).toMatch(/^candidate_/);
    expect(approvedBody.dispatchJobId).toMatch(/^dispatch_/);

    const afterBytes = existsSync(activeBefore) ? readFileSync(activeBefore) : null;
    expect(afterBytes).toEqual(beforeBytes);
    const candidateKey = crypto.createHash("sha256").update(approvedBody.candidateId).digest("hex");
    const candidate = path.join(governedRevisionStoreRoot(), "revisions", candidateKey, "candidate-manifest.json");
    expect(existsSync(candidate)).toBe(true);
    const commands = await db.getDb();
    const queued = await commands.select().from(ryzeWorkerCommands).where(eq(ryzeWorkerCommands.workerId, "primary"));
    const resultCommand = queued.map(row => row.payload ? JSON.parse(row.payload) as Record<string, unknown> : {}).find(payload => String(payload.text ?? "").includes("candidate"));
    expect(resultCommand).toMatchObject({ chatId: "700001", senderId: "700001", sourceMessageId: "10000002" });
    expect(readGovernedActiveRevision()).toBeNull();
  });

  it("rejects foreign private chats, replayed approvals, and unauthenticated worker calls", async () => {
    const foreign = await inbound(`/governed-opencode request ${proposalId}`, "2001", "700002", "700002");
    expect(await foreign.json()).toMatchObject({ accepted: false, ignored: true });
    const unauthorized = await fetch(`${baseUrl}/api/worker/v1/inbound`, { method: "POST", headers: { ...auth, Authorization: "Bearer wrong" }, body: JSON.stringify({ workerId: "primary", chatId: "700001", senderId: "700001", text: "x", messageId: "2002", isPrivate: true }) });
    expect(unauthorized.status).toBe(401);
    const replay = await inbound(`/governed-opencode approve ${proposalId} invalidapproval ${proposalHash} 1001`, "2003");
    expect(replay.status).toBe(202);
    expect((await replay.json() as { governed?: string }).governed).toBe("rejected");
  });
});
