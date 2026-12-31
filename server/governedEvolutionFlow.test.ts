import express from "express";
import crypto from "node:crypto";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, appendFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("./governedOpenCodeRunner", async importOriginal => {
  const actual = await importOriginal<typeof import("./governedOpenCodeRunner")>();
  const { createGovernedTestExecutionFixture } = await import("./governedTestExecutionFixture");
  return {
    ...actual,
    runGovernedOpenCodeProcess: (input: Parameters<typeof actual.runGovernedOpenCodeProcess>[0], overrides?: Parameters<typeof actual.runGovernedOpenCodeProcess>[1]) =>
      actual.runGovernedOpenCodeProcess(input, {
        ...overrides,
        resolveExecutionProvider: async () => createGovernedTestExecutionFixture(),
      }),
  };
});

/**
 * WP-10/11/12/14 synthetic acceptance: a natural-language Telegram request
 * ("/governed-opencode evolve ...") goes through the governed OpenCode workspace,
 * an exact proposal, owner approval, candidate creation in isolation, and an
 * explicit owner promotion command. Failures are bounded and fail closed.
 */
const root = mkdtempSync(path.join(os.tmpdir(), "ryze-governed-evolve-"));
const sourceRoot = path.join(root, "source");
const fakeBin = path.join(root, "bin");
const dataRoot = path.join(root, "data");
mkdirSync(sourceRoot, { recursive: true });
mkdirSync(fakeBin, { recursive: true });
mkdirSync(dataRoot, { recursive: true });

execFileSync("git", ["init", "-q", sourceRoot]);
writeFileSync(path.join(sourceRoot, "README.md"), "synthetic governed source\n");
writeFileSync(path.join(sourceRoot, "notes.txt"), "line one\n");
execFileSync("git", ["-C", sourceRoot, "config", "user.email", "synthetic@example.invalid"]);
execFileSync("git", ["-C", sourceRoot, "config", "user.name", "Synthetic Acceptance"]);
execFileSync("git", ["-C", sourceRoot, "add", "."]);
execFileSync("git", ["-C", sourceRoot, "commit", "-qm", "synthetic baseline"]);
const sourceCommit = execFileSync("git", ["-C", sourceRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const sourceTree = execFileSync("git", ["-C", sourceRoot, "rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();

// Fake OpenCode: the last argument is the prompt. Behaviour is selected by markers in the goal.
// NEVER-OK: always fail. REPAIR-ME: fail on the primary prompt, succeed on the repair prompt.
const fakeOpenCode = path.join(fakeBin, "opencode");
writeFileSync(fakeOpenCode, `#!/bin/sh
PROMPT="$4"
case "$PROMPT" in
  *NEVER-OK*) printf 'synthetic failure\\n'; exit 1;;
esac
case "$PROMPT" in
  *REPAIR-ME*) case "$PROMPT" in *"Repair only"*) :;; *) printf 'synthetic first-attempt failure\\n'; exit 1;; esac;;
esac
printf 'appended %s\\n' "$PROMPT" >> notes.txt
printf '%s\\n' '{"status":"synthetic-success"}'
`);
chmodSync(fakeOpenCode, 0o755);

process.env.RYZE_DATA_DIR = dataRoot;
process.env.RYZE_LOCAL_MODE = "true";
process.env.RYZE_LOCAL_OWNER_OPEN_ID = "synthetic-evolve-owner";
process.env.RYZE_WORKER_OWNER_OPEN_ID = "synthetic-evolve-owner";
process.env.RYZE_WORKER_TOKEN = "synthetic-worker-token";
process.env.RYZE_FREELLMAPI_API_KEY = "synthetic-only-key";
process.env.RYZE_GOVERNED_SOURCE_REPOSITORY_ROOT = sourceRoot;
process.env.RYZE_GOVERNED_SOURCE_COMMIT = sourceCommit;
process.env.RYZE_GOVERNED_SOURCE_TREE = sourceTree;
process.env.PATH = `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`;

const db = await import("./db");
const { registerWorkerRoutes } = await import("./workerApi");
const { readGovernedActiveRevision, governedRevisionStoreRoot } = await import("./governedRevisionStore");
const { getSelfModificationProposal } = await import("./selfModification");
const { eq } = await import("drizzle-orm");
const { ryzeWorkerCommands } = await import("../drizzle/schema");

let server: Server;
let baseUrl = "";
let ownerId = 0;
let candidateOne: Awaited<ReturnType<typeof evolveToCandidate>>;
const auth = { Authorization: "Bearer synthetic-worker-token", "Content-Type": "application/json" };

async function inbound(text: string, messageId: string, senderId = "700001", chatId = senderId) {
  return fetch(`${baseUrl}/api/worker/v1/inbound`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ workerId: "primary", chatId, senderId, senderUsername: "synthetic-owner", senderName: "Synthetic Owner", text, messageId, isPrivate: true }),
  });
}

async function lastResultText(messageId: string) {
  const dbi = await db.getDb();
  const rows = await dbi.select().from(ryzeWorkerCommands).where(eq(ryzeWorkerCommands.workerId, "primary"));
  const match = rows.map(row => row.payload ? JSON.parse(row.payload) as Record<string, unknown> : {}).filter(payload => String(payload.sourceMessageId ?? "") === messageId).map(payload => String(payload.text ?? ""));
  return match[match.length - 1] ?? "";
}

function candidateDir(candidateId: string) {
  return path.join(governedRevisionStoreRoot(), "revisions", crypto.createHash("sha256").update(candidateId).digest("hex"));
}

beforeAll(async () => {
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.setTelegramAdminIdentity(ownerId, "700001");
  await db.setSelfModificationApprovalCode(ownerId, "synthetic-master-code");
  await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "synthetic", version: "test", status: "online", automationPaused: false });
  const session = await db.ensureSession(ownerId);
  await db.createTask(ownerId, session.id, "Natural language governed evolution", "governed_opencode");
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

/** Runs evolve -> approve and returns the candidate details. */
async function evolveToCandidate(goal: string, tag: string) {
  const evolve = await inbound(`/governed-opencode evolve ${goal} --path notes.txt`, `${tag}0001`);
  expect(evolve.status).toBe(202);
  const body = await evolve.json() as { phase: string; approvalId: string; proposalId: string };
  expect(body.phase).toBe("approval_requested");
  const reply = await lastResultText(`${tag}0001`);
  const match = reply.match(/\/governed-opencode approve (\S+) (\S+) ([a-f0-9]{64}) ([A-Za-z0-9_-]+)/);
  expect(match).not.toBeNull();
  const [, proposalId, approvalId, hash, requestMessageId] = match!;
  expect(proposalId).toBe(body.proposalId);
  const approve = await inbound(`/governed-opencode approve ${proposalId} ${approvalId} ${hash} ${requestMessageId}`, `${tag}0002`);
  expect(approve.status).toBe(202);
  const approveBody = await approve.json() as { phase: string; candidateId: string };
  expect(approveBody.phase).toBe("candidate_created");
  return { proposalId: proposalId!, approvalId: approvalId!, hash: hash!, candidateId: approveBody.candidateId };
}

describe("natural-language governed evolution (WP-10/11/12/14)", () => {
  it("retries once with the already-approved repair method after a failed first attempt", async () => {
    const evolve = await inbound("/governed-opencode evolve Please fix REPAIR-ME so the notes grow --path notes.txt", "12000001");
    const body = await evolve.json() as { phase: string; proposalId: string };
    expect(body.phase).toBe("approval_requested");
    const stored = await getSelfModificationProposal(ownerId, body.proposalId);
    const proposal = stored!.proposal as unknown as { methodKey: string; limits: { maxAttempts: number } };
    expect(proposal.methodKey).toBe("opencode.run.repair-v1");
    expect(proposal.limits.maxAttempts).toBe(2);
  }, 120_000);

  it("stops safely after the bounded budget when OpenCode keeps failing", async () => {
    const evolve = await inbound("/governed-opencode evolve NEVER-OK please change the notes --path notes.txt", "13000001");
    expect(evolve.status).toBe(202);
    const body = await evolve.json() as { phase: string; stopReason?: string };
    expect(body.phase).toBe("stopped");
    expect(body.stopReason).toBeTruthy();
    expect(await lastResultText("13000001")).toContain("Nothing was changed");
  }, 120_000);

  it("rejects tampered candidates, foreign chats, and invalid scopes", async () => {
    candidateOne = await evolveToCandidate("Add one more line to the notes file", "1400");
    const dir = candidateDir(candidateOne.candidateId);
    const originalBytes = readFileSync(path.join(dir, "notes.txt"));
    appendFileSync(path.join(dir, "notes.txt"), "tampered\n");
    const tampered = await inbound(`/governed-opencode promote ${candidateOne.candidateId} ${candidateOne.approvalId}`, "14000003");
    expect(tampered.status).toBe(202);
    expect((await tampered.json() as { governed?: string }).governed).toBe("rejected");
    expect(readGovernedActiveRevision()).toBeNull();
    writeFileSync(path.join(dir, "notes.txt"), originalBytes);

    const foreign = await inbound(`/governed-opencode evolve Add a line to the notes --path notes.txt`, "14000010", "700002", "700002");
    expect(await foreign.json()).toMatchObject({ accepted: false, ignored: true });
    const badPath = await inbound("/governed-opencode evolve Change the notes --path ../escape.txt", "14000011");
    expect(badPath.status).toBe(202);
    expect((await badPath.json() as { governed?: string }).governed).toBe("rejected");
    const noPath = await inbound("/governed-opencode evolve Change everything", "14000012");
    expect(noPath.status).toBe(202);
    expect((await noPath.json() as { governed?: string }).governed).toBe("rejected");
  }, 120_000);

  it("fails closed and records rolled_back when the revision store cannot accept the candidate", async () => {
    const run = await evolveToCandidate("Add a third appended line to the notes", "1600");
    const dir = candidateDir(run.candidateId);
    const manifest = JSON.parse(readFileSync(path.join(dir, "candidate-manifest.json"), "utf8")) as { files: Array<{ path: string; digest: string }> };
    const revision = `candidate-${crypto.createHash("sha256").update(JSON.stringify(manifest.files.map(file => [file.path, file.digest]))).digest("hex").slice(0, 24)}`;
    mkdirSync(path.join(governedRevisionStoreRoot(), "revisions", crypto.createHash("sha256").update(revision).digest("hex")), { recursive: true });
    const promote = await inbound(`/governed-opencode promote ${run.candidateId} ${run.approvalId}`, "16000003");
    expect(promote.status).toBe(202);
    expect((await promote.json() as { governed?: string }).governed).toBe("rejected");
    expect(readGovernedActiveRevision()).toBeNull();
    const record = await getSelfModificationProposal(ownerId, run.proposalId);
    expect(record?.status).toBe("rolled_back");
    expect(existsSync(dir)).toBe(true);
  }, 120_000);

  it("applies a verified candidate only on the explicit promote command, then refuses replays and stale proposals", async () => {
    const run = candidateOne;
    const candidateReply = await lastResultText("14000002");
    expect(candidateReply).toContain(`/governed-opencode promote ${run.candidateId} ${run.approvalId}`);
    expect((await getSelfModificationProposal(ownerId, run.proposalId))?.status).toBe("owner_approved");

    const promote = await inbound(`/governed-opencode promote ${run.candidateId} ${run.approvalId}`, "17000001");
    expect(promote.status).toBe(202);
    const promoted = await promote.json() as { phase: string; activeRevision: string; checkpointId: string };
    expect(promoted.phase).toBe("promoted");
    expect(promoted.activeRevision).toMatch(/^candidate-[a-f0-9]{24}$/);
    expect(readGovernedActiveRevision()).toBe(promoted.activeRevision);
    expect((await getSelfModificationProposal(ownerId, run.proposalId))?.status).toBe("promoted");
    const revisionFile = path.join(governedRevisionStoreRoot(), "revisions", crypto.createHash("sha256").update(promoted.activeRevision).digest("hex"), "notes.txt");
    expect(readFileSync(revisionFile, "utf8")).toMatch(/^line one\nappended Add one more line to the notes file\n$/);
    expect(readFileSync(path.join(sourceRoot, "notes.txt"), "utf8")).toBe("line one\n");

    const replay = await inbound(`/governed-opencode promote ${run.candidateId} ${run.approvalId}`, "17000002");
    expect(replay.status).toBe(202);
    expect((await replay.json() as { governed?: string }).governed).toBe("rejected");
    expect(readGovernedActiveRevision()).toBe(promoted.activeRevision);

    const stale = await evolveToCandidate("Add a fourth appended line to the notes", "1800");
    const stalePromote = await inbound(`/governed-opencode promote ${stale.candidateId} ${stale.approvalId}`, "18000003");
    expect(stalePromote.status).toBe(202);
    expect((await stalePromote.json() as { governed?: string }).governed).toBe("rejected");
    expect(readGovernedActiveRevision()).toBe(promoted.activeRevision);
  }, 180_000);
});
