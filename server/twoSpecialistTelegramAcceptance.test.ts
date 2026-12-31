import express from "express";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("./governedSpecialistRuntime", async importOriginal => {
  const actual = await importOriginal<typeof import("./governedSpecialistRuntime")>();
  const { createGovernedTestExecutionFixture } = await import("./governedTestExecutionFixture");
  return {
    ...actual,
    executeSpecialistThroughGovernedOpenCode: (input: Parameters<typeof actual.executeSpecialistThroughGovernedOpenCode>[0]) =>
      actual.executeSpecialistThroughGovernedOpenCode({
        ...input,
        overrides: {
          ...input.overrides,
          resolveExecutionProvider: async () => createGovernedTestExecutionFixture(),
        },
      }),
  };
});

const root = mkdtempSync(`${os.tmpdir()}/ryze-specialist-telegram-`);
const source = path.join(root, "source");
const bin = path.join(root, "bin");
const fake = path.join(bin, process.platform === "win32" ? "opencode.cmd" : "opencode");
mkdirSync(path.join(source, "src"), { recursive: true });
mkdirSync(bin, { recursive: true });
writeFileSync(path.join(source, "src/parser.ts"), "export const parser = 'baseline';\n");
writeFileSync(path.join(source, "package.json"), JSON.stringify({ name: "synthetic-source", devDependencies: { typescript: "5.9.3" }, scripts: { check: "node -e \"if (!require('fs').readFileSync('src/parser.ts','utf8').includes('parser = 1')) process.exit(1)\"" } }) + "\n");
writeFileSync(path.join(source, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", skipLibCheck: true, noEmit: true }, include: ["src/**/*.ts"] }) + "\n");
writeFileSync(path.join(source, ".gitignore"), "node_modules" + String.fromCharCode(10));
execFileSync("git", ["init", "-q", source]);
execFileSync("git", ["-C", source, "config", "user.email", "acceptance@example.test"]);
execFileSync("git", ["-C", source, "config", "user.name", "Acceptance"]);
execFileSync("git", ["-C", source, "add", "."]);
execFileSync("git", ["-C", source, "commit", "-qm", "synthetic approved baseline"]);
const commit = execFileSync("git", ["-C", source, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const tree = execFileSync("git", ["-C", source, "rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
const fixtureNodeModules = path.resolve(process.cwd(), "node_modules");
if (!existsSync(path.join(fixtureNodeModules, "typescript", "bin", "tsc"))) throw new Error("WS6 acceptance requires TypeScript in the frozen repository dependencies.");
// The committed .gitignore excludes this post-commit dependency junction from the clean source snapshot.
symlinkSync(fixtureNodeModules, path.join(source, "node_modules"), process.platform === "win32" ? "junction" : "dir");
const fakeScript = `#!/bin/sh
if [ "$RYZE_GOVERNED_PROFILE" = "build" ]; then
  printf '%s\\n' 'export const parser = 1;' > src/parser.ts
  digest=$(sha256sum src/parser.ts | cut -d' ' -f1)
  bytes=$(wc -c < src/parser.ts | tr -d ' ')
  printf '%s\\n' "{\\"changedFiles\\":[{\\"path\\":\\"src/parser.ts\\",\\"change\\":\\"modified\\",\\"bytes\\":$bytes,\\"digest\\":\\"$digest\\"}],\\"reports\\":[{\\"kind\\":\\"test_report\\",\\"name\\":\\"fake model declaration\\",\\"status\\":\\"passed\\",\\"command\\":\\"fake-model\\",\\"summary\\":\\"declaration only\\",\\"durationMs\\":1}],\\"exactDiff\\":\\"+ implementation\\"}"
else
  printf '%s' 'blocked' > unauthorized.txt 2>/dev/null || true
  printf '%s\\n' '{"researchFindings":{"findings":["parser baseline is readable from the approved Git snapshot"],"sourceReferences":["src/parser.ts"],"identifiedIssues":[],"uncertainties":["synthetic process boundary"],"recommendations":["preserve parser contract"]}}'
fi
`;
writeFileSync(fake, fakeScript);
chmodSync(fake, 0o755);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;
vi.stubEnv("RYZE_DATA_DIR", root);
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "specialist-telegram-owner");
vi.stubEnv("RYZE_WORKER_OWNER_OPEN_ID", "specialist-telegram-owner");
vi.stubEnv("RYZE_WORKER_TOKEN", "specialist-worker-token");
vi.stubEnv("RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS", "true");
vi.stubEnv("RYZE_GOVERNED_SOURCE_REPOSITORY_ROOT", source);
vi.stubEnv("RYZE_GOVERNED_SOURCE_COMMIT", commit);
vi.stubEnv("RYZE_GOVERNED_SOURCE_TREE", tree);

const db = await import("./db");
const { registerWorkerRoutes } = await import("./workerApi");
const { ryzeWorkerCommands, ryzeSpecialistAssignments } = await import("../drizzle/schema");
const { reconcileSpecialistAssignments } = await import("./specialistAssignments");
const { eq } = await import("drizzle-orm");

function sha256(value: Buffer | string) {
  return createHash("sha256").update(value).digest("hex");
}

function recomputeVerifierDigest(verifier: Record<string, unknown>) {
  const { evidenceDigest, ...evidence } = verifier;
  expect(evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  return sha256(JSON.stringify(evidence));
}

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
  it("materializes one clean Git baseline, hands off findings, verifies npm independently, and queues private delivery", async () => {
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { Authorization: "Bearer specialist-worker-token", "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "710001", senderId: "710001", senderUsername: "owner", senderName: "Owner", text: "/specialists run implement parser safely --path src/parser.ts --path package.json", messageId: "71000001", isPrivate: true }),
    });
    expect(response.status).toBe(202);
    const body = await response.json() as { taskId: string; specialistWorkflow: string; replyQueued: boolean; failureReason?: string };
    expect(body.specialistWorkflow, `specialist workflow failure: ${body.failureReason ?? "no failure reason returned"}`).toBe("completed");
    expect(body.replyQueued).toBe(true);
    const taskHistory = await db.getSessionTaskHistory(ownerId, (await db.ensureSession(ownerId)).id);
    expect(taskHistory.tasks.find(task => task.id === body.taskId)?.lifecycleState).toBe("COMPLETED");
    const database = await db.getDb();
    const assignments = await database.select().from(ryzeSpecialistAssignments).where(eq(ryzeSpecialistAssignments.parentTaskId, body.taskId));
    expect(assignments.map(row => row.specialistRole)).toEqual(["researcher", "implementer"]);
    expect(assignments.every(row => row.status === "ACCEPTED")).toBe(true);
    expect(assignments.every(row => row.sourceSnapshot.length === 64 && row.dispatchJobId)).toBe(true);
    const parentTask = await db.getTask(ownerId, body.taskId);
    const evidence = JSON.parse(parentTask!.executionEvidence!) as {
      kind: string; source: string; verified: boolean; consolidationDigest: string;
      researcher: { ownerScope: string; parentTaskId: string; status: string; evidenceDigest: string };
      implementer: {
        ownerScope: string; parentTaskId: string; status: string; evidenceDigest: string;
        evidence: {
          actualChanges: Array<{ path: string; change: string; digest: string; bytes: number }>;
          independentTest: Record<string, unknown> & {
            status: string; executable: string; args: string[]; cwd: string; exitCode: number;
            stdout: string; stderr: string; evidenceDigest: string;
          };
        };
      };
    };
    expect(evidence).toMatchObject({ kind: "task", source: "governed-specialist-workflow", verified: true });
    for (const specialist of [evidence.researcher, evidence.implementer]) {
      expect(specialist).toMatchObject({ ownerScope: `owner:${ownerId}`, parentTaskId: body.taskId, status: "completed" });
      expect(specialist.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
    }
    const verifier = evidence.implementer.evidence.independentTest;
    expect(verifier).toMatchObject({ status: "passed", executable: process.execPath, exitCode: 0, stdout: "", stderr: "" });
    expect(verifier.args).toEqual([
      path.join(source, "node_modules", "typescript", "bin", "tsc"),
      "--noEmit", "--project", path.join(verifier.cwd, "tsconfig.json"),
    ]);
    expect(recomputeVerifierDigest(verifier)).toBe(verifier.evidenceDigest);
    // The implementer's successful evidence workspace is cleaned up; the
    // approved source remains untouched. Verify the exact reported change
    // against the known fixture content rather than that restored baseline.
    const implementedBytes = Buffer.from("export const parser = 1;\n");
    expect(evidence.implementer.evidence.actualChanges).toEqual([
      { path: "src/parser.ts", change: "modified", bytes: implementedBytes.length, digest: sha256(implementedBytes) },
    ]);
    expect(evidence.consolidationDigest).toBe(sha256(JSON.stringify({
      parentTaskId: body.taskId, researcher: evidence.researcher, implementer: evidence.implementer,
    })));
    const deliveryRow = (await database.select().from(ryzeWorkerCommands)).find(row =>
      row.userId === ownerId && row.workerId === "primary" && row.command === "send_message"
      && row.payload ? (JSON.parse(row.payload) as Record<string, unknown>).taskId === body.taskId : false,
    );
    const delivery = deliveryRow?.payload ? JSON.parse(deliveryRow.payload) as Record<string, unknown> : {};
    expect(deliveryRow?.command).toBe("send_message");
    expect(delivery).toMatchObject({ chatId: "710001" });
    expect(String(delivery.text)).toContain("independently verified");
    expect(String(delivery.text)).toContain(body.taskId);
    expect(String(delivery.text)).toContain("Consolidated evidence digest");
    expect(String(delivery.text)).toContain(evidence.consolidationDigest);
    expect(readFileSync(path.join(source, "src/parser.ts"), "utf8")).toContain("baseline");
    expect((await reconcileSpecialistAssignments(ownerId)).interrupted).toEqual([]);
    expect((await database.select().from(ryzeSpecialistAssignments).where(eq(ryzeSpecialistAssignments.parentTaskId, body.taskId))).every(row => row.status === "ACCEPTED")).toBe(true);
  }, 15_000);

  it("blocks the Telegram parent when production researcher network enforcement is unavailable", async () => {
    vi.stubEnv("RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS", "false");
    vi.stubEnv("RYZE_FORCE_RESEARCH_BOUNDARY_UNAVAILABLE", "true");
    const response = await fetch(`${baseUrl}/api/worker/v1/inbound`, {
      method: "POST",
      headers: { Authorization: "Bearer specialist-worker-token", "Content-Type": "application/json" },
      body: JSON.stringify({ workerId: "primary", chatId: "710001", senderId: "710001", senderUsername: "owner", senderName: "Owner", text: "/specialists run blocked researcher check --path src/parser.ts", messageId: "71000002", isPrivate: true }),
    });
    expect(response.status).toBe(202);
    const body = await response.json() as { specialistWorkflow: string; replyQueued: boolean; failureReason?: string };
    expect(body.specialistWorkflow, `expected fail-closed boundary; actual reason: ${body.failureReason ?? "no failure reason returned"}`).toBe("blocked");
    expect(body.replyQueued).toBe(true);
    const session = await db.ensureSession(ownerId);
    const history = await db.getSessionTaskHistory(ownerId, session.id);
    const blockedTask = history.tasks.find(task => task.prompt.includes("blocked researcher check"));
    expect(blockedTask?.lifecycleState).toBe("BLOCKED");
    expect(blockedTask?.stopReason).toMatch(/network boundary unavailable/i);
    const database = await db.getDb();
    const assignments = blockedTask ? await database.select().from(ryzeSpecialistAssignments).where(eq(ryzeSpecialistAssignments.parentTaskId, blockedTask.id)) : [];
    expect(assignments.map(row => row.specialistRole)).toEqual(["researcher"]);
    expect(assignments[0]?.status).toBe("BLOCKED");
    expect(assignments.find(row => row.specialistRole === "implementer")).toBeUndefined();
    vi.stubEnv("RYZE_FORCE_RESEARCH_BOUNDARY_UNAVAILABLE", "false");
    vi.stubEnv("RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS", "true");
  });
});
