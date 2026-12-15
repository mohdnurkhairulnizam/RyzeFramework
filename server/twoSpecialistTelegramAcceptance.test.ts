import express from "express";
import { createServer, type Server } from "node:http";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const root = mkdtempSync(`${os.tmpdir()}/ryze-specialist-telegram-`);
const bin = `${root}/bin`;
const fake = `${bin}/opencode`;
mkdirSync(bin, { recursive: true });
writeFileSync(fake, `#!/bin/sh
if [ "$RYZE_GOVERNED_PROFILE" = "build" ]; then
  mkdir -p src
  printf '%s' 'implemented through fake OpenCode' > src/parser.ts
  digest=$(sha256sum src/parser.ts | cut -d' ' -f1)
  json='{"changedFiles":[{"path":"src/parser.ts","change":"added","bytes":33,"digest":"DIGEST"}],"reports":[{"kind":"test_report","name":"synthetic parser tests","status":"passed","command":"synthetic","summary":"passed","durationMs":1}]}'
  printf '%s\n' "$json" | sed "s/DIGEST/$digest/"
else
  printf '%s\n' 'read-only research evidence'
fi
`);
chmodSync(fake, 0o755);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;
vi.stubEnv("RYZE_DATA_DIR", root);
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "specialist-telegram-owner");
vi.stubEnv("RYZE_WORKER_OWNER_OPEN_ID", "specialist-telegram-owner");
vi.stubEnv("RYZE_WORKER_TOKEN", "specialist-worker-token");

const db = await import("./db");
const { registerWorkerRoutes } = await import("./workerApi");
const { ryzeWorkerCommands, ryzeSpecialistAssignments } = await import("../drizzle/schema");
const { eq } = await import("drizzle-orm");

let server: Server;
let baseUrl = "";
let ownerId = 0;

beforeAll(async () => {
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.setTelegramAdminIdentity(ownerId, "710001");
  await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "synthetic", version: "test", status: "online", automationPaused: false });
  const app = express();
  app.use(express.json());
  registerWorkerRoutes(app);
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("worker did not bind");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("authenticated Telegram two-specialist acceptance", () => {
  it("creates one parent, invokes the workflow, and queues final delivery to the originating chat", async () => {
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { Authorization: "Bearer specialist-worker-token", "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "710001", senderId: "710001", senderUsername: "owner", senderName: "Owner", text: "/specialists run implement parser safely --path src/parser.ts", messageId: "71000001", isPrivate: true }),
    });
    expect(response.status).toBe(202);
    const body = await response.json() as { taskId: string; specialistWorkflow: string; replyQueued: boolean };
    expect(body).toMatchObject({ specialistWorkflow: "completed", replyQueued: true });
    const taskHistory = await db.getSessionTaskHistory(ownerId, (await db.ensureSession(ownerId)).id);
    expect(taskHistory.tasks.find(task => task.id === body.taskId)?.lifecycleState).toBe("COMPLETED");
    const assignments = await (await db.getDb()).select().from(ryzeSpecialistAssignments).where(eq(ryzeSpecialistAssignments.parentTaskId, body.taskId));
    expect(assignments.map(row => row.specialistRole)).toEqual(["researcher", "implementer"]);
    expect(new Set(assignments.map(row => row.executionIdentity)).size).toBe(2);
    expect(assignments.every(row => row.status === "ACCEPTED")).toBe(true);
    const database = await db.getDb();
    const commands = await database.select().from(ryzeWorkerCommands);
    const deliveryRow = commands.find(row => row.payload ? (JSON.parse(row.payload) as Record<string, unknown>).taskId === body.taskId : false);
    const delivery = deliveryRow?.payload ? JSON.parse(deliveryRow.payload) as Record<string, unknown> : {};
    expect(deliveryRow?.command).toBe("send_message");
    expect(delivery).toMatchObject({ chatId: "710001" });
    expect(String(delivery?.text)).toContain("Consolidated evidence digest");
  });
});
