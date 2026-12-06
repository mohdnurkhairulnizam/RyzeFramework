import express from "express";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { ryzeOwnerContinuations, ryzeTasks } from "../drizzle/schema";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-owner-continuation-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-owner-continuation-test");
vi.stubEnv("RYZE_WORKER_OWNER_OPEN_ID", "ryze-owner-continuation-test");
vi.stubEnv("RYZE_WORKER_TOKEN", "test-worker-token");
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_FREELLMAPI_API_KEY", "test-only-dummy-key");

vi.mock("./routers/ryze", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./routers/ryze")>();
  return { ...actual, runOpenCodeChat: vi.fn(async () => ({ success: true, summary: "synthetic result" })) };
});

const db = await import("./db");
const { registerWorkerRoutes, requestGitHubBrowserExecution } = await import("./workerApi");

let server: Server;
let baseUrl = "";
let ownerId = 0;
const auth = { Authorization: "Bearer test-worker-token", "Content-Type": "application/json" };

beforeAll(async () => {
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.setTelegramAdminIdentity(ownerId, "12345");
  await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "test", version: "test", status: "online", automationPaused: false });
  const app = express();
  app.use(express.json());
  registerWorkerRoutes(app);
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a port.");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("durable browser-verification continuation", () => {
  it("persists the handoff, rejects a foreign sender, and resumes once for the owner", async () => {
    const session = await db.ensureSession(ownerId);
    const task = await db.createTask(ownerId, session.id, "Manage the authorized GitHub repository", "safe_analysis");
    const writeTask = await db.createTask(ownerId, session.id, "Push the authorized GitHub branch", "safe_analysis");
    const gatedWrite = await requestGitHubBrowserExecution({
      userId: ownerId,
      taskId: writeTask.id,
      sessionId: session.id,
      workerId: "primary",
      chatId: "12345",
      senderId: "12345",
      sourceMessageId: "6999",
      operation: { owner: "mohdnurkhairulnizam", repo: "RyzeFramework", operation: "push_branch", branch: "feature/test" },
    });
    expect(gatedWrite.status).toBe("waiting_for_owner_approval");
    expect(gatedWrite.approval?.status).toBe("pending");
    expect(gatedWrite.handoff).toBeNull();

    const execution = await requestGitHubBrowserExecution({
      userId: ownerId,
      taskId: task.id,
      sessionId: session.id,
      workerId: "primary",
      chatId: "12345",
      senderId: "12345",
      sourceMessageId: "7000",
      operation: { owner: "mohdnurkhairulnizam", repo: "RyzeFramework", operation: "inspect_repository" },
    });
    expect(execution.plan.risk).toBe("read_only");
    expect(execution.approval).toBeNull();
    const handoff = execution.handoff;
    expect(handoff.continuation.status).toBe("waiting_for_owner");
    expect(handoff.replyQueued).toBe(true);

    const database = await db.getDb();
    const [stored] = await database.select().from(ryzeOwnerContinuations).where(eq(ryzeOwnerContinuations.id, (handoff.continuation as { id: string }).id));
    expect(stored).toMatchObject({ status: "waiting_for_owner", chatId: "12345", senderId: "12345", checkpoint: "github:inspect_repository" });
    expect(stored!.ownerPrompt).not.toMatch(/password|token|captcha|secret/i);

    const foreign = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: auth,
      body: JSON.stringify({ workerId: "primary", chatId: "98765", senderId: "98765", senderUsername: "other", senderName: "Other", text: "verification complete", messageId: "7001", isPrivate: true }),
    });
    expect(foreign.status).toBe(202);
    expect(await foreign.json()).toMatchObject({ accepted: false, ignored: true });

    const resumed = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: auth,
      body: JSON.stringify({ workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner", senderName: "Owner", text: "verification complete", messageId: "7002", isPrivate: true }),
    });
    expect(resumed.status).toBe(202);
    expect(await resumed.json()).toMatchObject({ taskId: task.id, continuation: "resumed", replyQueued: true });

    const [afterResume] = await database.select().from(ryzeOwnerContinuations).where(eq(ryzeOwnerContinuations.id, handoff.continuation.id));
    expect(afterResume?.status).toBe("resuming");
    const [updatedTask] = await database.select().from(ryzeTasks).where(and(eq(ryzeTasks.id, task.id), eq(ryzeTasks.userId, ownerId)));
    expect(updatedTask?.status).toBe("IN_PROGRESS");

    const duplicate = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: auth,
      body: JSON.stringify({ workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner", senderName: "Owner", text: "done", messageId: "7003", isPrivate: true }),
    });
    expect(duplicate.status).toBe(202);
    const duplicateBody = await duplicate.json();
    expect(duplicateBody.accepted).toBe(true);
    expect(duplicateBody.continuation).toBeUndefined();
  });

  it("requires owner approval before opening pull requests or creating releases", async () => {
    const session = await db.ensureSession(ownerId);
    const pullRequestTask = await db.createTask(ownerId, session.id, "Open the authorized GitHub pull request", "safe_analysis");
    const releaseTask = await db.createTask(ownerId, session.id, "Create the authorized GitHub release", "safe_analysis");

    const pullRequest = await requestGitHubBrowserExecution({
      userId: ownerId,
      taskId: pullRequestTask.id,
      sessionId: session.id,
      workerId: "primary",
      chatId: "12345",
      senderId: "12345",
      sourceMessageId: "7010",
      operation: {
        owner: "mohdnurkhairulnizam",
        repo: "RyzeFramework",
        operation: "open_pull_request",
        branch: "feature/test",
        baseBranch: "main",
      },
    });
    expect(pullRequest.status).toBe("waiting_for_owner_approval");
    expect(pullRequest.plan.risk).toBe("external_write");
    expect(pullRequest.plan.requiresOwnerApproval).toBe(true);
    expect(pullRequest.approval?.toolName).toBe("github_browser:open_pull_request");
    expect(pullRequest.approval?.status).toBe("pending");
    expect(pullRequest.handoff).toBeNull();

    const release = await requestGitHubBrowserExecution({
      userId: ownerId,
      taskId: releaseTask.id,
      sessionId: session.id,
      workerId: "primary",
      chatId: "12345",
      senderId: "12345",
      sourceMessageId: "7011",
      operation: {
        owner: "mohdnurkhairulnizam",
        repo: "RyzeFramework",
        operation: "create_release",
        releaseTag: "v1.1.0",
      },
    });
    expect(release.status).toBe("waiting_for_owner_approval");
    expect(release.plan.risk).toBe("irreversible");
    expect(release.plan.requiresOwnerApproval).toBe(true);
    expect(release.approval?.toolName).toBe("github_browser:create_release");
    expect(release.approval?.status).toBe("pending");
    expect(release.handoff).toBeNull();
  });
});
