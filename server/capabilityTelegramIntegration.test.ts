import express from "express";
import { createServer, type Server } from "node:http";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = mkdtempSync(path.join(os.tmpdir(), "ryze-capability-telegram-"));
const dataRoot = path.join(root, "data");
const fakeBin = path.join(root, "bin");
const opencodeMarker = path.join(root, "opencode-invoked.txt");
mkdirSync(dataRoot, { recursive: true });
mkdirSync(fakeBin, { recursive: true });
// The fake model deliberately repeats the old stale claim. It must never be used
// for capability questions.
writeFileSync(path.join(fakeBin, "opencode"), `#!/bin/sh\nprintf '%s' "$@" > '${opencodeMarker}'\nprintf '%s\\n' '{"type":"text","text":"I have the same toolset as before, with no upgrades."}'\n`);
chmodSync(path.join(fakeBin, "opencode"), 0o755);
const workspace = path.join(dataRoot, "opencode-workspace");
mkdirSync(workspace, { recursive: true });
writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "1.0.0" }));
writeFileSync(path.join(root, "ryze-source-revision.txt"), `${"e".repeat(40)}\n`);

process.env.RYZE_DATA_DIR = dataRoot;
process.env.RYZE_LOCAL_MODE = "true";
process.env.RYZE_LOCAL_OWNER_OPEN_ID = "synthetic-capability-telegram-owner";
process.env.RYZE_WORKER_OWNER_OPEN_ID = "synthetic-capability-telegram-owner";
process.env.RYZE_WORKER_TOKEN = "synthetic-worker-token";
process.env.RYZE_FREELLMAPI_API_KEY = "synthetic-only-key";
process.env.RYZE_SOURCE_REVISION = "e".repeat(40);
process.env.RYZE_OPENCODE_BASE_URL = "http://127.0.0.1:1";
delete process.env.RYZE_FREELLMAPI_BASE_URL;
process.env.PATH = `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`;

const db = await import("./db");
const { registerWorkerRoutes } = await import("./workerApi");
const { eq } = await import("drizzle-orm");
const { ryzeWorkerCommands } = await import("../drizzle/schema");

let server: Server;
let baseUrl = "";
let ownerId = 0;
const auth = { Authorization: "Bearer synthetic-worker-token", "Content-Type": "application/json" };

async function inbound(text: string, messageId: string, senderId = "700101", chatId = senderId) {
  return fetch(`${baseUrl}/api/worker/v1/inbound`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ workerId: "primary", chatId, senderId, senderUsername: "synthetic-owner", senderName: "Synthetic Owner", text, messageId, isPrivate: true }),
  });
}

async function queuedTexts() {
  const conn = await db.getDb();
  const rows = await conn.select().from(ryzeWorkerCommands).where(eq(ryzeWorkerCommands.userId, ownerId));
  return rows.map(row => row.payload ? JSON.parse(row.payload) as { text?: string } : {}).map(payload => payload.text ?? "");
}

beforeAll(async () => {
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.setTelegramAdminIdentity(ownerId, "700101");
  await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "synthetic", version: "test", status: "online", automationPaused: false });
  await db.ensureSession(ownerId);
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

describe("Telegram-originated capability questions", () => {
  it("answers the owner's natural-language capability question from a fresh runtime inspection, not the model's stale memory", async () => {
    const response = await inbound("Are you aware what you can do? Is there any upgrade? Since last you online?", "30000001");
    expect(response.status).toBe(202);
    await new Promise(resolve => setTimeout(resolve, 500));
    const texts = await queuedTexts();
    const reply = texts.find(text => text.includes("Capability check"));
    expect(reply, texts.join("\n---\n")).toBeDefined();
    expect(reply).toMatch(/Ryze 1\.0\.0/);
    expect(reply).toMatch(/revision eeeeeeeeeeee/);
    expect(reply).toMatch(/Changes since the previous session/);
    expect(reply).toMatch(/No verified comparison baseline exists yet/);
    expect(reply).toMatch(/OpenCode agent profile exposes \d+ Ryze and configured MCP tool\(s\)/);
    expect(reply).toMatch(/Browser Use's native MCP tools are Ryze's sole browser route/);
    expect(reply).toMatch(/Setup-BrowserUse\.cmd/);
    expect(reply).not.toMatch(/same toolset as before/);
    expect(reply).not.toMatch(/synthetic-only-key|Bearer /);
    expect(existsSync(opencodeMarker)).toBe(false);
  });

  it("answers follow-up capability topics (browser access) truthfully without the model", async () => {
    await inbound("Can you access my browser?", "30000002");
    await new Promise(resolve => setTimeout(resolve, 500));
    const texts = await queuedTexts();
    const reply = texts.find(text => text.includes("Browser Use MCP: full interactive browser tools"));
    expect(reply, texts.join("\n---\n")).toBeDefined();
    expect(reply).toMatch(/Interactive browser and desktop control/);
    expect(reply).toMatch(/browser_exec tool runs Python/);
    expect(existsSync(opencodeMarker)).toBe(false);
  });

  it("routes broad capability demonstrations through deterministic inspection", async () => {
    await inbound("Show me what you can do", "30000004");
    await new Promise(resolve => setTimeout(resolve, 500));
    const texts = await queuedTexts();
    const reply = texts.find(text => text.includes("Capability check"));
    expect(reply, texts.join("\n---\n")).toBeDefined();
    expect(reply).toMatch(/Capabilities available now|Available after setup|Pending approval|Unavailable/);
    expect(existsSync(opencodeMarker)).toBe(false);
  });

  it("records the second session comparison baseline for future 'what changed' answers", async () => {
    const latest = await db.readLatestCapabilitySnapshot?.(ownerId);
    // Snapshot persisted with the installed revision, never with credentials.
    const conn = await db.getDb();
    const rows = await conn.select().from((await import("../drizzle/schema")).ryzeCapabilitySnapshots).where(eq((await import("../drizzle/schema")).ryzeCapabilitySnapshots.userId, ownerId));
    expect(rows.length).toBeGreaterThan(0);
    const raw = rows.map(row => row.snapshot).join("\n");
    expect(raw).toContain("eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee");
    expect(raw).not.toMatch(/synthetic-only-key|password|bearer/i);
    expect(latest === undefined || latest !== null).toBe(true);
  });

  it("keeps ordinary task messages on the conversational OpenCode path (never the capability answer path)", async () => {
    const before = (await queuedTexts()).length;
    const response = await inbound("Please summarise my week in one sentence", "30000003");
    expect(response.status).toBe(202);
    await new Promise(resolve => setTimeout(resolve, 1500));
    const texts = await queuedTexts();
    const newReplies = texts.slice(before);
    expect(newReplies.some(text => text.includes("Capability check"))).toBe(false);
    // With the synthetic OpenCode endpoint unreachable, the normal chat path
    // reports the real adapter error rather than a fabricated answer.
    expect(newReplies.some(text => /OpenCode service is unavailable|local OpenCode/i.test(text)), newReplies.join("\n")).toBe(true);
  });

  it("prefixes ordinary conversational prompts with bounded runtime identity context", async () => {
    const routers = await import("./routers/ryze");
    const context = routers.buildChatRuntimeContext();
    expect(context).toMatch(/^\[RYZE RUNTIME CONTEXT/);
    expect(context).toMatch(/Ryze 1\.0\.0/);
    expect(context).toMatch(/calling ryze_inspect_capabilities/);
    expect(context.length).toBeLessThan(600);
    expect(context).not.toMatch(/synthetic-only-key|password|bearer/i);
  });
});
