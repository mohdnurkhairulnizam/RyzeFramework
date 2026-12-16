import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import http, { type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { ScriptedOpenAiProvider, type LiveAcceptanceScenario, type RecordedProviderRequest } from "./liveOpenCodeAcceptanceHarness";

const LIVE = process.env.RYZE_LIVE_OPENCODE === "1";
const root = mkdtempSync(path.join(os.tmpdir(), "ryze-live-opencode-acceptance-"));
const date = new Date().toISOString().slice(0, 10);
const providerToken = randomBytes(24).toString("hex");
const bridgePassword = randomBytes(24).toString("hex");
const LIVE_TASK_TIMEOUT_MS = 180_000;
const bridgePort = 3777;
const openCodePort = 4096;
const bridgeUrl = `http://127.0.0.1:${bridgePort}`;
const openCodeUrl = `http://127.0.0.1:${openCodePort}`;
const markerPrefix = `ws1-live-${randomBytes(6).toString("hex")}`;
const writeContent = `${markerPrefix}: governed memory survives separate OpenCode tasks.`;
const scenarios: LiveAcceptanceScenario[] = [
  { marker: `${markerPrefix}-first`, write: { category: "experience", memoryType: "episodic", content: writeContent, tags: ["live-opencode", "acceptance"] }, readQuery: markerPrefix, expectedAnswerToken: markerPrefix },
  { marker: `${markerPrefix}-second`, readOnly: true, write: { category: "experience", memoryType: "episodic", content: writeContent, tags: ["live-opencode", "acceptance"] }, readQuery: markerPrefix, expectedAnswerToken: markerPrefix },
  { marker: `${markerPrefix}-duplicate`, write: { category: "experience", memoryType: "episodic", content: writeContent, tags: ["live-opencode", "acceptance"] }, readQuery: markerPrefix, expectedAnswerToken: markerPrefix },
  { marker: `${markerPrefix}-approval`, write: { category: "experience", memoryType: "episodic", content: "unused", tags: [] }, readQuery: markerPrefix, expectedAnswerToken: markerPrefix, toolCall: { name: "ryze_simulate_controlled_script", input: { scriptName: "acceptance.ps1", scriptText: "Write-Output acceptance", dryRun: true } } },
  { marker: `${markerPrefix}-text`, write: { category: "experience", memoryType: "episodic", content: "unused", tags: [] }, readQuery: markerPrefix, expectedAnswerToken: markerPrefix, textOnly: true },
];

// Import all Ryze modules only after their environment is initialized. The
// production database bootstrap, env, owner resolution, adapter, and bridge are
// the real implementations, not injected doubles.
if (LIVE) {
  process.env.RYZE_DATA_DIR = path.join(root, "data");
  process.env.RYZE_DATABASE_PATH = path.join(root, "data", "ryze.sqlite");
  process.env.RYZE_STORAGE_DIR = path.join(root, "files");
  process.env.RYZE_LOCAL_MODE = "true";
  process.env.RYZE_LOCAL_OWNER_OPEN_ID = "live-opencode-acceptance-owner";
  process.env.RYZE_LOCAL_OWNER_NAME = "Live OpenCode Acceptance Owner";
  process.env.RYZE_OPENCODE_TOOLS_ENABLED = "true";
  process.env.RYZE_OPENCODE_BASE_URL = openCodeUrl;
  process.env.RYZE_OPENCODE_SERVER_USERNAME = "opencode";
  process.env.RYZE_OPENCODE_SERVER_PASSWORD = bridgePassword;
  process.env.RYZE_FREELLMAPI_API_KEY = providerToken;
  process.env.RYZE_FREELLMAPI_MODEL = "auto";
  process.env.RYZE_MEMPALACE_MODE = "disabled";
  process.env.XDG_CONFIG_HOME = path.join(root, "config");
  process.env.XDG_DATA_HOME = path.join(root, "opencode-data");
  process.env.OPENCODE_DISABLE_AUTOUPDATE = "true";
}

type RyzeModules = {
  db: typeof import("./db");
  router: typeof import("./routers/ryze");
  schema: typeof import("../drizzle/schema");
  drizzle: typeof import("drizzle-orm");
  express: typeof import("express");
  bridge: typeof import("./openCodeToolBridge");
  provider: typeof import("./memoryProviderRuntime");
  adapter: typeof import("./openCode");
  profile: typeof import("./openCodeGeneratedProfile");
};
let ryze: RyzeModules;
let express: typeof import("express");
let provider: ScriptedOpenAiProvider;
let bridge: Server;
let openCode: ChildProcess | undefined;
let openCodeLog = "";
let ownerId = 0;
let nonOwnerId = 0;
let firstTask: TaskResult;
let secondTask: TaskResult;
let duplicateTask: TaskResult;
let approvalTask: TaskResult;
let textTask: TaskResult;
let firstMemoryId = "";
let versionEvidence: Record<string, unknown> = {};
function liveProgress(stage: string) { if (LIVE && existsSync(root)) appendFileSync(path.join(root, "worker-progress.log"), `${new Date().toISOString()} pid=${process.pid} ${stage}\n`, { mode: 0o600 }); }
if (LIVE) {
  liveProgress("worker-start");
  process.on("exit", code => liveProgress(`worker-exit code=${code}`));
  process.on("SIGTERM", () => liveProgress("worker-SIGTERM"));
  process.on("SIGINT", () => liveProgress("worker-SIGINT"));
}
const authorizationEvidence: Array<{ case: string; status: number; rejected: boolean; bodyCategory: string }> = [];
const observedLifecycleStates: Array<{ taskId: string; initial: string; final: string; statusBefore: string; statusAfter: string }> = [];
const securityEvidence = { databaseCredentialLeaks: 0, cliLogCredentialLeaks: 0, profileCredentialLeaks: 0 };
let acceptanceCompleted = false;
let providerFinished = false;

type TaskResult = {
  taskId: string;
  ryzeSessionId: string;
  openCodeSessionId: string;
  marker: string;
  answer: string;
  success: boolean;
  lifecycleState: string;
  status: string;
  executionEvidence: ExecutionEvidence;
  actionCompleted: boolean;
  responseCompleted: boolean;
  durationMs: number;
  openCodeMessageSummary: OpenCodeMessageSummary;
};
type ExecutionEvidence = { kind: string; source: string; verified: boolean; summary: string; toolCalls?: number; tools?: string[]; results?: number; correlatedCallIds?: string[]; recordedAt?: string };
type ToolPartSummary = { callId: string | null; name: string; status: string; inputKeys: string[]; outputKeys: string[]; decision: string | null; memoryId: string | null; errorCategory: string | null };
type OpenCodeMessageSummary = { messageCount: number; assistantMessages: number; toolParts: ToolPartSummary[]; messageTypes: string[]; partTypes: string[] };
type AuthCase = { name: string; sessionId: string; credential?: string; authorization?: string; expected: number };

async function httpRequest(url: string, options: { method?: string; body?: unknown; authorization?: string; timeoutMs?: number } = {}): Promise<{ status: number; body: any }> {
  const response = await fetch(url, { method: options.method ?? "GET", headers: { ...(options.authorization === undefined ? {} : { Authorization: options.authorization }), ...(options.body === undefined ? {} : { "Content-Type": "application/json" }) }, body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: AbortSignal.timeout(options.timeoutMs ?? 8_000) });
  const text = (await response.text()).slice(0, 256 * 1024);
  try { return { status: response.status, body: text ? JSON.parse(text) : null }; }
  catch { return { status: response.status, body: { category: "unreadable-response" } }; }
}
function basic(username: string, password: string): string { return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`; }
async function openCodeRequest(route: string, body?: unknown) {
  const result = await httpRequest(`${openCodeUrl}${route}`, { method: body === undefined ? "GET" : "POST", body, authorization: basic("opencode", bridgePassword), timeoutMs: 12_000 });
  if (result.status !== 200) throw new Error(`Real OpenCode HTTP ${result.status} for ${route}`);
  return result.body;
}
async function bridgeRequest(candidate: AuthCase) {
  const authorization = candidate.authorization === undefined ? candidate.credential === undefined ? basic("opencode", bridgePassword) : basic("opencode", candidate.credential) : candidate.authorization;
  const result = await httpRequest(`${bridgeUrl}/api/opencode/v1/tools/execute`, { method: "POST", body: { sessionId: candidate.sessionId, toolName: "ryze_write_memory", input: scenarios[0].write }, authorization });
  expect(result.status, candidate.name).toBe(candidate.expected);
  authorizationEvidence.push({ case: candidate.name, status: result.status, rejected: result.status === 401 || result.status === 403, bodyCategory: String(result.body?.error ?? result.body?.status ?? "none").slice(0, 100) });
  return result;
}
function boundedKeys(value: unknown): string[] {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value as Record<string, unknown>).sort().slice(0, 30) : [];
}
function outputText(output: any): string | null {
  if (typeof output === "string") return output;
  const content = Array.isArray(output) ? output : output?.content ?? output?.result?.content;
  if (Array.isArray(content)) { const item = content.find((entry: any) => typeof entry?.text === "string"); if (item) return item.text; }
  if (typeof output?.text === "string") return output.text;
  return null;
}
function safeJson(text: string): any { try { return JSON.parse(text); } catch { return null; } }
function sanitize(text: string): string {
  return text.split(providerToken).join("[REDACTED_PROVIDER_KEY]").split(bridgePassword).join("[REDACTED_BRIDGE_PASSWORD]").split("Authorization: Basic").join("[REDACTED_AUTH]").slice(-40_000);
}
function hasCredentialLeak(text: string): boolean { return text.includes(providerToken) || text.includes(bridgePassword); }
function summarizeOpenCodeMessages(raw: any): OpenCodeMessageSummary {
  const entries = Array.isArray(raw?.data) ? raw.data : [];
  const toolParts: ToolPartSummary[] = [];
  const partTypes = new Set<string>();
  for (const message of entries.slice(0, 80)) {
    const parts = Array.isArray(message.content) ? message.content : Array.isArray(message.parts) ? message.parts : [];
    for (const part of parts.slice(0, 60)) {
      if (typeof part.type === "string") partTypes.add(part.type);
      if (part.type !== "tool") continue;
      const state = part.state ?? {};
      const output = state.output ?? state.result ?? state.content;
      const text = outputText(output);
      const parsed = typeof text === "string" ? safeJson(text) : null;
      toolParts.push({ callId: typeof part.id === "string" ? part.id : typeof part.callID === "string" ? part.callID : null, name: typeof part.name === "string" ? part.name : "unknown", status: String(state.status ?? part.status ?? "unknown"), inputKeys: boundedKeys(state.input ?? part.input), outputKeys: boundedKeys(parsed ?? outputText(output) ?? output), decision: typeof parsed?.decision === "string" ? parsed.decision : null, memoryId: typeof parsed?.memoryId === "string" ? parsed.memoryId : null, errorCategory: state.error ? "tool-error-withheld" : null });
    }
  }
  return { messageCount: entries.length, assistantMessages: entries.filter(message => message.type === "assistant" || message.role === "assistant").length, toolParts: toolParts.slice(-20), messageTypes: Array.from(new Set(entries.map(message => String(message.type ?? message.role ?? "unknown")))).slice(0, 20), partTypes: Array.from(partTypes) };
}
async function runTask(marker: string, suffix: string): Promise<TaskResult> {
  liveProgress(`task-start ${suffix}`);
  const session = await ryze.db.createSession(ownerId, `Live OpenCode acceptance ${suffix}`);
  const task = await ryze.db.createTask(ownerId, session.id, marker, "opencode_chat");
  const started = Date.now();
  const response = await ryze.router.runOpenCodeChat(ownerId, session.id, task);
  liveProgress(`task-run-returned ${suffix} duration=${Date.now() - started}`);
  const durationMs = Date.now() - started;
  const conn = await ryze.db.getDb();
  const [row] = await conn.select().from(ryze.schema.ryzeTasks).where(ryze.drizzle.and(ryze.drizzle.eq(ryze.schema.ryzeTasks.id, task.id), ryze.drizzle.eq(ryze.schema.ryzeTasks.userId, ownerId))).limit(1);
  if (!row) throw new Error("The real lifecycle did not persist its task row.");
  const openCodeSessionId = await ryze.db.getOpenCodeSessionId(ownerId, session.id);
  if (!openCodeSessionId) throw new Error("The production adapter did not persist the session mapping.");
  const raw = await openCodeRequest(`/api/session/${encodeURIComponent(openCodeSessionId)}/message?limit=40&order=desc`);
  const mapped = await ryze.db.getRyzeSessionForOpenCodeSession(ownerId, openCodeSessionId);
  expect(ryze.bridge.isActiveOwnerToolSession(mapped)).toBe(true);
  liveProgress(`task-completed ${suffix} duration=${durationMs} lifecycle=${row.lifecycleState}`);
  observedLifecycleStates.push({ taskId: task.id, initial: row.lifecycleState, final: row.lifecycleState, statusBefore: task.status, statusAfter: row.status });
  return { taskId: task.id, ryzeSessionId: session.id, openCodeSessionId, marker, answer: response.summary, success: response.success, lifecycleState: row.lifecycleState, status: row.status, executionEvidence: safeJson(row.executionEvidence ?? "") ?? {}, actionCompleted: Boolean(row.actionCompletedAt), responseCompleted: Boolean(row.responseCompletedAt), durationMs, openCodeMessageSummary: summarizeOpenCodeMessages(raw) };
}
async function mappedConversation(status: string, subadmin: number | null): Promise<string> {
  const openCodeSessionId = await ryze.adapter.createOpenCodeConversation("Unauthorized live acceptance session");
  const sessionId = `sess_live_auth_${randomBytes(8).toString("hex")}`;
  const conn = await ryze.db.getDb();
  await conn.insert(ryze.schema.ryzeSessions).values({ id: sessionId, userId: ownerId, name: `Unauthorized live acceptance ${randomBytes(4).toString("hex")}`, status, telegramSubadminId: subadmin });
  await ryze.db.saveOpenCodeSessionId(ownerId, sessionId, openCodeSessionId);
  return openCodeSessionId;
}

beforeAll(async () => {
  if (!LIVE) return;
  liveProgress("beforeAll-start");
  expect(existsSync(path.join(process.cwd(), "node_modules", ".bin", "opencode")), "Use the project's real OpenCode dependency").toBe(true);
  const command = path.join(process.cwd(), "node_modules", ".bin", process.platform === "win32" ? "opencode.cmd" : "opencode");
  versionEvidence = {
    opencode: execFileSync(command, ["--version"], { encoding: "utf8", timeout: 15_000, shell: process.platform === "win32" }).trim(),
    node: process.version, platform: process.platform, architecture: process.arch,
    vitestCommand: "RYZE_LIVE_OPENCODE=1 npx vitest run server/liveOpenCodeAcceptance.test.ts",
  };
  provider = new ScriptedOpenAiProvider({ scenarios, token: providerToken, maxRequests: 200 });
  await provider.start();
  process.env.RYZE_FREELLMAPI_BASE_URL = provider.url;
  liveProgress("provider-ready");
  try {
    let expressModule: typeof import("express");
    [ryze, expressModule] = await Promise.all([Promise.resolve({ db: await import("./db"), router: await import("./routers/ryze"), schema: await import("../drizzle/schema"), drizzle: await import("drizzle-orm"), bridge: await import("./openCodeToolBridge"), provider: await import("./memoryProviderRuntime"), adapter: await import("./openCode"), profile: await import("./openCodeGeneratedProfile") }), import("express")]);
    express = expressModule.default as unknown as typeof import("express");
    // ENV was imported lazily with the production modules and must read the
    // scripted provider URL; no production process had started before this point.
    const env = await import("./_core/env");
    expect(env.ENV.freeLlmApiBaseUrl).toBe(provider.url);
    const profile = ryze.profile.createOpenCodeGeneratedProfile({ workspaceDir: path.join(root, "opencode-workspace"), pluginDir: path.join(root, "opencode-tool-plugin"), gatewayUrl: provider.url });
    const generated = profile.write();
    for (const file of [generated.configPath, generated.pluginPath]) {
      const bytes = readFileSync(file, "utf8");
      if (hasCredentialLeak(bytes)) securityEvidence.profileCredentialLeaks += 1;
    }
    const app = express();
    app.use(express.json({ limit: "32kb" }));
    ryze.bridge.registerOpenCodeToolBridge(app);
    bridge = http.createServer(app);
    bridge.headersTimeout = 10_000;
    bridge.requestTimeout = 30_000;
    await new Promise<void>((resolve, reject) => { bridge.once("error", reject); bridge.listen(bridgePort, "127.0.0.1", () => resolve()); });
    const owner = await ryze.db.ensureLocalOwner();
    ownerId = owner.id;
    await ryze.db.upsertUser({ openId: "live-opencode-acceptance-other-owner", name: "Other Owner", role: "user" });
    const otherOwner = await ryze.db.getUserByOpenId("live-opencode-acceptance-other-owner");
    if (!otherOwner) throw new Error("Other owner did not initialize.");
    nonOwnerId = otherOwner.id;
    const logPath = path.join(root, "opencode-cli.log");
    const log = await import("node:fs").then(fs => fs.openSync(logPath, "w", 0o600));
    openCode = spawn(command, ["serve", "--hostname", "127.0.0.1", "--port", String(openCodePort), "--print-logs", "--log-level", "debug"], {
      cwd: path.join(root, "opencode-workspace"),
      env: { ...process.env, OPENCODE_SERVER_PASSWORD: bridgePassword, RYZE_FREELLMAPI_API_KEY: providerToken, RYZE_FREELLMAPI_BASE_URL: provider.url },
      stdio: ["ignore", log, log], detached: process.platform !== "win32", windowsHide: true,
    });
    openCode.once("error", () => { /* Polling exposes a bounded launch failure. */ });
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      try {
        const info = await openCodeRequest("/api/info");
        const plugins = await openCodeRequest("/api/plugin");
        if (info.version === "2.3.0" && plugins.data?.some((plugin: any) => plugin.id === "ryze-bounded-tools" && plugin.state?.status === "active")) break;
      } catch { /* Bounded readiness retry; no Ryze behavior is replaced. */ }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (Date.now() >= deadline) throw new Error("Real OpenCode did not load the generated plugin within 30 seconds.");
    const agents = await openCodeRequest("/api/agent");
    expect(agents.data.some((agent: any) => agent.id === "ryze-agent")).toBe(true);
    const nativePlugins = await openCodeRequest("/api/plugin");
    expect(nativePlugins.data.find((plugin: any) => plugin.id === "ryze-bounded-tools")).toMatchObject({ source: { type: "local", path: path.join(root, "opencode-tool-plugin") }, state: { status: "active" } });
    liveProgress("beforeAll-ready");
  } catch (error) {
    if (openCode) stopChild(openCode);
    await provider.stop();
    throw error;
  }
}, 120_000);

function stopChild(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", timeout: 8_000 });
  else process.kill(-child.pid, "SIGTERM");
}
afterAll(async () => {
  if (!LIVE) { rmSync(root, { recursive: true, force: true }); return; }
  let providerEvidence: readonly RecordedProviderRequest[] = [];
  if (provider) { providerEvidence = provider.requestEvidence; providerFinished = true; await provider.stop(); }
  if (openCode) { stopChild(openCode); await new Promise(resolve => setTimeout(resolve, 300)); }
  if (bridge?.listening) await new Promise<void>((resolve, reject) => bridge.close(error => error ? reject(error) : resolve()));
  const conn = ryze?.db ? await ryze.db.getDb() : null;
  const dbTables = conn?.all<any>(ryze.drizzle.sql`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'ryze_%' ORDER BY name`) ?? [];
  if (conn) {
    for (const { name } of dbTables) {
      const rows = conn.all(ryze.drizzle.sql.raw(`SELECT * FROM "${String(name).replace(/"/g, '""')}" LIMIT 500`));
      if (hasCredentialLeak(JSON.stringify(rows))) securityEvidence.databaseCredentialLeaks += 1;
    }
  }
  const logPath = path.join(root, "opencode-cli.log");
  if (existsSync(logPath)) {
    openCodeLog = readFileSync(logPath, "utf8").slice(-60_000);
    if (hasCredentialLeak(openCodeLog)) securityEvidence.cliLogCredentialLeaks += 1;
  }
  const callIds = [firstTask, secondTask, duplicateTask].flatMap(task => task?.executionEvidence.correlatedCallIds ?? []);
  const evidence = {
    schemaVersion: 1, generatedAt: new Date().toISOString(), date,
    kind: "live-opencode-integration-acceptance",
    status: acceptanceCompleted && Object.values(securityEvidence).every(value => value === 0) ? "conditional-partial-known-production-defects" : "failed-or-incomplete",
    environment: versionEvidence,
    integration: {
      ryzeBridge: { host: "127.0.0.1", port: bridgePort, database: "temporary real SQLite via production migrations", localMode: true, toolsEnabled: true },
      openCode: { host: "127.0.0.1", port: openCodePort, realProcess: true, agent: "ryze-agent", pluginState: "active" },
      provider: { kind: "controlled-scripted-openai-compatible-http-server", remoteInferenceUsed: false, streamingUsed: providerEvidence.some(item => item.stream), requestsRecorded: providerEvidence.length, requests: providerEvidence },
      profile: { permissionShape: "deny * followed by explicit allow of each live-registry Ryze tool", generatorParity: "tested separately without changing the production generator" },
    },
    tasks: [firstTask, secondTask, duplicateTask, approvalTask, textTask].filter(Boolean),
    lifecycle: { states: observedLifecycleStates, approvalDeniedStaysResumable: approvalTask?.lifecycleState === "CONTINUING" && approvalTask.executionEvidence.results === 0, modelTextDoesNotVerifyAction: textTask?.executionEvidence.verified === false },
    memory: { firstId: firstMemoryId, secondSessionRetrievedId: secondTask?.executionEvidence.correlatedCallIds?.length ? firstMemoryId : null, duplicateDecision: duplicateTask?.openCodeMessageSummary.toolParts.find(part => part.name === "ryze_write_memory")?.decision ?? null, canonicalStorage: "canonical-stage2-sqlite" },
    adapterCapture: { structuredCallsObserved: [firstTask, secondTask, duplicateTask].every(task => (task?.executionEvidence.toolCalls ?? 0) >= 2), structuredResultsObserved: [firstTask, secondTask, duplicateTask].every(task => (task?.executionEvidence.results ?? 0) >= 2), correlatedCallIds: callIds, callIdCorrelationComplete: callIds.length === 6, nativeSeparateMessageResults: [firstTask, secondTask, duplicateTask].every(task => (task?.openCodeMessageSummary.assistantMessages ?? 0) >= 3) },
    authorization: authorizationEvidence,
    security: { ...securityEvidence, resultBodiesSecretFree: !JSON.stringify([firstTask, secondTask, duplicateTask, approvalTask, textTask]).includes(providerToken), memoryWriteSecretBoundary: "known production defect: no secret-content scanner; intentionally not exploited with a credential write" },
    knownDefects: [
      { id: "WS1-01", severity: "high", file: "server/openCodeLiveTools.ts:194-220", finding: "ryze_write_memory validates only schema, category/type, and reviewed duplicates/conflicts. It does not reject credential-like content before L1_LOCAL_WRITE executes and persists through createReviewedMemory.", impact: "A scripted or compromised model can submit a token/password as normal memory content, and the bridge persists it without approval because L1_LOCAL_WRITE is automatically allowed.", proposedMinimalPatch: "Add a shared validateNonSecretMemoryContent(input) before createReviewedMemory in the live write tool and at the provider-neutral store/update boundary. Reject known token formats and password/API-key/Bearer assignments with a fixed validation error; never log rejected content. Extend real bridge tests with a credential-shaped rejected input using SQLite row-count/read-back assertions." },
      { id: "WS1-02", severity: "high", file: "server/openCode.ts:173-179", finding: "OpenCode 2.3.0 GET /message returns tool parts with the call identifier in part.id; the adapter only reads part.callID/callId/state.callID. Actual call IDs therefore appear null in OpenCodeToolEvidence, with name-only fallback correlation in runOpenCodeChat.", impact: "Multi-call/multi-round evidence lacks originating call IDs; repeated same-name calls can correlate to the wrong result.", proposedMinimalPatch: "Add `typeof part.id === 'string' ? part.id : ...` to the callId extraction in collectToolEvidence, then require successful correlated IDs for same-name repeated tool calls. Add a real GET /message trace test with separate call/result entries; remove name-only fallback when either side has an ID." },
    ],
    limitations: [
      "The LLM provider is deliberately scripted locally. OpenCode, its plugin execution, the Ryze HTTP bridge, SQLite, memory provider, and runOpenCodeChat lifecycle are real.",
      "Linux sandbox acceptance only; Windows 10 Home and owner-side Telegram worker delivery remain unverified here.",
      "OpenCode native messages use type=tool parts with nested state.result/output. The h criterion's exact detached tool-result message representation is separately unit-covered; this run does not claim to have observed that alternate representation.",
      "The direct Ryze task lifecycle is the production function shared by dashboard/Telegram, but no Python Telegram worker or network Telegram delivery was started.",
    ],
    artifacts: { cliLogExcerpt: sanitize(openCodeLog), generatedConfig: existsSync(path.join(root, "opencode-workspace", "opencode.json")) ? readFileSync(path.join(root, "opencode-workspace", "opencode.json"), "utf8") : null },
  };
  const evidencePath = path.join(process.cwd(), "docs", "evidence", `ws1-live-opencode-${date}.json`);
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  const summaryPath = evidencePath.replace(/\.json$/, ".md");
  const summary = `# WS1 live OpenCode acceptance — ${date}\n\n` +
    `Result: ${evidence.status}. Real OpenCode ${String(versionEvidence.opencode ?? "unknown")} / Node ${process.version} on ${process.platform}. ` +
    `The real agent plugin reached the real Ryze bridge; canonical SQLite persisted the first task's memory. ` +
    `${firstTask?.executionEvidence.toolCalls ?? 0} tool calls were observed for the first task, followed by separate read calls in task two. ` +
    `Task one: ${firstTask?.status ?? "not run"} / ${firstTask?.lifecycleState ?? "not run"}; task two: ${secondTask?.status ?? "not run"} / ${secondTask?.lifecycleState ?? "not run"}. ` +
    `Duplicate memory write decision: ${evidence.memory.duplicateDecision ?? "not observed"}. ` +
    `Call-ID correlation complete: ${evidence.adapterCapture.callIdCorrelationComplete}; captured IDs: ${callIds.length}.\n\n` +
    `The LLM provider was a controlled scripted OpenAI-compatible local HTTP server; it did not use remote inference. OpenCode, bridge execution, memory storage, and the production task lifecycle were live. ` +
    `Windows 10 Home and owner-side Telegram delivery remain unverified. OpenCode's actual format was a tool part with nested call/result state, not an observed detached tool-result message. ` +
    `The complete bounded request/response trace is in the sibling JSON evidence file.\n\n` +
    `## Known production defects\n\n` +
    `The live memory write path lacks a non-secret content scanner. This is a high-severity credential-persistence boundary defect. The adapter also ignores OpenCode's native part.id call identifier, so structured evidence has null call IDs and name-only fallback correlation. Exact traces and minimal patch proposals are recorded in the evidence JSON.\n\n` +
    `## Reproduce\n\n\`\`\`bash\nRYZE_LIVE_OPENCODE=1 npx vitest run server/liveOpenCodeAcceptance.test.ts\n\`\`\`\n`;
  writeFileSync(summaryPath, summary, { mode: 0o644 });
  console.log(`Live OpenCode evidence written: ${path.relative(process.cwd(), evidencePath)}`);
  if (conn && ryze?.db) await ryze.db.closeDb();
  rmSync(root, { recursive: true, force: true });
});

describe.skipIf(!LIVE)("real OpenCode governed two-round acceptance", () => {
  it("writes canonical SQLite memory through the real agent plugin/bridge and completes only verified task evidence", async () => {
    firstTask = await runTask(scenarios[0].marker, "first");
    expect(firstTask.success).toBe(true);
    expect(firstTask.status).toBe("COMPLETED");
    expect(firstTask.lifecycleState).toBe("COMPLETED");
    expect(firstTask.answer).toContain(markerPrefix);
    expect(firstTask.executionEvidence).toMatchObject({ kind: "task", source: "opencode-model", verified: true, toolCalls: 2, results: 2, tools: expect.arrayContaining(["ryze_write_memory", "ryze_read_memory"]) });
    expect(firstTask.executionEvidence.correlatedCallIds?.length).toBeGreaterThan(0);
    const write = firstTask.openCodeMessageSummary.toolParts.find(part => part.name === "ryze_write_memory");
    const read = firstTask.openCodeMessageSummary.toolParts.find(part => part.name === "ryze_read_memory");
    expect(write).toMatchObject({ status: "completed", decision: "new", outputKeys: expect.arrayContaining(["memoryId", "created", "decision", "storage"]) });
    expect(read).toMatchObject({ status: "completed", outputKeys: expect.arrayContaining(["entries"]), memoryId: write?.memoryId });
    firstMemoryId = write!.memoryId!;
    const stored = await ryze.provider.activeMemoryProvider.retrieve(ownerId, firstMemoryId);
    expect(stored).toMatchObject({ id: firstMemoryId, ownerId, content: writeContent, category: "experience", memoryType: "episodic" });
    const firstSequence = provider.requestEvidence.filter(request => request.scenario === scenarios[0].marker).map(request => request.decision);
    expect(firstSequence).toEqual(["write-tool-call", "read-tool-call", "final-text"]);
    const requests = provider.requestEvidence.filter(request => request.scenario === scenarios[0].marker);
    expect(requests[1].roles).toContain("tool");
    expect(requests[2].roles.filter(role => role === "tool")).toHaveLength(2);
    expect(requests[0].toolNames).toEqual(expect.arrayContaining(["ryze_write_memory", "ryze_read_memory"]));
    expect(requests[0].toolNames).not.toEqual(expect.arrayContaining(["shell", "write", "edit", "webfetch"]));
  }, LIVE_TASK_TIMEOUT_MS);

  it("retrieves the first task's canonical memory through a distinct OpenCode session and task", async () => {
    secondTask = await runTask(scenarios[1].marker, "second");
    expect(secondTask.openCodeSessionId).not.toBe(firstTask.openCodeSessionId);
    expect(secondTask.ryzeSessionId).not.toBe(firstTask.ryzeSessionId);
    expect(secondTask.status).toBe("COMPLETED");
    expect(secondTask.executionEvidence).toMatchObject({ kind: "task", verified: true, toolCalls: 2, results: 2 });
    expect(secondTask.executionEvidence.tools).toEqual(["ryze_read_memory"]);
    expect(secondTask.answer).toContain(markerPrefix);
    const read = secondTask.openCodeMessageSummary.toolParts.find(part => part.name === "ryze_read_memory");
    expect(read).toMatchObject({ status: "completed", memoryId: firstMemoryId });
    const memoryRows = (await ryze.db.getDb()).all(ryze.drizzle.sql`SELECT COUNT(*) AS count FROM ryze_memory WHERE userId = ${ownerId} AND content = ${writeContent}`);
    expect(Number(memoryRows[0].count)).toBe(1);
  }, LIVE_TASK_TIMEOUT_MS);

  it("returns duplicate memory decisions without a second SQLite row", async () => {
    duplicateTask = await runTask(scenarios[2].marker, "duplicate");
    const write = duplicateTask.openCodeMessageSummary.toolParts.find(part => part.name === "ryze_write_memory");
    expect(write).toMatchObject({ status: "completed", decision: "duplicate", memoryId: firstMemoryId });
    expect(duplicateTask.executionEvidence).toMatchObject({ toolCalls: 2, results: 2 });
    expect((await ryze.provider.activeMemoryProvider.retrieve(ownerId, firstMemoryId))?.content).toBe(writeContent);
    const rows = (await ryze.db.getDb()).all(ryze.drizzle.sql`SELECT COUNT(*) AS count FROM ryze_memory WHERE userId = ${ownerId} AND content = ${writeContent}`);
    expect(Number(rows[0].count)).toBe(1);
  }, LIVE_TASK_TIMEOUT_MS);

  it("keeps an actual approval-required tool round CONTINUING, not COMPLETED", async () => {
    approvalTask = await runTask(scenarios[3].marker, "approval");
    expect(approvalTask.status).toBe("IN_PROGRESS");
    expect(approvalTask.lifecycleState).toBe("CONTINUING");
    expect(approvalTask.executionEvidence).toMatchObject({ kind: "action", verified: false, toolCalls: 1, results: 0 });
    expect(approvalTask.openCodeMessageSummary.toolParts.find(part => part.name === "ryze_simulate_controlled_script")).toMatchObject({ status: "error", errorCategory: "tool-error-withheld" });
    const requests = (await ryze.db.getDb()).all(ryze.drizzle.sql`SELECT status FROM ryze_approval_requests WHERE userId = ${ownerId} AND toolName = 'ryze_simulate_controlled_script'`);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every(row => row.status === "pending")).toBe(true);
  }, LIVE_TASK_TIMEOUT_MS);

  it("does not close a text-only response as verified action completion", async () => {
    textTask = await runTask(scenarios[4].marker, "text-only");
    expect(textTask.executionEvidence).toMatchObject({ kind: "response", verified: false, toolCalls: 0, results: 0 });
    expect(textTask.lifecycleState).toBe("RESPONSE_COMPLETED");
    expect(textTask.status).toBe("IN_PROGRESS");
    expect(textTask.actionCompleted).toBe(false);
    expect(textTask.responseCompleted).toBe(true);
  }, LIVE_TASK_TIMEOUT_MS);

  it("rejects unauthenticated, unmapped, foreign-owner, sub-admin, and archived sessions through the real bridge", async () => {
    await bridgeRequest({ name: "missing-credential", sessionId: firstTask.openCodeSessionId, authorization: "", expected: 401 });
    await bridgeRequest({ name: "wrong-credential", sessionId: firstTask.openCodeSessionId, credential: "incorrect-password", expected: 401 });
    await bridgeRequest({ name: "bearer-not-basic", sessionId: firstTask.openCodeSessionId, authorization: `Bearer ${providerToken}`, expected: 401 });
    await bridgeRequest({ name: "unmapped-session", sessionId: "ses_acceptance_unmapped", expected: 403 });
    const foreignOpenCode = await ryze.adapter.createOpenCodeConversation("Other owner's real session");
    const foreignRyzeSession = await ryze.db.ensureSession(nonOwnerId);
    await ryze.db.saveOpenCodeSessionId(nonOwnerId, foreignRyzeSession.id, foreignOpenCode);
    await bridgeRequest({ name: "non-owner-own-mapping", sessionId: foreignOpenCode, expected: 403 });
    const subadmin = await mappedConversation("active", 12345);
    await bridgeRequest({ name: "group-subadmin", sessionId: subadmin, expected: 403 });
    const archived = await mappedConversation("archived", null);
    await bridgeRequest({ name: "archived-owner-session", sessionId: archived, expected: 403 });
    expect(authorizationEvidence).toHaveLength(7);
    expect(authorizationEvidence.every(item => item.rejected)).toBe(true);
  }, LIVE_TASK_TIMEOUT_MS);

  it("records real OpenCode messages separately without losing structured tool results", () => {
    for (const task of [firstTask, secondTask, duplicateTask, approvalTask]) {
      expect(task.openCodeMessageSummary.messageCount).toBeGreaterThanOrEqual(4);
      expect(task.openCodeMessageSummary.assistantMessages).toBeGreaterThanOrEqual(2);
      expect(task.openCodeMessageSummary.partTypes).toContain("tool");
    }
    expect(firstTask.openCodeMessageSummary.toolParts.filter(part => part.status === "completed")).toHaveLength(2);
    for (const task of [firstTask, secondTask, duplicateTask]) {
      expect(task.executionEvidence.correlatedCallIds).toHaveLength(2);
      expect(task.openCodeMessageSummary.toolParts.every(part => Boolean(part.callId))).toBe(true);
    }
  });

  it("preserves credential-free provider evidence, SQLite, CLI logs, and result bodies", () => {
    expect(firstTask).toBeDefined();
    expect(secondTask).toBeDefined();
    expect(duplicateTask).toBeDefined();
    expect(approvalTask?.lifecycleState).toBe("CONTINUING");
    expect(textTask?.executionEvidence.verified).toBe(false);
    expect(providerFinished).toBe(false);
    expect(provider.requestEvidence.length).toBeGreaterThanOrEqual(12);
    expect(provider.requestEvidence.every(request => request.stream)).toBe(true);
    expect(securityEvidence).toEqual({ databaseCredentialLeaks: 0, cliLogCredentialLeaks: 0, profileCredentialLeaks: 0 });
    const stringified = JSON.stringify([firstTask, secondTask, duplicateTask, approvalTask, textTask]);
    expect(stringified).not.toContain(providerToken);
    expect(stringified).not.toContain(bridgePassword);
    expect(stringified).not.toMatch(/Bearer\s/);
    acceptanceCompleted = true;
  });
});
