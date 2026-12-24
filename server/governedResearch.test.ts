import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import express from "express";

const dataRoot = mkdtempSyncSafe("ryze-research-");
function mkdtempSyncSafe(prefix: string) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "research-owner");
vi.stubEnv("RYZE_OPENCODE_SERVER_PASSWORD", "research-bridge-password");
vi.stubEnv("RYZE_FREELLMAPI_BASE_URL", "http://127.0.0.1:9");
vi.stubEnv("RYZE_FREELLMAPI_API_KEY", "synthetic-model-key");

const broker = await import("./governedEgressBroker");
const runs = await import("./governedResearchRuns");
const sandboxed = await import("./governedSandboxedResearch");
const sandboxBoundary = await import("./sandboxBoundary");
const hostSandboxProvider = await sandboxBoundary.getVerifiedSandboxProvider();
const hasVerifiedSandbox = Boolean(hostSandboxProvider);
const hasVerifiedLinuxSandbox = process.platform === "linux" && hasVerifiedSandbox;
const profile = await import("./researchOpenCodeProfile");
const db = await import("./db");
const bridgeModule = await import("./openCodeToolBridge");
const integration = await import("./openCodeToolIntegration");

const basePolicy = { allowlist: ["https://example.com"], maxRequests: 32, maxResponseBytes: 1024, maxTotalBytes: 4096, timeoutMs: 2000, maxConcurrent: 2 };

async function waitFor(predicate: () => boolean, ms = 4000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error("condition not met in time");
}

describe("research egress broker", () => {
  it("serves only allowlisted HTTPS GET origins without credentials, redirects or fragments", async () => {
    const dir = path.join(dataRoot, "broker-1");
    const calls: string[] = [];
    const fakeFetch = vi.fn(async (url: string) => { calls.push(url); return new Response("hello world", { status: 200, headers: { "content-type": "text/plain" } }); });
    const b = broker.createResearchEgressBroker({ directory: dir, policy: basePolicy, fetchImpl: fakeFetch as never, pollMs: 10 });
    const send = (id: string, body: unknown) => fs.writeFileSync(path.join(dir, "requests", `${id}.json`), JSON.stringify(body));
    send("a".repeat(16), { requestId: "a".repeat(16), method: "GET", url: "https://example.com/page" });
    send("b".repeat(16), { requestId: "b".repeat(16), method: "GET", url: "http://example.com/insecure" });
    send("c".repeat(16), { requestId: "c".repeat(16), method: "GET", url: "https://user:pw@example.com/" });
    send("d".repeat(16), { requestId: "d".repeat(16), method: "GET", url: "https://example.com/#frag" });
    send("e".repeat(16), { requestId: "e".repeat(16), method: "POST", url: "https://example.com/" });
    send("f".repeat(16), { requestId: "f".repeat(16), method: "GET", url: "https://evil.test/" });
    const read = (id: string) => JSON.parse(fs.readFileSync(path.join(dir, "responses", `${id}.json`), "utf8"));
    await waitFor(() => ["a", "b", "c", "d", "e", "f"].every(letter => fs.existsSync(path.join(dir, "responses", `${letter.repeat(16)}.json`))));
    await b.stop();
    expect(read("a".repeat(16))).toMatchObject({ status: "ok", httpStatus: 200, bodyBase64: Buffer.from("hello world").toString("base64") });
    expect(read("b".repeat(16))).toMatchObject({ status: "denied", error: "https-required" });
    expect(read("c".repeat(16))).toMatchObject({ status: "denied", error: "url-credentials-rejected" });
    expect(read("d".repeat(16))).toMatchObject({ status: "denied", error: "url-fragment-rejected" });
    expect(read("e".repeat(16))).toMatchObject({ status: "denied", error: "method-not-allowed" });
    expect(read("f".repeat(16))).toMatchObject({ status: "denied", error: "origin-not-allowlisted" });
    expect(calls.map(String)).toEqual(["https://example.com/page"]);
    const summary = b.summary();
    expect(summary).toMatchObject({ requestsSeen: 3, served: 1, denied: 5 });
  });

  it("does not follow redirects off the allowlisted origin", async () => {
    const dir = path.join(dataRoot, "broker-2");
    const calls: string[] = [];
    const fakeFetch = vi.fn(async (url: string) => { calls.push(url); return new Response(null, { status: 302, headers: { location: "https://evil.test/steal" } }); });
    const b = broker.createResearchEgressBroker({ directory: dir, policy: basePolicy, fetchImpl: fakeFetch as never, pollMs: 10 });
    fs.writeFileSync(path.join(dir, "requests", `${"1".repeat(16)}.json`), JSON.stringify({ requestId: "1".repeat(16), method: "GET", url: "https://example.com/redirect" }));
    await waitFor(() => fs.existsSync(path.join(dir, "responses", `${"1".repeat(16)}.json`)));
    await b.stop();
    expect(calls.map(String)).toEqual(["https://example.com/redirect"]);
    const response = JSON.parse(fs.readFileSync(path.join(dir, "responses", `${"1".repeat(16)}.json`), "utf8"));
    expect(response).toMatchObject({ status: "denied", error: "redirect-not-followed" });
  });

  it("enforces request, byte and idempotency budgets", async () => {
    const dir = path.join(dataRoot, "broker-3");
    let calls = 0;
    const fakeFetch = vi.fn(async () => { calls += 1; return new Response("x".repeat(2000), { status: 200, headers: { "content-type": "text/plain" } }); });
    const policy = { ...basePolicy, maxRequests: 10, maxTotalBytes: 3000, maxResponseBytes: 1500 };
    const b = broker.createResearchEgressBroker({ directory: dir, policy, fetchImpl: fakeFetch as never, pollMs: 10 });
    const send = (id: string, url: string) => fs.writeFileSync(path.join(dir, "requests", `${id}.json`), JSON.stringify({ requestId: id, method: "GET", url }));
    const ids = ["2".repeat(16), "3".repeat(16), "4".repeat(16), "5".repeat(16)];
    send(ids[0], "https://example.com/one");
    await waitFor(() => fs.existsSync(path.join(dir, "responses", `${ids[0]}.json`)));
    send(ids[1], "https://example.com/two");
    await waitFor(() => fs.existsSync(path.join(dir, "responses", `${ids[1]}.json`)));
    // Replaying the exact same request file is idempotent: no new network call.
    const before = calls;
    send(ids[1], "https://example.com/two");
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(calls).toBe(before);
    // Same id with a different body is a conflict, never a second fetch.
    send(ids[1], "https://example.com/three");
    await waitFor(() => fs.readFileSync(path.join(dir, "responses", `${ids[1]}.json`), "utf8").includes("request-id-conflict"));
    send(ids[2], "https://example.com/four");
    await waitFor(() => fs.existsSync(path.join(dir, "responses", `${ids[2]}.json`)));
    send(ids[3], "https://example.com/five");
    await waitFor(() => fs.existsSync(path.join(dir, "responses", `${ids[3]}.json`)));
    await b.stop();
    const read = (id: string) => JSON.parse(fs.readFileSync(path.join(dir, "responses", `${id}.json`), "utf8"));
    expect(read(ids[0])).toMatchObject({ status: "ok", truncated: true });
    expect(read(ids[0])).toMatchObject({ status: "ok" });
    // The conflict denial replaced the id's earlier response file.
    expect(read(ids[1]).error).toBe("request-id-conflict");
    expect(read(ids[2]).error).toMatch(/byte-budget-exhausted/);
    expect(read(ids[3]).error).toMatch(/byte-budget-exhausted/);
    expect(fakeFetch).toHaveBeenCalledTimes(2);
  });

  it("enforces the request-count budget", async () => {
    const dir = path.join(dataRoot, "broker-4");
    const fakeFetch = vi.fn(async () => new Response("x", { status: 200, headers: { "content-type": "text/plain" } }));
    const b = broker.createResearchEgressBroker({ directory: dir, policy: { ...basePolicy, maxRequests: 1 }, fetchImpl: fakeFetch as never, pollMs: 10 });
    const send = (id: string) => fs.writeFileSync(path.join(dir, "requests", `${id}.json`), JSON.stringify({ requestId: id, method: "GET", url: "https://example.com/" }));
    send("6".repeat(16)); send("7".repeat(16));
    const read = (id: string) => JSON.parse(fs.readFileSync(path.join(dir, "responses", `${id}.json`), "utf8"));
    await waitFor(() => fs.existsSync(path.join(dir, "responses", `${"6".repeat(16)}.json`)) && fs.existsSync(path.join(dir, "responses", `${"7".repeat(16)}.json`)));
    await b.stop();
    expect([read("6".repeat(16)), read("7".repeat(16))].filter(r => r.error === "request-budget-exhausted")).toHaveLength(1);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  it("reserves aggregate response bytes across concurrent broker requests", async () => {
    const dir = path.join(dataRoot, "broker-concurrent-budget");
    const fakeFetch = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 40));
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(Buffer.alloc(80, 0x61)));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/plain" } });
    });
    const b = broker.createResearchEgressBroker({
      directory: dir,
      policy: { ...basePolicy, maxConcurrent: 2, maxResponseBytes: 80, maxTotalBytes: 100 },
      fetchImpl: fakeFetch as never,
      pollMs: 5,
    });
    const ids = ["a".repeat(16), "b".repeat(16)];
    for (const id of ids) {
      fs.writeFileSync(path.join(dir, "requests", id + ".json"), JSON.stringify({ requestId: id, method: "GET", url: "https://example.com/" + id }));
    }
    const responseFiles = ids.map(id => path.join(dir, "responses", id + ".json"));
    await waitFor(() => responseFiles.every(file => fs.existsSync(file)));
    const summary = await b.stop();
    const lengths = responseFiles.map(file => Buffer.from(JSON.parse(fs.readFileSync(file, "utf8")).bodyBase64, "base64").length).sort((a, b) => a - b);
    expect(lengths).toEqual([20, 80]);
    expect(summary.totalBytes).toBe(100);
  });

  it("never exceeds the configured in-flight request concurrency", async () => {
    const dir = path.join(dataRoot, "broker-concurrency");
    let active = 0;
    let maximumActive = 0;
    const fakeFetch = vi.fn(async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise(resolve => setTimeout(resolve, 35));
      active -= 1;
      return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
    });
    const b = broker.createResearchEgressBroker({ directory: dir, policy: { ...basePolicy, maxConcurrent: 1 }, fetchImpl: fakeFetch as never, pollMs: 5 });
    const ids = ["c".repeat(16), "d".repeat(16), "e".repeat(16)];
    for (const id of ids) {
      fs.writeFileSync(path.join(dir, "requests", id + ".json"), JSON.stringify({ requestId: id, method: "GET", url: "https://example.com/" + id }));
    }
    await waitFor(() => ids.every(id => fs.existsSync(path.join(dir, "responses", id + ".json"))));
    await b.stop();
    expect(maximumActive).toBe(1);
    expect(fakeFetch).toHaveBeenCalledTimes(3);
  });

  it("cancels a streaming response as soon as its bounded response budget is full", async () => {
    const dir = path.join(dataRoot, "broker-stream-limit");
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(Buffer.alloc(1024, 0x62))); },
      cancel() { cancelled = true; },
    });
    const fakeFetch = vi.fn(async () => new Response(stream, { status: 200, headers: { "content-type": "text/plain" } }));
    const b = broker.createResearchEgressBroker({ directory: dir, policy: { ...basePolicy, maxResponseBytes: 8, maxTotalBytes: 8 }, fetchImpl: fakeFetch as never, pollMs: 5 });
    const id = "f".repeat(16);
    fs.writeFileSync(path.join(dir, "requests", id + ".json"), JSON.stringify({ requestId: id, method: "GET", url: "https://example.com/large" }));
    const file = path.join(dir, "responses", id + ".json");
    await waitFor(() => fs.existsSync(file));
    const response = JSON.parse(fs.readFileSync(file, "utf8"));
    await b.stop();
    expect(Buffer.from(response.bodyBase64, "base64")).toHaveLength(8);
    expect(response.truncated).toBe(true);
    expect(cancelled).toBe(true);
  });

  it("includes concurrency and canonical allowlist order in the egress policy digest", () => {
    const digest = broker.egressPolicyDigest(basePolicy);
    expect(broker.egressPolicyDigest({ ...basePolicy, maxConcurrent: basePolicy.maxConcurrent + 1 })).not.toBe(digest);
    expect(broker.egressPolicyDigest({ ...basePolicy, allowlist: [...basePolicy.allowlist].reverse() })).toBe(digest);
  });

  it("rejects private, link-local, reserved and non-global IP addresses for broker destinations", () => {
    const rejected = [
      "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254",
      "172.16.0.1", "192.168.1.1", "192.0.2.1", "198.18.0.1", "198.51.100.1",
      "203.0.113.1", "224.0.0.1", "240.0.0.1", "::", "::1", "::ffff:127.0.0.1",
      "fc00::1", "fe80::1", "ff02::1", "2001:db8::1", "2001:0000::1", "2001:2::1", "2001:10::1", "2001:20::1", "2002::1", "3ffe::1", "3fff::1",
    ];
    for (const address of rejected) expect(broker.isPublicEgressAddress(address), address).toBe(false);
    for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) {
      expect(broker.isPublicEgressAddress(address), address).toBe(true);
    }
  });

  it("rejects mixed public/private DNS answers instead of selecting a public answer", async () => {
    const resolve = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "169.254.169.254", family: 4 },
    ]);
    await expect(broker.resolvePinnedEgressAddress("example.com", resolve as never))
      .rejects.toThrow(/destination-ip-not-public/);
    expect(resolve).toHaveBeenCalledWith("example.com", { all: true, verbatim: true });
  });

  it("pins one validated public DNS address and rejects private IP literals", async () => {
    const resolve = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "1.1.1.1", family: 4 },
    ]);
    await expect(broker.resolvePinnedEgressAddress("example.com", resolve as never))
      .resolves.toEqual({ address: "93.184.216.34", family: 4 });
    await expect(broker.resolvePinnedEgressAddress("127.0.0.1", resolve as never))
      .rejects.toThrow(/destination-ip-not-public/);
  });

  it("parses only strict HTTPS origins from the owner allowlist env", () => {
    const policy = broker.egressPolicyFromEnv({ RYZE_RESEARCH_EGRESS_ALLOWLIST: "https://example.com, http://insecure.test, https://user:pw@x.test, https://docs.python.org/" } as NodeJS.ProcessEnv);
    expect(policy.allowlist).toEqual(["https://docs.python.org", "https://example.com"]);
    expect(broker.egressPolicyFromEnv({} as NodeJS.ProcessEnv).allowlist).toEqual([]);
  });
});

describe("research run store", () => {
  it("issues an unguessable per-run token, binds one session and enforces the call budget", async () => {
    await db.getDb();
    await db.ensureLocalOwner();
    const { run, token } = await runs.createResearchRun({ ownerId: 1, parentTaskId: "task_a", workspaceRoot: dataRoot, allowedPaths: ["README.md"], egressPolicyDigest: "digest" });
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(await runs.findActiveResearchRunByToken(1, token)).toMatchObject({ runId: run.runId, state: "RUNNING" });
    expect(await runs.findActiveResearchRunByToken(1, "f".repeat(64))).toBeNull();
    expect(await runs.findActiveResearchRunByToken(2, token)).toBeNull();
    expect((await runs.bindResearchSession(run.runId, 1, "session_one")).opencodeSessionId).toBe("session_one");
    await expect(runs.bindResearchSession(run.runId, 1, "session_two")).rejects.toThrow(/different OpenCode session/);
    for (let index = 0; index < runs.MAX_RESEARCH_TOOL_CALLS; index += 1) expect(await runs.reserveResearchToolCall(run.runId, 1)).toBe(true);
    expect(await runs.reserveResearchToolCall(run.runId, 1)).toBe(false);
    await runs.completeResearchRun(run.runId, 1, "COMPLETED");
    expect(await runs.findActiveResearchRunByToken(1, token)).toBeNull();
    expect(await runs.reserveResearchToolCall(run.runId, 1)).toBe(false);
  });

  it("reconciles running runs as INTERRUPTED on restart without replay", async () => {
    const { run } = await runs.createResearchRun({ ownerId: 1, parentTaskId: "task_b", workspaceRoot: dataRoot, allowedPaths: [], egressPolicyDigest: "digest" });
    expect(await runs.reconcileResearchRuns(1)).toBeGreaterThanOrEqual(1);
    const sqlite = (await db.getSqliteDatabase());
    const row = sqlite.prepare("SELECT state, summary FROM ryze_research_runs WHERE runId = ?").get(run.runId) as { state: string; summary: string };
    expect(row.state).toBe("INTERRUPTED");
    expect(row.summary).toMatch(/not replayed/);
  });

  it("never stores the raw token, only its hash", async () => {
    const { token } = await runs.createResearchRun({ ownerId: 1, parentTaskId: "task_c", workspaceRoot: dataRoot, allowedPaths: [], egressPolicyDigest: "digest" });
    const sqlite = (await db.getSqliteDatabase());
    const dump = sqlite.prepare("SELECT * FROM ryze_research_runs").all().map(row => JSON.stringify(row)).join("\n");
    expect(dump).not.toContain(token);
  });
});

describe("research OpenCode profile", () => {
  it("denies every native OpenCode tool and allows only the ryze_research_* tools", () => {
    const dir = path.join(dataRoot, "profile");
    const { configPath, env } = profile.writeResearchOpenCodeProfile({ directory: dir, gatewayBaseUrl: "http://127.0.0.1:9", model: "auto", bridgeUrl: "http://127.0.0.1:3777/api/opencode/v1/tools/execute", runToken: "t".repeat(64) });
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    expect(config.permissions[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
    const allowed = config.permissions.filter((permission: { effect: string }) => permission.effect === "allow").map((permission: { action: string }) => permission.action).sort();
    expect(allowed).toEqual([...profile.RESEARCH_TOOL_NAMES].sort());
    for (const forbidden of ["bash", "edit", "write", "webfetch", "read", "grep", "glob", "task", "ryze_write_memory", "ryze_run_command"]) {
      expect(allowed).not.toContain(forbidden);
    }
    expect(env.RYZE_RESEARCH_RUN_TOKEN).toBe("t".repeat(64));
    expect(env.OPENCODE_CONFIG).toBe(configPath);
  });
});

describe.runIf(hasVerifiedLinuxSandbox)("sandboxed research operations", () => {
  let root: string;
  beforeAll(() => {
    root = path.join(dataRoot, "snapshot");
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "README.md"), "# Snapshot\n\nbounded research text\n");
    fs.writeFileSync(path.join(root, "src", "main.ts"), "export const needle = 'haystack';\n");
    fs.writeFileSync(path.join(root, ".env"), "SECRET=should-never-be-readable\n");
    fs.writeFileSync(path.join(dataRoot, "outside.txt"), "outside the snapshot\n");
  });

  it("reads, lists and searches inside the verified sandbox", async () => {
    const read = await sandboxed.runSandboxedResearchOperation({ op: "read_file", path: "README.md" }, { root });
    expect(read).toMatchObject({ ok: true });
    expect(String((read as { content: string }).content)).toContain("bounded research text");
    const list = await sandboxed.runSandboxedResearchOperation({ op: "list_dir", path: "." }, { root });
    expect((list as { entries: { name: string }[] }).entries.map(entry => entry.name).sort()).toEqual(["README.md", "src"]);
    const grep = await sandboxed.runSandboxedResearchOperation({ op: "grep", pattern: "haystack", path: "src" }, { root });
    expect(grep).toMatchObject({ ok: true });
    expect((grep as { matches: { file: string }[] }).matches[0].file).toMatch(/src\/main\.ts/);
  });

  it("refuses to leave the snapshot or read protected files", async () => {
    expect(await sandboxed.runSandboxedResearchOperation({ op: "read_file", path: "../outside.txt" }, { root })).toMatchObject({ ok: false, error: "path-escape-rejected" });
    expect(await sandboxed.runSandboxedResearchOperation({ op: "read_file", path: path.join(dataRoot, "outside.txt") }, { root })).toMatchObject({ ok: false, error: "path-escape-rejected" });
    expect(await sandboxed.runSandboxedResearchOperation({ op: "read_file", path: ".env" }, { root })).toMatchObject({ ok: false, error: "path-protected" });
    const symlinkRoot = path.join(dataRoot, "symlink-root");
    fs.mkdirSync(symlinkRoot, { recursive: true });
    fs.symlinkSync(path.join(dataRoot, "outside.txt"), path.join(symlinkRoot, "link.txt"));
    expect(await sandboxed.runSandboxedResearchOperation({ op: "read_file", path: "link.txt" }, { root: symlinkRoot })).toMatchObject({ ok: false });
  });

  it("has no network inside the sandbox even though the parent has one", async () => {
    const server = http.createServer((_req, res) => res.end("parent-listener"));
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const nodeDir = path.dirname(fs.realpathSync(process.execPath));
      const { getVerifiedSandboxProvider } = await import("./sandboxBoundary");
      const provider = await getVerifiedSandboxProvider();
      expect(provider).not.toBeNull();
      const tmp = fs.mkdtempSync(path.join(dataRoot, "net-"));
      const windows = process.platform === "win32";
      const command = windows
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
        : process.execPath;
      const args = windows
        ? ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
          `$client = [System.Net.Sockets.TcpClient]::new(); try { $task = $client.BeginConnect('127.0.0.1', ${port}, $null, $null); if ($task.AsyncWaitHandle.WaitOne(3000)) { try { $client.EndConnect($task); 'CONNECTED' } catch { 'DENIED' } } else { 'DENIED' } } catch { 'DENIED' } finally { $client.Dispose() }`]
        : ["-e", `require("net").connect(${port}, "127.0.0.1").on("connect", () => { console.log("CONNECTED"); process.exit(0); }).on("error", e => { console.log("DENIED:" + e.code); process.exit(0); }); setTimeout(() => { console.log("TIMEOUT"); process.exit(0); }, 3000);`];
      const result = await provider!.run({
        command,
        args,
        cwd: tmp,
        env: { HOME: tmp, TEMP: tmp, TMP: tmp, PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot },
        readOnlyPaths: windows ? [] : [nodeDir],
        writablePaths: [tmp],
        timeoutMs: 10_000,
        maxOutputBytes: 4096,
      });
      expect(result.stdout).not.toContain("CONNECTED");
      expect(result.stdout).toMatch(/DENIED|TIMEOUT/);
    } finally {
      server.close();
    }
  }, 30_000);
});

describe("research tool registry", () => {
  it("exposes only L0 read tools and refuses fetch without a broker", async () => {
    await db.getDb();
    await db.ensureLocalOwner();
    const { run } = await runs.createResearchRun({ ownerId: 1, parentTaskId: "task_d", workspaceRoot: dataRoot, allowedPaths: [], egressPolicyDigest: "digest" });
    const registry = runs.createResearchToolRegistry(run, null);
    const fetchResult = await integration.executeOpenCodeToolRequest(registry, { sessionId: "session_registry", toolName: "ryze_research_fetch", input: { url: "https://example.com/" }, ownerId: 1, origin: { kind: "dashboard", ownerId: 1, senderId: "test" }, ownerConfirmed: false, maximumRisk: "L0_READ" }, "enabled");
    expect(fetchResult.status).toBe("completed");
    expect(JSON.stringify((fetchResult as { value: unknown }).value)).toContain("egress-broker-unavailable");
    const unknown = await integration.executeOpenCodeToolRequest(registry, { sessionId: "session_registry", toolName: "ryze_run_command", input: {}, ownerId: 1, origin: { kind: "dashboard", ownerId: 1, senderId: "test" }, ownerConfirmed: false, maximumRisk: "L0_READ" }, "enabled");
    expect(unknown.status).toBe("rejected");
  });
});

describe("research broker response integrity", () => {
  async function deliverBrokerResponse(responseDigest: string | ((payload: Record<string, unknown>) => string)) {
    await db.getDb();
    await db.ensureLocalOwner();
    const { run } = await runs.createResearchRun({ ownerId: 1, parentTaskId: "task_broker_integrity", workspaceRoot: dataRoot, allowedPaths: [], egressPolicyDigest: "digest" });
    const directory = path.join(dataRoot, "broker-integrity-" + run.runId);
    fs.mkdirSync(path.join(directory, "requests"), { recursive: true });
    fs.mkdirSync(path.join(directory, "responses"), { recursive: true });
    const fakeBroker = { summary: () => ({ directory }) } as never;
    const registry = runs.createResearchToolRegistry(run, fakeBroker);
    const resultPromise = integration.executeOpenCodeToolRequest(registry, {
      sessionId: "session_integrity",
      toolName: "ryze_research_fetch",
      input: { url: "https://example.com/research" },
      ownerId: 1,
      origin: { kind: "dashboard", ownerId: 1, senderId: "test" },
      ownerConfirmed: false,
      maximumRisk: "L0_READ",
    }, "enabled");
    await waitFor(() => fs.readdirSync(path.join(directory, "requests")).length === 1);
    const requestName = fs.readdirSync(path.join(directory, "requests"))[0];
    const request = JSON.parse(fs.readFileSync(path.join(directory, "requests", requestName), "utf8"));
    const payload: Record<string, unknown> = {
      requestId: request.requestId,
      status: "ok",
      httpStatus: 200,
      contentType: "text/plain",
      bodyBase64: Buffer.from("verified researcher content").toString("base64"),
      truncated: false,
    };
    const digest = typeof responseDigest === "function" ? responseDigest(payload) : responseDigest;
    fs.writeFileSync(path.join(directory, "responses", requestName), JSON.stringify({ ...payload, digest }));
    return resultPromise;
  }

  it("accepts only a response whose digest and request id match the broker mailbox", async () => {
    const digest = (payload: Record<string, unknown>) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    const result = await deliverBrokerResponse(digest);
    expect(result.status).toBe("completed");
    expect((result as { value: { ok: boolean; text: string } }).value).toMatchObject({ ok: true, text: "verified researcher content" });
  });

  it("rejects a modified broker response before returning content to the researcher", async () => {
    const result = await deliverBrokerResponse("0".repeat(64));
    expect(result.status).toBe("completed");
    expect((result as { value: { ok: boolean; error: string } }).value).toMatchObject({ ok: false, error: "egress-response-integrity-failed" });
  });
});

describe("research bridge endpoint", () => {
  let server: http.Server;
  let port: number;
  const ownerId = 1;
  beforeAll(async () => {
    await db.getDb();
    await db.ensureLocalOwner();
    const app = express();
    app.use(express.json());
    bridgeModule.registerOpenCodeToolBridge(app);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as { port: number }).port;
    const session = await db.createSession(ownerId, "research-bridge-test");
    await db.saveOpenCodeSessionId(ownerId, session.id, "bridge_session_1");
    await db.createTask(ownerId, session.id, "Exercise research bridge audit lifecycle", "governed_research_test");
  }, 30_000);
  afterAll(async () => { await new Promise(resolve => server.close(resolve)); }, 30_000);

  const post = (body: unknown, headers: Record<string, string>) => new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path: "/api/opencode/v1/tools/execute", method: "POST", headers: { "content-type": "application/json", authorization: `Basic ${Buffer.from("opencode:research-bridge-password").toString("base64")}`, ...headers } }, response => {
      let text = "";
      response.on("data", chunk => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) }));
    });
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });

  it("executes only ryze_research_* tools for a valid research token bound to one session", async () => {
    const root = path.join(dataRoot, "bridge-snapshot");
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, "note.txt"), "bridge-snapshot-content\n");
    const { token } = await runs.createResearchRun({ ownerId, parentTaskId: "task_e", workspaceRoot: root, allowedPaths: [], egressPolicyDigest: "digest" });
    const ok = await post({ sessionId: "bridge_session_1", toolName: "ryze_research_read_file", input: { path: "note.txt" } }, { "x-ryze-research-run-token": token });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("completed");
    if (hasVerifiedSandbox) {
      expect(JSON.stringify(ok.body.value)).toContain("bridge-snapshot-content");
    } else {
      // A host without an independently verified OS provider must fail closed.
      expect(ok.body.value).toMatchObject({ ok: false, error: "sandbox-unavailable" });
    }
    const foreign = await post({ sessionId: "bridge_session_1", toolName: "ryze_write_memory", input: {} }, { "x-ryze-research-run-token": token });
    expect(foreign.status).toBe(403);
    const rebound = await post({ sessionId: "bridge_session_other", toolName: "ryze_research_read_file", input: { path: "note.txt" } }, { "x-ryze-research-run-token": token });
    expect(rebound.status).toBe(403);
    const bogus = await post({ sessionId: "bridge_session_1", toolName: "ryze_research_read_file", input: { path: "note.txt" } }, { "x-ryze-research-run-token": "a".repeat(64) });
    expect(bogus.status).toBe(403);
    const noAuth = await new Promise<number>(resolve => {
      const request = http.request({ host: "127.0.0.1", port, path: "/api/opencode/v1/tools/execute", method: "POST", headers: { "content-type": "application/json", "x-ryze-research-run-token": token } }, response => { response.resume(); resolve(response.statusCode ?? 0); });
      request.end(JSON.stringify({ sessionId: "bridge_session_1", toolName: "ryze_research_read_file", input: { path: "note.txt" } }));
    });
    expect(noAuth).toBe(401);
    const foreignSession = await post({ sessionId: "unknown_session_xx", toolName: "ryze_research_read_file", input: { path: "note.txt" } }, { "x-ryze-research-run-token": token });
    expect(foreignSession.status).toBe(403);
  }, 120_000);
});

describe.runIf(hasVerifiedLinuxSandbox)("end-to-end governed research process", () => {
  const fakeOpenCode = path.join(dataRoot, "fake-opencode.mjs");
  let server: http.Server;

  beforeAll(async () => {
    await db.getDb();
    await db.ensureLocalOwner();
    const session = await db.createSession(1, "research-e2e");
    await db.saveOpenCodeSessionId(1, session.id, "e2e_research_session");
    await db.createTask(1, session.id, "Exercise end-to-end governed research audit", "governed_research_test");
    const app = express();
    app.use(express.json());
    bridgeModule.registerOpenCodeToolBridge(app);
    server = http.createServer(app);
    // The research runner targets the fixed bridge URL (127.0.0.1:3777) derived from RYZE_SERVER_PORT.
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    vi.stubEnv("RYZE_SERVER_PORT", String((server.address() as { port: number }).port));
    fs.writeFileSync(fakeOpenCode, `
const password = process.env.OPENCODE_SERVER_PASSWORD;
const token = process.env.RYZE_RESEARCH_RUN_TOKEN;
if (!password || !token) { console.log(JSON.stringify({ error: "missing research credential" })); process.exit(2); }
const call = async (toolName, input) => {
  const response = await fetch("http://127.0.0.1:" + process.env.RYZE_SERVER_PORT + "/api/opencode/v1/tools/execute", { method: "POST", headers: { authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64"), "x-ryze-research-run-token": token, "content-type": "application/json" }, body: JSON.stringify({ sessionId: "e2e_research_session", toolName, input }) });
  return { status: response.status, body: await response.json() };
};
const read = await call("ryze_research_read_file", { path: "research.md" });
const escape = await call("ryze_research_read_file", { path: "../../outside.txt" });
const foreign = await call("ryze_run_command", { command: "whoami" });
const fetchDenied = await call("ryze_research_fetch", { url: "https://not-allowlisted.test/" });
console.log(JSON.stringify({ step: "tool", read, escape, foreign, fetchDenied }));
console.log(JSON.stringify({ researchFindings: { findings: ["Snapshot documents the bounded research contract."], sourceReferences: ["research.md:1"], identifiedIssues: [], uncertainties: [], recommendations: [] } }));
process.exit(0);
`);
  });
  afterAll(async () => { await new Promise(resolve => server.close(resolve)); });

  it("runs a research process whose tools execute only through the sandboxed bridge and records findings", async () => {
    const workspaceModule = await import("./governedOpenCodeWorkspace");
    const runnerModule = await import("./governedOpenCodeRunner");
    const outside = path.join(dataRoot, "outside-e2e.txt");
    fs.writeFileSync(outside, "outside-e2e-secret\n");
    const workspace = workspaceModule.createWorkspaceManifest({ workspaceId: "ws_e2e_research", jobId: "job_e2e_research", proposalId: "proposal_e2e_research", ownerScope: "owner:1", profile: "research", sourceSnapshot: "sha256:e2e", allowedPaths: ["research.md"] });
    // Materialize puts the snapshot at workspace.root; seed it with a research file.
    fs.mkdirSync(workspace.root, { recursive: true });
    fs.writeFileSync(path.join(workspace.root, "research.md"), "# Research snapshot\n\nThe research contract is bounded.\n");
    const result = await runnerModule.runGovernedOpenCodeProcess(
      { jobId: "job_e2e_research", proposalId: "proposal_e2e_research", ownerScope: "owner:1", workspace, prompt: "Summarize the snapshot." },
      { command: process.execPath, spawn: ((_cmd: string, args: string[], options: Parameters<typeof spawn>[2]) => spawn(process.execPath, [fakeOpenCode, ...args], options)) as never },
    );
    expect(result.status).toBe("succeeded");
    expect(result.stdout).not.toContain("outside-e2e-secret");
    const step = JSON.parse(result.stdout.split(/\r?\n/).find(line => line.includes("\"step\":\"tool\""))!);
    expect(step.read.status).toBe(200);
    expect(JSON.stringify(step.read.body.value)).toContain("bounded");
    expect(step.escape.status).toBe(200);
    expect(step.escape.body.value).toMatchObject({ ok: false, error: "path-escape-rejected" });
    expect(step.foreign.status).toBe(403);
    expect(step.fetchDenied.status).toBe(200);
    expect(step.fetchDenied.body.value).toMatchObject({ ok: false, error: "origin-not-allowlisted" });
    expect(result.evidenceSummary?.researchFindings?.sourceReferences).toEqual(["research.md:1"]);
  }, 60_000);
});
