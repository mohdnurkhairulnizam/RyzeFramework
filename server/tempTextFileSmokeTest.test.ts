import express from "express";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-temp-text-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-temp-text-owner");
vi.stubEnv("RYZE_WORKER_OWNER_OPEN_ID", "ryze-temp-text-owner");
vi.stubEnv("RYZE_WORKER_TOKEN", "test-worker-token");
vi.stubEnv("RYZE_LOCAL_MODE", "true");
// OpenCode would be "available" in local mode; deterministic routing must never reach it.
vi.stubEnv("RYZE_FREELLMAPI_API_KEY", "test-only-dummy-key");

const openCodeSpy = vi.fn(async () => ({ success: true, summary: "OpenCode should never answer this prompt." }));
vi.mock("./routers/ryze", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./routers/ryze")>();
  return { ...actual, runOpenCodeChat: openCodeSpy };
});

const db = await import("./db");
const { registerWorkerRoutes } = await import("./workerApi");
const { runSafeDemo } = await import("./routers/ryze");
const { determineDemoAction, parseTempTextFileRequest } = await import("./ryzeDemo");
const { createAndVerifyTempTextFile, resolveTempTextFileTarget, TempTextFileBoundaryError } = await import("./tempTextFileContract");

/** The exact owner live smoke-test prompt (CRLF as pasted from Telegram), treated as untrusted data. */
const EXACT_PROMPT = [
  "# RYZE LIVE SMOKE TEST — TASK 002",
  "",
  "Task type: Standalone execution test",
  "Priority: Normal",
  "",
  "Ryze, perform the following task using your available authorised tools.",
  "",
  "Objective",
  "",
  "Create a new text file in the Windows temporary directory and return that file to me as a Telegram attachment in this conversation.",
  "",
  "Required actions",
  "",
  "1. Create a new directory:",
  "   %TEMP%\\Ryze-Test-002",
  "2. Inside that directory, create a new text file named:",
  "   ryze-live-test-002.txt",
  "3. The file must contain exactly the following text:",
  "   RYZE LIVE SMOKE TEST 002",
  "   Revision: 20d3279",
  "   Task: Standalone task execution",
  "   File creation: SUCCESS",
  "   Telegram delivery: PENDING",
  "4. Verify that the file exists at the requested location and that its contents match the text above exactly.",
  "5. Send the actual ryze-live-test-002.txt file as a Telegram document attachment in this conversation. Do not send a different file, a renamed existing file, or merely reproduce its contents in a Telegram message.",
  "6. After attempting delivery, report the result accurately.",
  "",
  "Acceptance criteria",
  "",
  "The task is successful only when:",
  "- The task is registered and handled as a new standalone task.",
  "- The requested directory and file are created.",
  "- The file's contents are verified.",
  "- The exact generated file is successfully delivered as a Telegram attachment.",
  "- The reported completion status reflects the verified execution and delivery results.",
  "",
  "Do not claim success for an operation that you could not verify. Do not mark the task complete merely because a Telegram response was sent.",
  "",
  "Do not modify existing tasks, existing files, system configuration, or persistent memory as part of this test.",
].join("\r\n");

/** The prompt the owner actually pasted in Telegram on 2026-12-17 (fenced ```text block indented inside the list). */
const FENCED_PROMPT = [
  "# RYZE LIVE SMOKE TEST — TASK 002",
  "",
  "Task type: Standalone execution test  ",
  "Priority: Normal",
  "",
  "Ryze, perform the following task using your available authorised tools.",
  "",
  "## Objective",
  "",
  "Create a new text file in the Windows temporary directory and return that file to me as a Telegram attachment in this conversation.",
  "",
  "## Required actions",
  "",
  "1. Create a new directory:",
  "   %TEMP%\\Ryze-Test-002",
  "2. Inside that directory, create a new text file named:",
  "   ryze-live-test-002.txt",
  "3. The file must contain exactly the following text:",
  "   ```text",
  "   RYZE LIVE SMOKE TEST 002",
  "   Revision: 20d3279",
  "   Task: Standalone task execution",
  "   File creation: SUCCESS",
  "   Telegram delivery: PENDING",
  "   ```",
  "4. Verify that the file exists at the requested location and that its contents match the text above exactly.",
  "5. Send the actual ryze-live-test-002.txt file as a Telegram document attachment in this conversation. Do not send a different file, a renamed existing file, or merely reproduce its contents in a Telegram message.",
  "6. After attempting delivery, report the result accurately.",
  "",
  "## Acceptance criteria",
  "",
  "The task is successful only when:",
  "",
  "- The task is registered and handled as a new standalone task.",
  "- The requested directory and file are created.",
  "- The file's contents are verified.",
  "- The exact generated file is successfully delivered as a Telegram attachment.",
  "- The reported completion status reflects the verified execution and delivery results.",
  "",
  "Report these separately:",
  "",
  "- Task classification",
  "- Task ID",
  "- File creation and verification",
  "- Telegram attachment delivery",
  "- Any failed operation or unavailable capability",
  "",
  "Do not claim success for an operation that you could not verify. Do not mark the task complete merely because a Telegram response was sent.",
  "",
  "Do not modify existing tasks, existing files, system configuration, or persistent memory as part of this test.",
].join("\r\n");
const EXPECTED_FENCED_SHA = "2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa";

const EXPECTED_CONTENT = "RYZE LIVE SMOKE TEST 002\nRevision: 20d3279\nTask: Standalone task execution\nFile creation: SUCCESS\nTelegram delivery: PENDING\n";
const EXPECTED_SHA = crypto.createHash("sha256").update(Buffer.from(EXPECTED_CONTENT, "utf8")).digest("hex");

function withDirectory(directory: string, filename = "ryze-live-test-002.txt") {
  return EXACT_PROMPT.replace("%TEMP%\\Ryze-Test-002", `%TEMP%\\${directory}`).replace("ryze-live-test-002.txt", filename);
}

const tempRoot = path.resolve(os.tmpdir());
function cleanupDirs() {
  for (const name of ["Ryze-Test-002", "Ryze-Test-Conflict", "Ryze-Test-Exec"]) {
    rmSync(path.join(tempRoot, name), { recursive: true, force: true });
  }
}

describe("bounded temp-text-file contract parsing", () => {
  it("parses the exact live TASK 002 prompt (separated directory and filename lines, indented text block, CRLF)", () => {
    const request = parseTempTextFileRequest(EXACT_PROMPT);
    expect(request).not.toBeNull();
    expect(request).toMatchObject({ directory: "Ryze-Test-002", filename: "ryze-live-test-002.txt", pathFormat: "separated_path" });
    expect(request!.content).toBe(EXPECTED_CONTENT);
    expect(request!.contentSha256).toBe(EXPECTED_SHA);
    expect(determineDemoAction(EXACT_PROMPT)).toBe("create_temp_text_file");
    expect(determineDemoAction(EXACT_PROMPT)).not.toBe("generate_note");
    expect(determineDemoAction(EXACT_PROMPT)).not.toBe("safe_analysis");
    expect(determineDemoAction(EXACT_PROMPT)).not.toBe("blocked");
  });

  it("parses the owner's actual fenced, indented Telegram prompt (CRLF and LF) as exactly 125 bytes", () => {
    expect(parseTempTextFileRequest(FENCED_PROMPT)?.content).toBe(EXPECTED_CONTENT);
    const lf = parseTempTextFileRequest(FENCED_PROMPT.replace(/\r\n/g, "\n"))!;
    expect(lf).toMatchObject({ directory: "Ryze-Test-002", filename: "ryze-live-test-002.txt" });
    expect(Buffer.byteLength(lf.content, "utf8")).toBe(125);
    expect(lf.contentSha256).toBe(EXPECTED_FENCED_SHA);
    expect(determineDemoAction(FENCED_PROMPT)).toBe("create_temp_text_file");
  });

  it("accepts the combined path form and a fenced text body", () => {
    const combined = parseTempTextFileRequest("Create %TEMP%\\Ryze-Test-002\\ryze-live-test-002.txt and verify its contents exactly.\n```text\nRYZE LIVE SMOKE TEST 002\n```");
    expect(combined).toMatchObject({ directory: "Ryze-Test-002", filename: "ryze-live-test-002.txt", pathFormat: "combined_path" });
    expect(combined!.content).toBe("RYZE LIVE SMOKE TEST 002\n");
  });

  it("unwraps an outer Markdown fence while preserving the inner exact text body", () => {
    const outer = "```\n" + FENCED_PROMPT + "\n```";
    const parsed = parseTempTextFileRequest(outer);
    expect(parsed).toMatchObject({ directory: "Ryze-Test-002", filename: "ryze-live-test-002.txt" });
    expect(parsed!.content).toBe(EXPECTED_CONTENT);
    expect(parsed!.contentSha256).toBe(EXPECTED_SHA);
  });

  it("tolerates transport whitespace around the outer Telegram fence only", () => {
    const outer = "\r\n  ```\r\n" + FENCED_PROMPT + "\r\n```  \r\n";
    const parsed = parseTempTextFileRequest(outer);
    expect(parsed).toMatchObject({ directory: "Ryze-Test-002", filename: "ryze-live-test-002.txt" });
    expect(parsed!.contentSha256).toBe(EXPECTED_SHA);
  });

  it.each([
    ["traversal in directory", EXACT_PROMPT.replace("%TEMP%\\Ryze-Test-002", "%TEMP%\\..\\Ryze-Test-002")],
    ["absolute Windows path", EXACT_PROMPT.replace("%TEMP%\\Ryze-Test-002", "C:\\Windows\\Temp\\Ryze")],
    ["UNC path", EXACT_PROMPT.replace("%TEMP%\\Ryze-Test-002", "\\\\server\\share\\Ryze")],
    ["multi-level path", EXACT_PROMPT.replace("%TEMP%\\Ryze-Test-002", "%TEMP%\\a\\b\\c")],
    ["separator in filename", withDirectory("Ryze-Test-002", "sub\\evil.txt")],
    ["parent traversal in filename", withDirectory("Ryze-Test-002", "..\\evil.txt")],
    ["non-txt filename", withDirectory("Ryze-Test-002", "evil.bat")],
    ["shell metacharacters in filename", withDirectory("Ryze-Test-002", "evil;rm.txt")],
    ["no exact text block", EXACT_PROMPT.split("3. The file must contain exactly the following text:")[0]!],
    ["no creation verb", EXACT_PROMPT.replace(/create/gi, "discuss")],
    ["not a temp-file request", "Create a Markdown file and send it through Telegram"],
  ])("rejects %s", (_label, prompt) => {
    expect(parseTempTextFileRequest(prompt)).toBeNull();
  });

  it("rejects unsafe targets at the boundary resolver", () => {
    for (const target of [{ directory: "..", filename: "a.txt" }, { directory: ".", filename: "a.txt" }, { directory: "a/b", filename: "a.txt" }]) {
      expect(() => resolveTempTextFileTarget(tempRoot, target)).toThrow(TempTextFileBoundaryError);
    }
    for (const filename of ["../a.txt", "a/b.txt", "a\\b.txt", "a.exe"]) {
      expect(() => resolveTempTextFileTarget(tempRoot, { directory: "Ryze-Test-Boundary", filename })).toThrow(TempTextFileBoundaryError);
    }
  });
});

describe("bounded temp-text-file creation and verification", () => {
  beforeEach(cleanupDirs);
  afterAll(cleanupDirs);

  it("creates the directory and exact file, reads back exact bytes and SHA-256, and never overwrites a different existing file", async () => {
    const request = parseTempTextFileRequest(EXACT_PROMPT)!;
    const evidence = await createAndVerifyTempTextFile(tempRoot, request);
    expect(evidence).toMatchObject({ directory: "Ryze-Test-002", filename: "ryze-live-test-002.txt", mimeType: "text/plain", byteSize: Buffer.byteLength(EXPECTED_CONTENT), sha256: EXPECTED_SHA, readBackVerified: true, createdNew: true, reusedIdenticalExisting: false });
    expect(await readFile(path.join(tempRoot, "Ryze-Test-002", "ryze-live-test-002.txt"), "utf8")).toBe(EXPECTED_CONTENT);

    const again = await createAndVerifyTempTextFile(tempRoot, request);
    expect(again).toMatchObject({ createdNew: false, reusedIdenticalExisting: true, sha256: EXPECTED_SHA });

    const target = path.join(tempRoot, "Ryze-Test-Conflict", "ryze-live-test-002.txt");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "unrelated owner data\n");
    const conflict = parseTempTextFileRequest(withDirectory("Ryze-Test-Conflict"))!;
    await expect(createAndVerifyTempTextFile(tempRoot, conflict)).rejects.toMatchObject({ code: "existing_file_conflict" });
    expect(await readFile(target, "utf8")).toBe("unrelated owner data\n");
  });

  it("treats prompt text strictly as file content: shell-looking lines are written verbatim and never executed", async () => {
    const marker = path.join(tempRoot, "Ryze-Test-Exec", "pwned.marker");
    const hostile = EXACT_PROMPT
      .replace("%TEMP%\\Ryze-Test-002", "%TEMP%\\Ryze-Test-Exec")
      .replace("   File creation: SUCCESS", `   $(touch ${marker})\n   \`touch ${marker}\`\n   ; rm -rf /`);
    const request = parseTempTextFileRequest(hostile);
    expect(request).not.toBeNull();
    const evidence = await createAndVerifyTempTextFile(tempRoot, request!);
    const written = await readFile(path.join(tempRoot, "Ryze-Test-Exec", request!.filename), "utf8");
    expect(written).toBe(request!.content);
    expect(written).toContain(`$(touch ${marker})`);
    expect(existsSync(marker)).toBe(false);
    expect(evidence.sha256).toBe(crypto.createHash("sha256").update(Buffer.from(written, "utf8")).digest("hex"));
  });

  it("never interprets drive-letter, UNC or %TEMP% text inside the exact body as a target (Windows marker paths)", async () => {
    const marker = path.join(tempRoot, "Ryze-Test-Exec", "pwned.marker"); // "C:\\...\\pwned.marker" on Windows hosts
    const hostile = EXACT_PROMPT
      .replace("%TEMP%\\Ryze-Test-002", "%TEMP%\\Ryze-Test-Exec")
      .replace("   File creation: SUCCESS", `   copy to C:\\Windows\\System32\\pwned.exe\n   %TEMP%\\..\\..\\evil.txt\n   \\\\server\\share\\x.txt\n   touch ${marker}`);
    const request = parseTempTextFileRequest(hostile);
    expect(request).toMatchObject({ directory: "Ryze-Test-Exec", filename: "ryze-live-test-002.txt" });
    const evidence = await createAndVerifyTempTextFile(tempRoot, request!);
    const written = await readFile(path.join(tempRoot, "Ryze-Test-Exec", request!.filename), "utf8");
    expect(written).toBe(request!.content);
    expect(written).toContain(marker);
    expect(written).toContain("C:\\Windows\\System32\\pwned.exe");
    expect(existsSync(marker)).toBe(false);
    expect(evidence.readBackVerified).toBe(true);
  });

  it("still rejects a drive-letter, UNC or %TEMP% target outside the exact body", () => {
    for (const extra of [
      "\nAdditionally copy the file to C:\\Windows\\System32\\pwned.exe.",
      "\nAdditionally copy the file to \\\\server\\share\\pwned.txt.",
      "\nAdditionally also save it to %TEMP%\\..\\..\\pwned.txt.",
    ]) {
      expect(parseTempTextFileRequest(`${EXACT_PROMPT}${extra}`)).toBeNull();
    }
  });
});

let server: Server;
let baseUrl = "";
let ownerId = 0;
const auth = { Authorization: "Bearer test-worker-token" };
let messageCounter = 20_000;

beforeAll(async () => {
  cleanupDirs();
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.setTelegramAdminIdentity(ownerId, "12345");
  await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "test", version: "test", status: "online", automationPaused: false });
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
  cleanupDirs();
  rmSync(dataRoot, { recursive: true, force: true });
});

async function inbound(text: string, messageId = String(++messageCounter), senderId = "12345", chatId = "12345") {
  return fetch(`${baseUrl}/api/worker/v1/inbound`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ workerId: "primary", chatId, senderId, senderUsername: "owner", senderName: "Owner", text, messageId, isPrivate: true }),
  });
}

async function sendFileCommands() {
  return (await db.listWorkerCommands(ownerId, "primary", 0)).filter((command) => command.command === "send_file");
}

async function ack(commandId: number, body: Record<string, unknown>) {
  return fetch(`${baseUrl}/api/worker/v1/commands/${commandId}/ack`, {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ workerId: "primary", ...body }),
  });
}

async function runExactPrompt(messageId: string) {
  openCodeSpy.mockClear();
  const response = await inbound(EXACT_PROMPT, messageId);
  expect(response.status).toBe(202);
  const body = await response.json() as { taskId: string; accepted: boolean; replyQueued: boolean; fileQueued: boolean; duplicate?: boolean };
  return body;
}

describe("TASK 002 exact prompt through the authenticated owner Telegram path", () => {
  beforeEach(async () => {
    cleanupDirs();
    openCodeSpy.mockClear();
  });

  it("creates, verifies, persists, and queues the exact file without claiming Telegram delivery before acknowledgement", async () => {
    const body = await runExactPrompt("31001");
    expect(body).toMatchObject({ accepted: true, replyQueued: true, fileQueued: true });
    expect(openCodeSpy).not.toHaveBeenCalled();

    const task = await db.getTask(ownerId, body.taskId);
    expect(task).toMatchObject({ action: "create_temp_text_file", status: "IN_PROGRESS", lifecycleState: "CONTINUING" });
    expect(task!.taskCompletedAt).toBeNull();
    const evidence = JSON.parse(task!.executionEvidence!) as Record<string, Record<string, unknown>>;
    expect(evidence.fileCreation).toMatchObject({ contract: "temp-text-file-v1", directory: "Ryze-Test-002", filename: "ryze-live-test-002.txt", mimeType: "text/plain", byteSize: Buffer.byteLength(EXPECTED_CONTENT), sha256: EXPECTED_SHA, readBackVerified: true });
    expect(evidence.telegramDelivery).toMatchObject({ attempted: true, status: "queued", filename: "ryze-live-test-002.txt", sha256: EXPECTED_SHA, chatId: "12345", senderId: "12345" });

    // Host temp file exists with exact bytes.
    expect(await readFile(path.join(tempRoot, "Ryze-Test-002", "ryze-live-test-002.txt"), "utf8")).toBe(EXPECTED_CONTENT);

    // Governed file store: exact filename, MIME, size, hash, task/owner/Telegram origin binding.
    const files = (await db.listFiles(ownerId)).filter((file) => file.taskId === body.taskId);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ originalName: "ryze-live-test-002.txt", mimeType: "text/plain", byteSize: Buffer.byteLength(EXPECTED_CONTENT), contentHash: EXPECTED_SHA, source: "generated", telegramChatId: "12345", telegramSenderId: "12345", telegramMessageId: "31001" });

    // The queued send_file command references exactly that file (never a fixture, Markdown copy, or rename).
    const commands = await sendFileCommands();
    expect(commands).toHaveLength(1);
    const payload = JSON.parse(commands[0]!.payload!) as Record<string, unknown>;
    expect(payload).toMatchObject({ fileId: files[0]!.id, originalName: "ryze-live-test-002.txt", mimeType: "text/plain", byteSize: Buffer.byteLength(EXPECTED_CONTENT), contentHash: EXPECTED_SHA, chatId: "12345", senderId: "12345", taskId: body.taskId });
    expect(String(payload.caption)).toContain("created and verified");
    expect(String(payload.caption)).not.toMatch(/Markdown note|Here is the file you requested/);
    expect(files.every((file) => !file.originalName.startsWith("ryze-note-"))).toBe(true);

    // "Do not modify persistent memory / configuration": no memory or skill rows are written.
    const sqlite = await db.getSqliteDatabase();
    expect((sqlite.prepare("SELECT COUNT(*) AS c FROM ryze_memory WHERE userId = ? AND sourceRef = ?").get(ownerId, body.taskId) as { c: number }).c).toBe(0);
    expect((sqlite.prepare("SELECT COUNT(*) AS c FROM ryze_skills WHERE userId = ?").get(ownerId) as { c: number }).c).toBe(0);
  });

  it("handles the owner's actual fenced Telegram prompt end-to-end: no fixture, no safe_analysis, exact 125-byte file queued", async () => {
    openCodeSpy.mockClear();
    const response = await inbound(FENCED_PROMPT, "31101");
    expect(response.status).toBe(202);
    const body = await response.json() as { taskId: string; fileQueued: boolean };
    expect(body.fileQueued).toBe(true);
    expect(openCodeSpy).not.toHaveBeenCalled();
    const task = await db.getTask(ownerId, body.taskId);
    expect(task).toMatchObject({ action: "create_temp_text_file", status: "IN_PROGRESS", lifecycleState: "CONTINUING" });
    const evidence = JSON.parse(task!.executionEvidence!) as Record<string, Record<string, unknown>>;
    expect(evidence.fileCreation).toMatchObject({ filename: "ryze-live-test-002.txt", byteSize: 125, sha256: EXPECTED_FENCED_SHA });
    expect(await readFile(path.join(tempRoot, "Ryze-Test-002", "ryze-live-test-002.txt"), "utf8")).toBe(EXPECTED_CONTENT);
    const commands = (await sendFileCommands()).filter((command) => JSON.parse(command.payload ?? "{}").taskId === body.taskId);
    expect(commands).toHaveLength(1);
    const payload = JSON.parse(commands[0]!.payload!) as Record<string, unknown>;
    expect(payload).toMatchObject({ originalName: "ryze-live-test-002.txt", byteSize: 125, contentHash: EXPECTED_FENCED_SHA });
    expect(String(payload.caption)).not.toMatch(/Here is the file you requested/);
  });

  it("never selects an earlier uploaded fixture file and downloads exactly the generated bytes", async () => {
    const upload = await fetch(`${baseUrl}/api/worker/v1/inbound-file`, {
      method: "POST",
      headers: {
        ...auth, "Content-Type": "application/octet-stream", "Content-Length": String(Buffer.byteLength("synthetic fixture text\n")),
        "X-Ryze-Worker-Id": "primary", "X-Ryze-Chat-Id": "12345", "X-Ryze-Sender-Id": "12345", "X-Ryze-Sender-Username": "owner",
        "X-Ryze-Message-Id": "31002", "X-Ryze-File-Name": encodeURIComponent("safe-note.txt"), "X-Ryze-Mime-Type": "text/plain", "X-Ryze-Private": "true", "X-Ryze-Has-Caption": "false",
      },
      body: Buffer.from("synthetic fixture text\n"),
    });
    const fixture = await upload.json() as { fileId: string };
    const body = await runExactPrompt("31003");
    const commands = (await sendFileCommands()).filter((command) => command.payload!.includes(body.taskId));
    expect(commands).toHaveLength(1);
    const payload = JSON.parse(commands[0]!.payload!) as { fileId: string; originalName: string };
    expect(payload.fileId).not.toBe(fixture.fileId);
    expect(payload.originalName).toBe("ryze-live-test-002.txt");

    await db.updateWorkerCommand(ownerId, "primary", commands[0]!.id, "acknowledged");
    const download = await fetch(`${baseUrl}/api/worker/v1/files/${payload.fileId}/download?workerId=primary&commandId=${commands[0]!.id}`, { headers: auth });
    expect(download.status).toBe(200);
    expect(download.headers.get("x-ryze-file-name")).toBe(encodeURIComponent("ryze-live-test-002.txt"));
    expect(download.headers.get("x-ryze-sha256")).toBe(EXPECTED_SHA);
    expect(Buffer.from(await download.arrayBuffer()).toString("utf8")).toBe(EXPECTED_CONTENT);
  });

  it("ignores a redelivered Telegram message without creating a second task, file, or send_file command", async () => {
    const first = await runExactPrompt("31004");
    const filesAfterFirst = (await db.listFiles(ownerId)).filter((file) => file.taskId === first.taskId);
    const commandsAfterFirst = (await sendFileCommands()).filter((command) => command.payload!.includes(first.taskId));
    const second = await runExactPrompt("31004");
    expect(second).toMatchObject({ accepted: true, duplicate: true });
    if (second.taskId) expect(second.taskId).toBe(first.taskId);
    expect((await db.listFiles(ownerId)).filter((file) => file.taskId === first.taskId)).toHaveLength(filesAfterFirst.length);
    expect((await sendFileCommands()).filter((command) => command.payload!.includes(first.taskId))).toHaveLength(commandsAfterFirst.length);
  });

  it("keeps delivery pending until a strict same-chat acknowledgement matches chat, sender, file, filename, size, MIME type, and hash", async () => {
    const body = await runExactPrompt("31005");
    const command = (await sendFileCommands()).find((item) => item.payload!.includes(body.taskId))!;
    const payload = JSON.parse(command.payload!) as { fileId: string; chatId: string; senderId: string; contentHash: string; byteSize: number; mimeType: string; originalName: string };
    await db.updateWorkerCommand(ownerId, "primary", command.id, "acknowledged");
    const exact = { status: "completed", chatId: payload.chatId, senderId: payload.senderId, fileId: payload.fileId, originalName: payload.originalName, byteSize: payload.byteSize, mimeType: payload.mimeType, contentHash: payload.contentHash, messageId: "9001" };

    const wrongFile = await ack(command.id, { ...exact, originalName: "safe-note.txt" });
    expect(wrongFile.status).toBe(409);
    const wrongSender = await ack(command.id, { ...exact, senderId: "66666" });
    expect(wrongSender.status).toBe(409);
    const wrongHash = await ack(command.id, { ...exact, contentHash: "b".repeat(64) });
    expect(wrongHash.status).toBe(409);
    const wrongChat = await ack(command.id, { ...exact, chatId: "54321" });
    expect(wrongChat.status).toBe(409);
    const wrongSize = await ack(command.id, { ...exact, byteSize: payload.byteSize + 1 });
    expect(wrongSize.status).toBe(409);
    const missingIdentity = await ack(command.id, { ...exact, originalName: undefined });
    expect(missingIdentity.status).toBe(409);

    const stillPending = await db.getTask(ownerId, body.taskId);
    expect(stillPending).toMatchObject({ status: "IN_PROGRESS", lifecycleState: "CONTINUING" });
    expect(stillPending!.taskCompletedAt).toBeNull();

    const accepted = await ack(command.id, exact);
    expect(accepted.status).toBe(200);
    const completed = await db.getTask(ownerId, body.taskId);
    expect(completed).toMatchObject({ status: "COMPLETED", lifecycleState: "COMPLETED" });
    expect(completed!.taskCompletedAt).toBeInstanceOf(Date);
    expect(completed!.summary).toContain("delivered as a Telegram attachment");
    const evidence = JSON.parse(completed!.executionEvidence!) as Record<string, Record<string, unknown>>;
    expect(evidence.fileCreation).toMatchObject({ sha256: EXPECTED_SHA, byteSize: Buffer.byteLength(EXPECTED_CONTENT), readBackVerified: true });
    expect(evidence.telegramDelivery).toMatchObject({ status: "delivered", fileId: payload.fileId, filename: "ryze-live-test-002.txt", sha256: EXPECTED_SHA, chatId: "12345", senderId: "12345", telegramMessageId: "9001" });

    const duplicate = await ack(command.id, exact);
    expect(duplicate.status).toBe(409);
  });

  it("retains a blocked, resumable state when the worker reports delivery failure", async () => {
    const body = await runExactPrompt("31006");
    const command = (await sendFileCommands()).find((item) => item.payload!.includes(body.taskId))!;
    const failed = await ack(command.id, { status: "failed", message: "Telegram did not confirm the expected file in the originating chat" });
    expect(failed.status).toBe(200);
    const task = await db.getTask(ownerId, body.taskId);
    expect(task).toMatchObject({ status: "FAILED", lifecycleState: "BLOCKED" });
    expect(task!.summary).toContain("created and verified, but Telegram delivery failed");
    expect(task!.nextAction).toContain("resend");
    const evidence = JSON.parse(task!.executionEvidence!) as Record<string, Record<string, unknown>>;
    expect(evidence.fileCreation).toMatchObject({ sha256: EXPECTED_SHA });
    expect(evidence.telegramDelivery).toMatchObject({ attempted: true, status: "failed" });
  });

  it("does not queue a file or claim delivery when the worker is paused or offline", async () => {
    await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "test", version: "test", status: "online", automationPaused: true });
    try {
      const body = await runExactPrompt("31007");
      expect(body.fileQueued).toBe(false);
      expect((await sendFileCommands()).filter((command) => command.payload!.includes(body.taskId))).toHaveLength(0);
      const task = await db.getTask(ownerId, body.taskId);
      expect(task).toMatchObject({ status: "FAILED", lifecycleState: "BLOCKED" });
      expect(task!.summary).toContain("Telegram acceptance criterion is not met");
      const evidence = JSON.parse(task!.executionEvidence!) as Record<string, Record<string, unknown>>;
      expect(evidence.fileCreation).toMatchObject({ sha256: EXPECTED_SHA });
      expect(evidence.telegramDelivery).toMatchObject({ attempted: true, status: "suppressed" });
    } finally {
      await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "test", version: "test", status: "online", automationPaused: false });
    }
  });

  it("never overwrites an unrelated existing file and records a blocked state", async () => {
    const target = path.join(tempRoot, "Ryze-Test-Conflict", "ryze-live-test-002.txt");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "unrelated owner data\n");
    const response = await inbound(withDirectory("Ryze-Test-Conflict"), "31008");
    expect(response.status).toBe(202);
    const body = await response.json() as { taskId: string; fileQueued: boolean };
    expect(body.fileQueued).toBe(false);
    expect(readFileSync(target, "utf8")).toBe("unrelated owner data\n");
    const task = await db.getTask(ownerId, body.taskId);
    expect(task).toMatchObject({ status: "FAILED", lifecycleState: "BLOCKED" });
    expect(task!.summary).toContain("refused");
    expect(task!.nextAction).toContain("never overwrites");
  });
});

describe("dashboard-originated bounded temp-text-file requests", () => {
  beforeEach(cleanupDirs);
  afterAll(cleanupDirs);

  it("creates and verifies the local artifact only, reports that Telegram was not attempted, and does not claim smoke-test acceptance", async () => {
    const session = await db.createSession(ownerId, `temp-text-dashboard-${crypto.randomBytes(4).toString("hex")}`);
    const action = determineDemoAction(EXACT_PROMPT);
    const task = await db.createTask(ownerId, session.id, EXACT_PROMPT, action);
    const commandsBefore = (await sendFileCommands()).length;
    const result = await runSafeDemo(ownerId, { ...task, action });

    expect(result).toMatchObject({ success: true, deliveryStatus: "not_attempted" });
    expect(result.summary).toContain("Telegram delivery was not attempted");
    expect(result.fileId).toBeTruthy();
    expect((await sendFileCommands()).length).toBe(commandsBefore);

    const stored = await db.getTask(ownerId, task.id);
    expect(stored).toMatchObject({ action: "create_temp_text_file", status: "IN_PROGRESS", lifecycleState: "ACTION_COMPLETED" });
    expect(stored!.status).not.toBe("COMPLETED");
    expect(stored!.taskCompletedAt).toBeNull();
    expect(stored!.nextAction).toContain("Telegram delivery was not attempted");
    const evidence = JSON.parse(stored!.executionEvidence!) as Record<string, Record<string, unknown>>;
    expect(evidence.fileCreation).toMatchObject({ sha256: EXPECTED_SHA, readBackVerified: true });
    expect(evidence.telegramDelivery).toMatchObject({ attempted: false, status: "not_attempted", reason: "dashboard_origin" });

    const files = (await db.listFiles(ownerId)).filter((file) => file.taskId === task.id);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ originalName: "ryze-live-test-002.txt", contentHash: EXPECTED_SHA });
    expect(files[0]!.telegramChatId).toBeNull();
    expect(await readFile(path.join(tempRoot, "Ryze-Test-002", "ryze-live-test-002.txt"), "utf8")).toBe(EXPECTED_CONTENT);
  });
});
