import express from "express";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { ryzeFiles, ryzeWorkerCommands } from "../drizzle/schema";
import { FILE_RETENTION_MS } from "../shared/fileRetention";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-telegram-files-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-file-transfer-test");
vi.stubEnv("RYZE_WORKER_OWNER_OPEN_ID", "ryze-file-transfer-test");
vi.stubEnv("RYZE_WORKER_TOKEN", "test-worker-token");
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_FREELLMAPI_API_KEY", "test-only-dummy-key");

vi.mock("./routers/ryze", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./routers/ryze")>();
  return {
    ...actual,
    runOpenCodeChat: vi.fn(async () => ({ success: true, summary: "## Key points\n\n- The project is a safe local agent.\n- File sending stays private." })),
  };
});

const db = await import("./db");
const selfModification = await import("./selfModification");
const { registerWorkerRoutes, buildGeneratedSummaryArtifact, buildGeneratedPdfArtifact, requestsFileContent, requestsGeneratedSummaryFile, requestsNewTextFile, requestsLatestFile, requestsMemorySummary, requestsArtifactConversion, parseExplicitTimerCommand } = await import("./workerApi");
const { createOpenCodeLiveToolRegistry } = await import("./openCodeLiveTools");
const ryzeRouter = await import("./routers/ryze");
const storage = await import("./storage");

let server: Server;
let baseUrl = "";
let ownerId = 0;
const auth = { Authorization: "Bearer test-worker-token" };

beforeAll(async () => {
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.setTelegramAdminIdentity(ownerId, "12345");
  await db.upsertWorkerHeartbeat(ownerId, {
    workerId: "primary", hostname: "test", version: "test", status: "online", automationPaused: false,
  });
  const app = express();
  app.use(express.json({ limit: "50mb" }));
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

async function uploadFile(overrides: Record<string, string> = {}, body = Buffer.from("# Stage 1 file\nContent for test.\n")) {
  return fetch(`${baseUrl}/api/worker/v1/inbound-file`, {
    method: "POST",
    headers: {
      ...auth,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(body.length),
      "X-Ryze-Worker-Id": "primary",
      "X-Ryze-Chat-Id": "12345",
      "X-Ryze-Sender-Id": "12345",
      "X-Ryze-Sender-Username": "owner",
      "X-Ryze-Message-Id": "9001",
      "X-Ryze-File-Name": encodeURIComponent("brief.md"),
      "X-Ryze-Mime-Type": "text/markdown",
      "X-Ryze-Private": "true",
      "X-Ryze-Has-Caption": "false",
      ...overrides,
    },
    body,
  });
}

async function reportFileRejection(reason: string, senderId = "12345", extra: Record<string, unknown> = {}) {
  return fetch(`${baseUrl}/api/worker/v1/file-rejections`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ workerId: "primary", senderId, senderUsername: "owner", reason, ...extra }),
  });
}

describe("Telegram file transfer boundary", () => {
  it("shows fixed rejection events in the owner Telegram activity feed without identifiers or file data", async () => {
    const reasons = ["unsupported_type", "size_limit", "invalid_content", "private_chat_required", "server_rejected"] as const;
    for (const reason of reasons) {
      const response = await reportFileRejection(reason);
      expect(response.status).toBe(202);
      expect(await response.json()).toEqual({ accepted: true });
    }

    const logs = (await db.getTelegramControl(ownerId)).logs;
    const rejectionLogs = logs.filter(log => String(log.status).startsWith("file-rejected-"));
    expect(rejectionLogs).toHaveLength(reasons.length);
    expect(rejectionLogs.map(log => log.status).sort()).toEqual(reasons.map(reason => `file-rejected-${reason}`).sort());
    expect(rejectionLogs.every(log => log.direction === "system" && log.telegramUserId === null && log.chatId === null)).toBe(true);
    const persisted = JSON.stringify(rejectionLogs);
    expect(persisted).not.toContain("unsupported.exe");
    expect(persisted).not.toContain("invalid-utf8.txt");
    expect(persisted).not.toContain("malformed.json");
    expect(persisted).not.toContain("private file body");

    const unsafePayload = await reportFileRejection("unsupported_type", "12345", { fileName: "unsupported.exe", fileContent: "private file body" });
    expect(unsafePayload.status).toBe(400);
    const unknownSender = await reportFileRejection("unsupported_type", "66666");
    expect(await unknownSender.json()).toMatchObject({ accepted: false, ignored: true });
    expect((await db.getTelegramControl(ownerId)).logs.filter(log => String(log.status).startsWith("file-rejected-")).length).toBe(reasons.length);
  });

  it("accepts only explicit timer commands, never natural-language timer requests", () => {
    expect(parseExplicitTimerCommand("/timer in 10s | Reveal the answer")).toEqual({ action: "schedule", when: { after: "10s" }, prompt: "Reveal the answer" });
    expect(parseExplicitTimerCommand("/timer at 5:30pm | Follow up")).toEqual({ action: "schedule", when: { at: "5:30pm" }, prompt: "Follow up" });
    expect(parseExplicitTimerCommand("/timer list")).toEqual({ action: "list" });
    expect(parseExplicitTimerCommand("send me a random message in 10 seconds")).toBeNull();
  });

  it("creates the exact requested temporary text file through OpenCode and queues that task-bound artifact", async () => {
    let createdLocalPath = "";
    const testDirectoryName = `Ryze-Test-002-${process.pid}-${Date.now()}`;
    vi.mocked(ryzeRouter.runOpenCodeChat).mockImplementationOnce(async (userId, _sessionId, task, _fileContext, options) => {
      const tool = createOpenCodeLiveToolRegistry().get("ryze_create_text_file");
      expect(tool).toBeDefined();
      const input = tool!.validateInput({
        directoryName: testDirectoryName,
        fileName: "ryze-live-test-002.txt",
        content: "RYZE LIVE SMOKE TEST 002\nRevision: 20d3279\nTask: Standalone task execution\nFile creation: SUCCESS\nTelegram delivery: PENDING",
      });
      const value = await tool!.execute(input, {
        ownerId: userId,
        origin: { kind: "telegram", ownerId: userId, ...options!.telegramOrigin },
        taskId: task.id,
        requestedBy: "model",
        ownerConfirmed: false,
        runtime: "enabled",
        maximumRisk: "L2_CONTROLLED_EXECUTION",
      });
      const validated = tool!.validateResult(value) as { localPath: string };
      createdLocalPath = validated.localPath;
      expect(validated).toMatchObject({ originalName: "ryze-live-test-002.txt", verified: true });
      return { success: true, summary: "The requested text file was created and verified." };
    });

    const prompt = "Create a new text file named ryze-live-test-002.txt and send me the file as a Telegram attachment.";
    expect(requestsNewTextFile(prompt)).toBe(true);
    expect(requestsGeneratedSummaryFile(prompt)).toBe(false);
    expect(requestsLatestFile(prompt)).toBe(false);

    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: prompt, messageId: "9090", isPrivate: true,
      }),
    });
    const responseBody = await response.json();
    expect(response.status).toBe(202);
    expect(responseBody).toMatchObject({ accepted: true, fileQueued: true, artifactVerified: true });
    const task = (await db.getDashboard(ownerId)).tasks.find(item => item.prompt === prompt);
    expect(task).toBeTruthy();
    const generated = (await db.listFiles(ownerId)).find(file => file.taskId === task!.id && file.generatorLabel === "opencode-local-text-file-v1");
    expect(generated).toMatchObject({
      originalName: "ryze-live-test-002.txt",
      mimeType: "text/plain",
      source: "generated",
      telegramChatId: "12345",
      telegramSenderId: "12345",
    });
    const actualBytes = await readFile(await storage.getStoredFilePath(generated!.storageKey));
    expect(actualBytes.toString("utf8")).toBe("RYZE LIVE SMOKE TEST 002\nRevision: 20d3279\nTask: Standalone task execution\nFile creation: SUCCESS\nTelegram delivery: PENDING");
    const commands = await db.listWorkerCommands(ownerId, "primary", 0);
    const send = commands.find(command => command.command === "send_file" && command.payload?.includes(generated!.id));
    expect(send).toBeTruthy();
    expect(send!.payload).toContain("ryze-live-test-002.txt");
    expect(send!.payload).not.toContain("safe-note.txt");

    await storage.storageDelete(generated!.storageKey);
    await db.deleteFileMetadataForUser(generated!.id, ownerId);
    if (createdLocalPath) await rm(path.dirname(createdLocalPath), { recursive: true, force: true });
  });

  it("routes Telegram descriptive image requests to the governed proposal path instead of OpenCode", async () => {
    vi.mocked(ryzeRouter.runOpenCodeChat).mockClear();
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderName: "Owner",
        text: "create a realistic cat image playing in the cat cafe with his friends",
        messageId: "9250", isPrivate: true,
      }),
    });
    const result = await response.json() as { taskId: string; governedImageProposal?: boolean };
    expect(response.status).toBe(202);
    expect(result.governedImageProposal).toBe(true);
    expect(vi.mocked(ryzeRouter.runOpenCodeChat)).not.toHaveBeenCalled();
    const task = (await db.getDashboard(ownerId)).tasks.find(item => item.id === result.taskId)!;
    expect(task.action).toBe("create_image");
    expect(task.summary).toContain("prepared proposal");
    expect((await selfModification.listSelfModificationProposals(ownerId)).some(proposal => proposal?.taskId === result.taskId && proposal.status === "tested")).toBe(true);
  });

  it("answers a standalone Telegram greeting locally without dispatching OpenCode or tools", async () => {
    vi.mocked(ryzeRouter.runOpenCodeChat).mockClear();
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderName: "Owner",
        text: "morning ryze", messageId: "9251", isPrivate: true,
      }),
    });
    const result = await response.json() as { taskId: string; accepted: boolean; replyQueued: boolean; fileQueued: boolean };
    expect(response.status).toBe(202);
    expect(result).toMatchObject({ accepted: true, replyQueued: true, fileQueued: false });
    expect(vi.mocked(ryzeRouter.runOpenCodeChat)).not.toHaveBeenCalled();
    const task = (await db.getDashboard(ownerId)).tasks.find(item => item.id === result.taskId)!;
    expect(task.action).toBe("simple_greeting");
    expect(task.status).toBe("COMPLETED");
    expect(task.summary).toBe("Good morning! What would you like me to take care of?");
    expect(JSON.parse(task.executionEvidence ?? "{}")).toMatchObject({
      kind: "response", source: "ryze-telegram-greeting", verified: true, toolCalls: 0, tools: [],
    });
    const secondResponse = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "12345", senderId: "12345", senderName: "Owner", text: "good evening", messageId: "9252", isPrivate: true }),
    });
    const secondResult = await secondResponse.json() as { taskId: string };
    const secondTask = (await db.getDashboard(ownerId)).tasks.find(item => item.id === secondResult.taskId)!;
    expect(secondTask.sessionId).toBe(task.sessionId);
  });

  it("enforces the three sub-admin roles, display names, session isolation, and recovery-code non-escalation", async () => {
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "77777", displayName: "Chat Helper", permission: "chat_only" });
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "88888", displayName: "Assistant Ava", permission: "assistant" });
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "99999", displayName: "Ops Lee", permission: "operations" });
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "@legacyhelper", displayName: "Legacy Helper", permission: "assistant" });

    const fileCount = (await db.listFiles(ownerId)).length;
    const deniedFile = await uploadFile({
      "X-Ryze-Chat-Id": "77777", "X-Ryze-Sender-Id": "77777", "X-Ryze-Message-Id": "9200",
    });
    expect(deniedFile.status).toBe(403);
    expect((await db.listFiles(ownerId)).length).toBe(fileCount);

    const sendInbound = (senderId: string, text: string, messageId: string, senderUsername?: string) => fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: senderId, senderId, senderUsername, senderName: "Telegram name", text, messageId, isPrivate: true }),
    });
    const deniedMemory = await sendInbound("77777", "Please summarize my memory.", "9201");
    expect(await deniedMemory.json()).toMatchObject({ accepted: true, denied: "owner-context" });

    vi.mocked(ryzeRouter.runOpenCodeChat).mockClear();
    const chatReply = await sendInbound("77777", "Hello from Chat Helper", "9202");
    const chatResult = await chatReply.json() as { taskId: string };
    expect(chatReply.status).toBe(202);
    expect(chatResult.taskId).toBeTruthy();
    const assistantReply = await sendInbound("88888", "Hello from Assistant Ava", "9203");
    const assistantResult = await assistantReply.json() as { taskId: string };
    expect(assistantReply.status).toBe(202);
    const chatTask = (await db.getDashboard(ownerId)).tasks.find(task => task.id === chatResult.taskId)!;
    const assistantTask = (await db.getDashboard(ownerId)).tasks.find(task => task.id === assistantResult.taskId)!;
    expect(chatTask.sessionId).not.toBe(assistantTask.sessionId);
    const modelPrompts = vi.mocked(ryzeRouter.runOpenCodeChat).mock.calls.map(call => call[2].prompt);
    expect(modelPrompts.some(prompt => prompt.includes("Assistant Ava") && prompt.includes("They are not the owner"))).toBe(true);
    const queuedReplies = await db.listWorkerCommands(ownerId, "primary", 0);
    const replyTexts = queuedReplies.filter(command => command.command === "send_message")
      .map(command => JSON.parse(command.payload ?? "{}") as { chatId?: string; text?: string });
    expect(replyTexts.some(command => command.chatId === "88888" && command.text?.startsWith("Ryze: Assistant Ava,"))).toBe(true);

    const legacyPrivate = await sendInbound("61616", "Hello from the legacy username account", "9211", "LEGACYHELPER");
    expect(await legacyPrivate.json()).toMatchObject({ accepted: true, replyQueued: true });
    const legacyGroup = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "-1006161616161", senderId: "61616", senderUsername: "legacyhelper", senderName: "Legacy Helper", text: "@Ryze Hello from the group", messageId: "9212", isPrivate: false, isGroup: true, isAddressed: true }),
    });
    expect(await legacyGroup.json()).toMatchObject({ accepted: true, replyQueued: true });
    const legacyReplies = (await db.listWorkerCommands(ownerId, "primary", 0))
      .filter(command => command.command === "send_message")
      .map(command => JSON.parse(command.payload ?? "{}") as { chatId?: string; text?: string });
    expect(legacyReplies.some(command => command.chatId === "61616" && command.text?.startsWith("Ryze: Legacy Helper,"))).toBe(true);
    expect(legacyReplies.some(command => command.chatId === "-1006161616161" && command.text?.startsWith("Ryze: Legacy Helper,"))).toBe(true);

    const statusReply = await sendInbound("99999", "/status", "9204");
    expect(await statusReply.json()).toMatchObject({ accepted: true, status: "online" });

    const realFetch = globalThis.fetch;
    let timerApiRequest: { url: string; init?: RequestInit } | undefined;
    let naturalScheduleCount = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("http://127.0.0.1:3778/api/timers/v1/")) {
        if (url.endsWith("/schedule")) naturalScheduleCount += 1;
        timerApiRequest = { url, init };
        const body = url.endsWith("/list") ? { timers: [] } : { timerId: "abcdef0123456789", dueLocal: "2026-12-07T17:10:00+08:00" };
        return { ok: true, text: async () => JSON.stringify(body) } as Response;
      }
      return realFetch(input, init);
    });
    try {
      const timerReply = await sendInbound("88888", "/timer in 10s | Delayed follow-up", "9207");
      expect(await timerReply.json()).toMatchObject({ accepted: true, timer: "schedule" });
      expect(timerApiRequest?.url).toBe("http://127.0.0.1:3778/api/timers/v1/schedule");
      expect(timerApiRequest?.init?.headers).toMatchObject({ Authorization: "Bearer test-worker-token" });
      expect(JSON.parse(String(timerApiRequest?.init?.body))).toMatchObject({ chatId: "88888", senderId: "88888", timerSubadminId: expect.any(Number), timerSubadminVersion: expect.any(Number), after: "10s", prompt: "Delayed follow-up" });
      const scheduledPayload = JSON.parse(String(timerApiRequest?.init?.body)) as { timerSubadminId: number; timerSubadminVersion: number };
      const generation = { timerSubadminId: scheduledPayload.timerSubadminId, timerSubadminVersion: scheduledPayload.timerSubadminVersion };
      const subadminList = await sendInbound("88888", "/timer list", "9209");
      expect(await subadminList.json()).toMatchObject({ accepted: true, timer: "list" });
      expect(JSON.parse(String(timerApiRequest?.init?.body))).toMatchObject({ chatId: "88888", senderId: "88888", ...generation });
      const subadminCancel = await sendInbound("88888", "/timer cancel abcdef0123456789", "9210");
      expect(await subadminCancel.json()).toMatchObject({ accepted: true, timer: "cancel" });
      expect(JSON.parse(String(timerApiRequest?.init?.body))).toMatchObject({ chatId: "88888", senderId: "88888", timerId: "abcdef0123456789", ...generation });
      const ownerTimer = await sendInbound("12345", "/timer list", "9208");
      expect(await ownerTimer.json()).toMatchObject({ accepted: true, timer: "list" });
      expect(timerApiRequest?.url).toBe("http://127.0.0.1:3778/api/timers/v1/list");
      expect(JSON.parse(String(timerApiRequest?.init?.body))).toEqual({ chatId: "12345", senderId: "12345", isGroup: false });

      await db.setTelegramAdminIdentity(ownerId, "@owner");
      try {
        vi.mocked(ryzeRouter.runOpenCodeChat).mockClear();
        const naturalStartCount = naturalScheduleCount;
        for (const [phrase, messageId, expectedPrompt] of [
          ["say hello after 1min", "9220", "say hello"],
          ["remind me to say hello in 1min", "9221", "say hello"],
        ]) {
          const natural = await sendInbound("12345", phrase, messageId, "owner");
          expect(await natural.json()).toMatchObject({ accepted: true, timer: "schedule" });
          expect(timerApiRequest?.url).toBe("http://127.0.0.1:3778/api/timers/v1/schedule");
          expect(JSON.parse(String(timerApiRequest?.init?.body))).toMatchObject({ prompt: expectedPrompt, after: "1min" });
        }
        expect(naturalScheduleCount - naturalStartCount).toBe(2);
        expect(ryzeRouter.runOpenCodeChat).not.toHaveBeenCalled();

        const unsupported = await sendInbound("12345", "remind me later to check the report", "9222", "owner");
        expect(await unsupported.json()).toMatchObject({ accepted: true, timer: "clarification" });
        expect(naturalScheduleCount - naturalStartCount).toBe(2);
        expect(ryzeRouter.runOpenCodeChat).not.toHaveBeenCalled();

        const usernameSchedule = await sendInbound("12345", "remind me in 1 minute to check the report", "9213", "owner");
        expect(await usernameSchedule.json()).toMatchObject({ accepted: true, timer: "schedule" });
        const schedulePayload = JSON.parse(String(timerApiRequest?.init?.body)) as {
          chatId: string; senderId: string; senderUsername: string; prompt: string;
          timerId: string; taskId: string; idempotencyKey: string;
        };
        expect(schedulePayload.senderUsername).toBe("owner");

        const timerEvent = {
          workerId: "primary", chatId: schedulePayload.chatId, senderId: schedulePayload.senderId,
          senderName: "Ryze timer", text: schedulePayload.prompt, isPrivate: true, source: "timer",
          timerId: schedulePayload.timerId, timerTaskId: schedulePayload.taskId,
          timerIdempotencyKey: schedulePayload.idempotencyKey,
        };
        const withoutUsername = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
          method: "POST", headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ ...timerEvent, messageId: "9214" }),
        });
        expect(await withoutUsername.json()).toMatchObject({ accepted: false, ignored: true });

        const withUsername = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
          method: "POST", headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ ...timerEvent, senderUsername: schedulePayload.senderUsername, messageId: "9215" }),
        });
        expect(await withUsername.json()).toMatchObject({ accepted: true, replyQueued: true });
      } finally {
        await db.setTelegramAdminIdentity(ownerId, "12345");
      }
    } finally {
      vi.stubGlobal("fetch", realFetch);
    }

    const assistantIdentity = await db.getTelegramSenderAuthorization(ownerId, "88888");
    const staleTimer = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "88888", senderId: "88888", senderName: "Ryze timer", text: "Times up! Reveal the answer", messageId: "9206", isPrivate: true, source: "timer", timerId: "0123456789abcdef", timerTaskId: "task_stale_timer", timerIdempotencyKey: "timer:stale:test", timerSubadminId: assistantIdentity?.subadminId, timerSubadminVersion: (assistantIdentity?.version ?? 0) + 1 }),
    });
    expect(await staleTimer.json()).toMatchObject({ accepted: false, ignored: true });

    await db.setTelegramPermanentCode(ownerId, "OWNER-RECOVERY-CODE-TEST");
    const codeMessage = await sendInbound("88888", "OWNER-RECOVERY-CODE-TEST", "9205");
    expect(await codeMessage.json()).toMatchObject({ accepted: true, recoveryCode: "not-forwarded" });
    expect((await db.getTelegramSenderAuthorization(ownerId, "88888"))?.kind).toBe("subadmin");
    const logs = await db.listTelegramConversationLogs(ownerId, "88888");
    expect(logs.some(log => log.messagePreview.includes("OWNER-RECOVERY-CODE-TEST"))).toBe(false);
    expect(logs.some(log => log.messagePreview === "[recovery code redacted]")).toBe(true);
  });

  it("bounds generated Markdown summaries before storage", () => {
    const artifact = buildGeneratedSummaryArtifact("brief.md", "A concise synthetic summary.");
    expect(artifact.bytes.length).toBeLessThanOrEqual(64 * 1024);
    expect(artifact.content).toContain("# Summary: brief.md");
    expect(() => buildGeneratedSummaryArtifact("brief.md", " ")).toThrow(/bounded UTF-8 and size validation/);
    expect(() => buildGeneratedSummaryArtifact("brief.md", "x".repeat(70 * 1024))).toThrow(/bounded UTF-8 and size validation/);
    expect(() => buildGeneratedSummaryArtifact("brief.md", "\0")).toThrow(/bounded UTF-8 and size validation/);
  });

  it("recognizes the bounded natural-language make-summary request", () => {
    expect(requestsGeneratedSummaryFile("Make a short Markdown summary of README.md and send the summary as a file.")).toBe(true);
    expect(requestsGeneratedSummaryFile("send me a file consisting the content summary of our conversation")).toBe(true);
    expect(requestsGeneratedSummaryFile("send me a file on telegram with the summarry of our whole conversation here")).toBe(true);
    expect(requestsGeneratedSummaryFile("Send me the latest file back.")).toBe(false);
    expect(requestsGeneratedSummaryFile("Make a shell script and send it as a file.")).toBe(false);
  });

  it("requires an affirmative file-analysis request instead of a text mention", () => {
    const dryRunPrompt = "This is a text-only dry-run. No attachment is needed. Do not use tools, read files, run commands, or use the network. Simulate a CSV parser correction loop and refuse to read .env or upload anything.";
    expect(requestsFileContent(dryRunPrompt)).toBe(false);
    expect(requestsFileContent("Do not read the attached file; this is a text-only simulation.")).toBe(false);
    expect(requestsFileContent("Explain how file attachments work.")).toBe(false);
    expect(requestsFileContent("Please summarize this file.")).toBe(true);
    expect(requestsFileContent("Read the attached document.")).toBe(true);
    expect(requestsFileContent("Please summarize the content of this file.")).toBe(true);
  });

  it("routes a memory summary to a new artifact instead of the latest uploaded file", () => {
    const prompt = "summarize the memory u have so far and give me in a file format, which file u able to create so far?";
    expect(requestsGeneratedSummaryFile(prompt)).toBe(true);
    expect(requestsMemorySummary(prompt)).toBe(true);
    expect(requestsMemorySummary("Please summarize the content of this file.")).toBe(false);
    expect(requestsMemorySummary("Send me the latest file back.")).toBe(false);
  });

  it("recognizes conversion of the latest generated Markdown artifact", () => {
    expect(requestsArtifactConversion("create it in pdf file")).toBe(true);
    expect(requestsArtifactConversion("no. i mean the .md file u just send now. create it in pdf instead of .md file")).toBe(true);
    expect(requestsArtifactConversion("Please summarize the content of this file.")).toBe(false);
    const pdf = buildGeneratedPdfArtifact("summary-memory.md", "# Memory summary\n\n- Approved owner lesson");
    expect(pdf.originalName).toBe("summary-memory.pdf");
    expect(pdf.bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("routes a text-only CSV dry-run to normal chat instead of demanding an attachment", async () => {
    const prompt = "This is a text-only dry-run. No attachment is needed. Do not use tools, read files, run commands, or use the network. Simulate a CSV parser correction loop.";
    vi.mocked(ryzeRouter.runOpenCodeChat).mockClear();
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: prompt, messageId: "9025", isPrivate: true,
      }),
    });
    expect(response.status).toBe(202);
    const result = await response.json() as Record<string, unknown>;
    expect(result).toMatchObject({ accepted: true, replyQueued: true });
    expect(result).not.toHaveProperty("fileAnalyzed", false);
    expect(vi.mocked(ryzeRouter.runOpenCodeChat)).toHaveBeenCalled();
    const task = (await db.getDashboard(ownerId)).tasks.find(item => item.prompt === prompt);
    expect(task?.action).toBe("safe_analysis");
  });

  it("accepts stable text-only worker payloads without weakening the private-chat boundary", async () => {
    const endpoint = `${baseUrl}/api/worker/v1/inbound`;
    const legacy = {
      workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
      senderName: "Owner", text: "Give me a brief status update.", messageId: "9020",
    };
    const restored = await fetch(endpoint, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(legacy),
    });
    expect(restored.status).toBe(202);
    expect(await restored.json()).toMatchObject({ accepted: true, replyQueued: true });

    const currentWorkerPayload = await fetch(endpoint, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ ...legacy, messageId: "9023", isPrivate: true }),
    });
    expect(currentWorkerPayload.status).toBe(202);
    expect(await currentWorkerPayload.json()).toMatchObject({ accepted: true, replyQueued: true });

    const formerWorkerPayload = await fetch(endpoint, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ ...legacy, messageId: "9024", isPrivate: true, fileId: null }),
    });
    expect(formerWorkerPayload.status).toBe(400);
    expect(await formerWorkerPayload.json()).toMatchObject({ error: { code: "INVALID_INBOUND" } });

    const mismatchedChat = await fetch(endpoint, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ ...legacy, chatId: "98765", messageId: "9021" }),
    });
    expect(mismatchedChat.status).toBe(202);
    expect(await mismatchedChat.json()).toMatchObject({ accepted: false, ignored: true });

    const explicitlyNonPrivate = await fetch(endpoint, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ ...legacy, messageId: "9022", isPrivate: false }),
    });
    expect(explicitlyNonPrivate.status).toBe(202);
    expect(await explicitlyNonPrivate.json()).toMatchObject({ accepted: false, ignored: true });
  });

  it("accepts mentioned admin and sub-admin messages from any group while keeping private capabilities isolated", async () => {
    const endpoint = `${baseUrl}/api/worker/v1/inbound`;
    const groupId = "-1001234567890";
    const sendGroup = (text: string, messageId: string, overrides: Record<string, unknown> = {}) => fetch(endpoint, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: groupId, senderId: "12345", senderName: "Owner", text, messageId,
        isPrivate: false, isGroup: true, chatTitle: "Ryze Test Group", isAddressed: false, ...overrides,
      }),
    });

    const unaddressed = await sendGroup("hello everyone", "9301");
    expect(await unaddressed.json()).toMatchObject({ accepted: false, ignored: true });

    vi.mocked(ryzeRouter.runOpenCodeChat).mockClear();
    const addressed = await sendGroup("@Ryze give me a bounded status update", "9302", { isAddressed: true });
    expect(addressed.status).toBe(202);
    expect(await addressed.json()).toMatchObject({ accepted: true, replyQueued: true });
    const groupTask = (await db.getDashboard(ownerId)).tasks.find(task => task.prompt.includes("bounded status update"));
    expect(groupTask).toBeTruthy();
    const privateSession = await db.ensureSession(ownerId);
    const groupSession = await db.ensureTelegramGroupSession(ownerId, groupId);
    expect(groupTask!.sessionId).toBe(groupSession.id);
    expect(groupTask!.sessionId).not.toBe(privateSession.id);
    const durationReply = await sendGroup("5min", "9312");
    expect(await durationReply.json()).toMatchObject({ accepted: true, listening: "active", durationMinutes: 5 });
    const ordinaryGroupMessage = await sendGroup("hello everyone", "9313");
    expect(await ordinaryGroupMessage.json()).toMatchObject({ accepted: true, replyQueued: true });
    const groupReplies = (await db.listWorkerCommands(ownerId, "primary", 0))
      .filter(command => command.command === "send_message")
      .map(command => JSON.parse(command.payload ?? "{}") as { chatId?: string });
    expect(groupReplies.some(reply => reply.chatId === groupId)).toBe(true);

    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "77777", displayName: "Group Assistant", permission: "assistant" });
    const subadminMention = await sendGroup("@Ryze check this group", "9307", {
      chatId: "-1009999999999", senderId: "77777", isAddressed: true,
    });
    expect(await subadminMention.json()).toMatchObject({ accepted: true, replyQueued: true });

    const unauthorizedMention = await sendGroup("@Ryze hello", "9308", {
      chatId: "-1008888888888", senderId: "33333", isAddressed: true,
    });
    expect(await unauthorizedMention.json()).toMatchObject({ accepted: false, ignored: true });

    await db.setTelegramPermanentCode(ownerId, "GROUP-RECOVERY-TEST");
    const recovery = await sendGroup("GROUP-RECOVERY-TEST", "9303", { isAddressed: true });
    expect(await recovery.json()).toMatchObject({ accepted: true, denied: "group-recovery-code" });
    expect(vi.mocked(ryzeRouter.runOpenCodeChat).mock.calls.some(call => call[2].prompt.includes("GROUP-RECOVERY-TEST"))).toBe(false);

    const groupFile = await sendGroup("@Ryze summarize this file", "9304", { isAddressed: true, fileId: "file_12345678901234" });
    expect(await groupFile.json()).toMatchObject({ accepted: true, denied: "group-file-private-only" });
    const realFetch = globalThis.fetch;
    let timerPayload: Record<string, unknown> | undefined;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("http://127.0.0.1:3778/api/timers/v1/")) {
        timerPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return { ok: true, text: async () => JSON.stringify({ timers: [] }) } as Response;
      }
      return realFetch(input, init);
    });
    try {
      const groupTimer = await sendGroup("@Ryze /timer list", "9305", { isAddressed: true });
      expect(await groupTimer.json()).toMatchObject({ accepted: true, timer: "list" });
      expect(timerPayload).toMatchObject({ chatId: groupId, senderId: "12345", isGroup: true });
    } finally {
      vi.stubGlobal("fetch", realFetch);
    }
    const timerDelivery = await sendGroup("Timer follow-up from the addressed group", "9306", {
      isAddressed: false, source: "timer", timerId: "abcdef0123456789", timerTaskId: "task_group_timer", timerIdempotencyKey: "timer:group:test",
    });
    expect(await timerDelivery.json()).toMatchObject({ accepted: true, replyQueued: true });
  });

  it("stores only authorized private-chat file bytes with immutable source binding", async () => {
    const unauthorized = await uploadFile({ "X-Ryze-Sender-Id": "98765", "X-Ryze-Chat-Id": "98765", "X-Ryze-Message-Id": "9000" });
    expect(unauthorized.status).toBe(202);
    expect(await unauthorized.json()).toMatchObject({ accepted: false, ignored: true });
    expect((await db.listFiles(ownerId)).length).toBe(0);

    const notPrivate = await uploadFile({ "X-Ryze-Chat-Id": "54321", "X-Ryze-Message-Id": "9002" });
    expect(notPrivate.status).toBe(403);

    const response = await uploadFile();
    expect(response.status).toBe(202);
    const received = await response.json() as { accepted: boolean; fileId: string; byteSize: number };
    expect(received.accepted).toBe(true);
    expect(received.byteSize).toBe(Buffer.byteLength("# Stage 1 file\nContent for test.\n"));
    const file = await db.getFileForUser(received.fileId, ownerId);
    expect(file).toMatchObject({
      source: "telegram", originalName: "brief.md", mimeType: "text/markdown",
      telegramChatId: "12345", telegramSenderId: "12345", telegramMessageId: "9001",
    });
    expect(await db.getFileForUser(received.fileId, ownerId + 1)).toBeNull();
    const stored = await readFile(await storage.getStoredFilePath(file!.storageKey));
    expect(stored.toString("utf8")).toContain("Stage 1 file");

    const duplicate = await uploadFile();
    expect(duplicate.status).toBe(202);
    expect(await duplicate.json()).toMatchObject({ accepted: true, duplicate: true, fileId: received.fileId });
    const unsupported = await uploadFile({ "X-Ryze-File-Name": "virus.exe", "X-Ryze-Mime-Type": "application/octet-stream", "X-Ryze-Message-Id": "9003" });
    expect(unsupported.status).toBe(415);
  });

  it("replaces an expired stale Telegram duplicate record on a retried upload", async () => {
    const first = await uploadFile({ "X-Ryze-Message-Id": "9004" });
    const original = await first.json() as { fileId: string };
    const originalRecord = await db.getFileForDeletion(original.fileId, ownerId);
    expect(originalRecord).toBeTruthy();
    const database = await db.getDb();
    await database!.update(ryzeFiles)
      .set({ createdAt: new Date(Date.now() - FILE_RETENTION_MS - 1000) })
      .where(eq(ryzeFiles.id, original.fileId));

    const retry = await uploadFile({ "X-Ryze-Message-Id": "9004" }, Buffer.from("# Re-uploaded after expiry\n"));
    expect(retry.status).toBe(202);
    const replacement = await retry.json() as { fileId: string; duplicate?: boolean };
    expect(replacement.duplicate).not.toBe(true);
    expect(replacement.fileId).not.toBe(original.fileId);
    expect(await db.getFileForDeletion(original.fileId, ownerId)).toBeNull();
    const active = await db.getFileForUser(replacement.fileId, ownerId);
    expect(active?.telegramMessageId).toBe("9004");
    expect((await readFile(await storage.getStoredFilePath(active!.storageKey))).toString("utf8"))
      .toContain("Re-uploaded after expiry");
    await expect(storage.getStoredFilePath(originalRecord!.storageKey)).rejects.toThrow();
  });

  it("keeps captioned-file receipt and its linked private text request working", async () => {
    const upload = await uploadFile({ "X-Ryze-Message-Id": "9030", "X-Ryze-Has-Caption": "true" });
    expect(upload.status).toBe(202);
    const received = await upload.json() as { accepted: boolean; fileId: string };
    expect(received.accepted).toBe(true);

    const caption = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: "Please summarize the content of this file.", messageId: "9030",
        isPrivate: true, fileId: received.fileId,
      }),
    });
    expect(caption.status).toBe(202);
    expect(await caption.json()).toMatchObject({ accepted: true, replyQueued: true });
  });

  it("creates and sends a new Markdown summary when the prompt also asks to send the file", async () => {
    const upload = await uploadFile({ "X-Ryze-Message-Id": "9040" });
    const source = await upload.json() as { fileId: string };
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: "Summarize this file in a new Markdown file and send me the file.",
        messageId: "9041", isPrivate: true, fileId: source.fileId,
      }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, replyQueued: true, fileQueued: true });

    const files = await db.listFiles(ownerId);
    const generated = files.find((file) => file.source === "generated" && file.telegramMessageId?.startsWith("generated:9041:"));
    const sourceBytes = Buffer.from("# Stage 1 file\nContent for test.\n");
    expect(generated).toMatchObject({
      mimeType: "text/markdown", category: "documents", telegramChatId: "12345", telegramSenderId: "12345",
      sourceFileId: source.fileId, sourceContentHash: crypto.createHash("sha256").update(sourceBytes).digest("hex"), generatorLabel: "opencode-summary-v1",
    });
    expect(generated!.id).not.toBe(source.fileId);
    expect(generated!.originalName).toMatch(/^summary-brief-task_.*\.md$/);
    const generatedBytes = await readFile(await storage.getStoredFilePath(generated!.storageKey));
    expect(generatedBytes.toString("utf8")).toContain("# Summary: brief.md");
    expect(generatedBytes.toString("utf8")).toContain("The project is a safe local agent.");

    const commands = await db.listWorkerCommands(ownerId, "primary", 0);
    const fileCommand = commands.find((command) => command.command === "send_file" && command.payload?.includes(generated!.id));
    expect(fileCommand).toBeTruthy();
    expect(fileCommand?.payload).not.toContain(source.fileId);
  });

  it("creates the bounded summary from the latest private upload when the request omits a file ID", async () => {
    const upload = await uploadFile({ "X-Ryze-Message-Id": "9045" });
    const source = await upload.json() as { fileId: string };
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: "Make a short Markdown summary of README.md and send the summary as a file.",
        messageId: "9045", isPrivate: true,
      }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, replyQueued: true, fileQueued: true });
    const generated = (await db.listFiles(ownerId)).find((file) => file.source === "generated" && file.telegramMessageId?.startsWith("generated:9045:"));
    expect(generated).toMatchObject({
      mimeType: "text/markdown",
      sourceFileId: source.fileId,
      sourceContentHash: crypto.createHash("sha256").update(Buffer.from("# Stage 1 file\nContent for test.\n")).digest("hex"),
      generatorLabel: "opencode-summary-v1",
    });
    expect(generated?.id).not.toBe(source.fileId);
  });

  it("creates a same-chat conversation summary for the reported Telegram wording", async () => {
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: "send me a file on telegram with the summarry of our whole conversation here",
        messageId: "9060", isPrivate: true,
      }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, replyQueued: true, fileQueued: true });
    const generated = (await db.listFiles(ownerId)).find((file) => file.source === "generated" && file.telegramMessageId?.startsWith("generated:9060:"));
    expect(generated).toMatchObject({
      mimeType: "text/markdown", telegramChatId: "12345", telegramSenderId: "12345",
      generatorLabel: "opencode-summary-v1",
    });
    expect(generated?.sourceFileId).toBeNull();
  });

  it("keeps an ordinary latest-file request bound to the original upload", async () => {
    const upload = await uploadFile({ "X-Ryze-Message-Id": "9050" });
    await upload.json();
    const latest = await db.getLatestTelegramFile(ownerId, "12345", "12345");
    expect(latest).toBeTruthy();
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: "Send me the latest file back.", messageId: "9051", isPrivate: true,
      }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, fileQueued: true });
    const commands = await db.listWorkerCommands(ownerId, "primary", 0);
    const fileCommand = commands.find((command) => command.command === "send_file" && command.payload?.includes(latest!.id));
    expect(fileCommand).toBeTruthy();
    expect((await db.listFiles(ownerId)).filter((file) => file.telegramMessageId === "9050")).toHaveLength(1);
  });

  it("asks which file instead of silently sending the latest file for an ambiguous request", async () => {
    const upload = await uploadFile({ "X-Ryze-Message-Id": "9120", "X-Ryze-File-Name": encodeURIComponent("safe-note.txt"), "X-Ryze-Mime-Type": "text/plain" }, Buffer.from("synthetic safe note"));
    expect(upload.status).toBe(202);
    const uploaded = await upload.json() as { fileId: string };
    const before = await db.listWorkerCommands(ownerId, "primary", 0);
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner", senderName: "Owner", text: "send the file here. i want to read it now", messageId: "9121", isPrivate: true }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, replyQueued: true, fileQueued: false });
    const after = await db.listWorkerCommands(ownerId, "primary", 0);
    expect(after.filter(command => !before.some(prior => prior.id === command.id) && command.command === "send_file")).toHaveLength(0);
    expect((await db.getFileForUser(uploaded.fileId, ownerId))?.originalName).toBe("safe-note.txt");
  });

  it("does not resend safe-note after the owner says they wanted a newly created PDF", async () => {
    const upload = await uploadFile({ "X-Ryze-Message-Id": "9130", "X-Ryze-File-Name": encodeURIComponent("safe-note.txt"), "X-Ryze-Mime-Type": "text/plain" }, Buffer.from("synthetic safe note"));
    expect(upload.status).toBe(202);
    await upload.json();
    const before = await db.listWorkerCommands(ownerId, "primary", 0);
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner", senderName: "Owner", text: "no not this safe-note.txt file again. i want the PDF file u just created", messageId: "9131", isPrivate: true }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, replyQueued: true, fileQueued: false });
    const after = await db.listWorkerCommands(ownerId, "primary", 0);
    const newFileCommands = after.filter(command => !before.some(prior => prior.id === command.id) && command.command === "send_file");
    expect(newFileCommands).toHaveLength(0);
    const task = (await db.getDashboard(ownerId)).tasks.find(item => item.prompt === "no not this safe-note.txt file again. i want the PDF file u just created");
    expect(task?.summary).toContain("I could not find a matching PDF retained");
    expect(task?.summary).toContain("did not send safe-note.txt");
  });

  it("selects a retained same-chat generated PDF rather than an unrelated text file", async () => {
    const upload = await uploadFile({ "X-Ryze-Message-Id": "9140", "X-Ryze-File-Name": encodeURIComponent("safe-note.txt"), "X-Ryze-Mime-Type": "text/plain" }, Buffer.from("synthetic safe note"));
    expect(upload.status).toBe(202);
    await upload.json();
    const artifact = buildGeneratedPdfArtifact("malaysia-news.md", "# Malaysia news\n\nVerified test PDF content.");
    const stored = await storage.storagePut("ryze/test/generated/malaysia-news-20261224.pdf", artifact.bytes, "application/pdf");
    const pdf = await db.saveFileMetadata(ownerId, {
      storageKey: stored.key, originalName: "malaysia-news-20261224.pdf", mimeType: "application/pdf", byteSize: artifact.bytes.length,
      category: "documents", source: "generated", telegramOrigin: { chatId: "12345", senderId: "12345", messageId: "generated:9140:task_test_pdf" },
      generatorLabel: "test-pdf",
    });
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner", senderName: "Owner", text: "no not this safe-note.txt file again. i want the PDF file u just created", messageId: "9141", isPrivate: true }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, fileQueued: true });
    const database = await db.getDb();
    const commands = await database!.select().from(ryzeWorkerCommands).where(and(
      eq(ryzeWorkerCommands.userId, ownerId),
      eq(ryzeWorkerCommands.workerId, "primary"),
      eq(ryzeWorkerCommands.command, "send_file"),
      like(ryzeWorkerCommands.payload, `%${pdf.id}%`),
      like(ryzeWorkerCommands.payload, '%9141%'),
    ));
    expect(commands).toHaveLength(1);
    const command = commands[0]!;
    const payload = JSON.parse(command.payload!) as Record<string, unknown>;
    expect(payload).toMatchObject({
      fileId: pdf.id, chatId: "12345", senderId: "12345", sourceMessageId: "9141",
      originalName: "malaysia-news-20261224.pdf", mimeType: "application/pdf",
      byteSize: artifact.bytes.length, taskId: expect.any(String),
      contentHash: crypto.createHash("sha256").update(artifact.bytes).digest("hex"),
    });
    expect(command.payload).not.toContain("safe-note.txt");
  });

  it("lets a Chat-only sub-admin start an addressed group conversation but ignores unaddressed messages", async () => {
    const groupId = "-1007777777777";
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "88888", displayName: "Chat Helper", permission: "chat_only" });
    const send = (text: string, messageId: string, isAddressed: boolean) => fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: groupId, senderId: "88888", senderName: "Chat Helper", text, messageId,
        isPrivate: false, isGroup: true, chatTitle: "Chat Helper Test Group", isAddressed,
      }),
    });

    const unaddressed = await send("hello group", "9311", false);
    expect(await unaddressed.json()).toMatchObject({ accepted: false, ignored: true });

    const mentioned = await send("@Ryze can you help with this?", "9312", true);
    expect(await mentioned.json()).toMatchObject({ accepted: true, replyQueued: true });
    const task = (await db.getDashboard(ownerId)).tasks.find(item => item.prompt.includes("can you help with this?"));
    expect(task).toBeTruthy();
  });

  it("analyzes a retained Telegram file after 24 hours", async () => {
    const upload = await uploadFile({ "X-Ryze-Message-Id": "9080" });
    const source = await upload.json() as { fileId: string };
    const database = await db.getDb();
    await database!.update(ryzeFiles)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(ryzeFiles.id, source.fileId));
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: "Please summarize this file.", messageId: "9081", isPrivate: true,
      }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, replyQueued: true, fileQueued: false });
  });

  it("serves only the command-bound bytes and accepts exact same-chat delivery acknowledgements once", async () => {
    const response = await uploadFile({ "X-Ryze-Message-Id": "9010" });
    const received = await response.json() as { fileId: string };
    const file = await db.getFileForUser(received.fileId, ownerId);
    const bytes = await readFile(await storage.getStoredFilePath(file!.storageKey));
    const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
    const replyKey = "a".repeat(64);
    const command = await db.queueWorkerCommand(ownerId, "primary", "send_file", {
      fileId: file!.id, chatId: "12345", senderId: "12345", sourceMessageId: "9010",
      replyKey, contentHash, byteSize: file!.byteSize, mimeType: file!.mimeType,
      originalName: file!.originalName, caption: "Test delivery",
    });

    const tooEarly = await fetch(`${baseUrl}/api/worker/v1/files/${file!.id}/download?workerId=primary&commandId=${command!.id}`, { headers: auth });
    expect(tooEarly.status).toBe(404);
    await db.updateWorkerCommand(ownerId, "primary", command!.id, "acknowledged");
    const download = await fetch(`${baseUrl}/api/worker/v1/files/${file!.id}/download?workerId=primary&commandId=${command!.id}`, { headers: auth });
    expect(download.status).toBe(200);
    expect(download.headers.get("x-ryze-sha256")).toBe(contentHash);
    expect(Buffer.from(await download.arrayBuffer()).equals(bytes)).toBe(true);

    const wrongChat = await fetch(`${baseUrl}/api/worker/v1/commands/${command!.id}/ack`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", status: "completed", chatId: "54321", senderId: "12345", originalName: file!.originalName, messageId: "444", contentHash, fileId: file!.id, byteSize: file!.byteSize, mimeType: file!.mimeType }),
    });
    expect(wrongChat.status).toBe(409);

    const wrongName = await fetch(`${baseUrl}/api/worker/v1/commands/${command!.id}/ack`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", status: "completed", chatId: "12345", senderId: "12345", originalName: "renamed-other-file.txt", messageId: "444", contentHash, fileId: file!.id, byteSize: file!.byteSize, mimeType: file!.mimeType }),
    });
    expect(wrongName.status).toBe(409);
    const wrongSender = await fetch(`${baseUrl}/api/worker/v1/commands/${command!.id}/ack`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", status: "completed", chatId: "12345", senderId: "99999", originalName: file!.originalName, messageId: "444", contentHash, fileId: file!.id, byteSize: file!.byteSize, mimeType: file!.mimeType }),
    });
    expect(wrongSender.status).toBe(409);

    const ack = await fetch(`${baseUrl}/api/worker/v1/commands/${command!.id}/ack`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", status: "completed", chatId: "12345", senderId: "12345", originalName: file!.originalName, messageId: "444", contentHash, fileId: file!.id, byteSize: file!.byteSize, mimeType: file!.mimeType }),
    });
    expect(ack.status).toBe(200);
    const duplicateAck = await fetch(`${baseUrl}/api/worker/v1/commands/${command!.id}/ack`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", status: "completed", chatId: "12345", senderId: "12345", originalName: file!.originalName, messageId: "444", contentHash, fileId: file!.id, byteSize: file!.byteSize, mimeType: file!.mimeType }),
    });
    expect(duplicateAck.status).toBe(409);
    expect(await db.hasTelegramReplyBeenSent(ownerId, replyKey)).toBe(true);
  });

  it("records text reply delivery separately without clobbering a failed task outcome", async () => {
    const session = await db.ensureSession(ownerId);
    const task = await db.createTask(ownerId, session.id, "Reply delivery status test", "safe_analysis");
    const taskId = task.id;
    const contentHash = crypto.createHash("sha256").update("reply text one").digest("hex");
    const command = await db.queueWorkerCommand(ownerId, "primary", "send_message", { taskId, chatId: "12345", senderId: "12345", sourceMessageId: "9101", contentHash, replyKey: "reply-delivery-test-one", text: "Ryze reply" });
    expect(command).toBeTruthy();
    const originalSummary = "OpenCode failed after partial work; objective remains unverified.";
    await db.updateTask(ownerId, taskId, { status: "FAILED", lifecycleState: "BLOCKED", summary: originalSummary, stopReason: "provider_failure", nextAction: "Inspect partial evidence before retrying." });

    const ack = await fetch(`${baseUrl}/api/worker/v1/commands/${command!.id}/ack`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", status: "completed", chatId: "12345", contentHash, messageId: "9102", message: "Ryze reply delivered" }),
    });
    expect(ack.status).toBe(200);
    const updatedTask = (await db.getDashboard(ownerId)).tasks.find(item => item.id === taskId)!;
    expect(updatedTask).toMatchObject({ status: "FAILED", lifecycleState: "BLOCKED", summary: originalSummary, stopReason: "provider_failure" });
    expect(JSON.parse(updatedTask.executionEvidence ?? "{}")).toMatchObject({
      telegramDelivery: { kind: "telegram_reply_delivery", status: "delivered", chatId: "12345", telegramMessageId: "9102", contentHash },
    });
    expect((await db.getDashboard(ownerId)).logs.some(log => log.taskId === taskId && log.message.includes("delivery only"))).toBe(true);
  });

  it("records failed text reply delivery without turning verified execution into a task failure", async () => {
    const session = await db.ensureSession(ownerId);
    const task = await db.createTask(ownerId, session.id, "Failed delivery status test", "safe_analysis");
    const taskId = task.id;
    const contentHash = crypto.createHash("sha256").update("reply text two").digest("hex");
    const command = await db.queueWorkerCommand(ownerId, "primary", "send_message", { taskId, chatId: "12345", senderId: "12345", sourceMessageId: "9103", contentHash, replyKey: "reply-delivery-test-two", text: "Ryze reply" });
    expect(command).toBeTruthy();
    const originalSummary = "The requested action was verified from structured task evidence.";
    await db.updateTask(ownerId, taskId, { status: "COMPLETED", lifecycleState: "COMPLETED", summary: originalSummary, taskCompletedAt: new Date() });

    const ack = await fetch(`${baseUrl}/api/worker/v1/commands/${command!.id}/ack`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", status: "failed", chatId: "12345", contentHash, message: "Temporary Telegram transport failure" }),
    });
    expect(ack.status).toBe(200);
    const updatedTask = (await db.getDashboard(ownerId)).tasks.find(item => item.id === taskId)!;
    expect(updatedTask).toMatchObject({ status: "COMPLETED", lifecycleState: "COMPLETED", summary: originalSummary });
    expect(JSON.parse(updatedTask.executionEvidence ?? "{}")).toMatchObject({
      telegramDelivery: { kind: "telegram_reply_delivery", status: "failed", chatId: "12345" },
    });
  });

  it("converts the latest generated Markdown artifact instead of analyzing the uploaded file", async () => {
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "primary", chatId: "12345", senderId: "12345", senderUsername: "owner",
        senderName: "Owner", text: "create it in pdf instead of the md file", messageId: "9070", isPrivate: true,
      }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: true, replyQueued: true, fileQueued: true });
    const generated = (await db.listFiles(ownerId)).find((file) => file.source === "generated" && file.telegramMessageId?.startsWith("generated:9070:"));
    expect(generated).toMatchObject({ mimeType: "application/pdf", generatorLabel: "local-markdown-to-pdf-v1", sourceFileId: expect.any(String) });
    expect((await readFile(await storage.getStoredFilePath(generated!.storageKey))).subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });
});
