import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { detectCapabilityQuestion } from "./capabilityIntent";
import type { CapabilityInventoryDependencies } from "./capabilityInventory";

const tmp = mkdtempSync(path.join(os.tmpdir(), "ryze-capability-unit-"));
process.env.RYZE_DATA_DIR = path.join(tmp, "data");
process.env.RYZE_LOCAL_MODE = "true";
process.env.RYZE_LOCAL_OWNER_OPEN_ID = "synthetic-capability-owner";
process.env.RYZE_OPENCODE_BASE_URL = "http://127.0.0.1:1";
delete process.env.RYZE_FREELLMAPI_BASE_URL;

const { buildCapabilityInventory, toCapabilitySnapshot, deriveDisposition } = await import("./capabilityInventory");
const { readRuntimeIdentity, readInstalledSourceMarker } = await import("./runtimeIdentity");
const { diffCapabilitySnapshots } = await import("./capabilitySnapshot");
const { createOpenCodeLiveToolRegistry } = await import("./openCodeLiveTools");
const { buildCapabilityReport, answerCapabilityQuestion, composeCapabilityAnswer } = await import("./capabilityAnswer");
const db = await import("./db");

afterAll(async () => {
  await db.closeDb();
  rmSync(tmp, { recursive: true, force: true });
});

function writeOpenCodeConfig(tools: string[], options: { plugin?: boolean; browserUseCommand?: string } = {}) {
  const workspace = path.join(process.env.RYZE_DATA_DIR!, "opencode-workspace");
  mkdirSync(workspace, { recursive: true });
  const pluginDir = path.join(tmp, "plugin");
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(path.join(pluginDir, "index.mjs"), "export default {};\n");
  writeFileSync(path.join(workspace, "opencode.json"), JSON.stringify({
    model: "freellmapi/selected",
    providers: { freellmapi: {} },
    plugins: options.plugin === false ? [] : [pluginDir],
    ...(options.browserUseCommand ? { mcp: { servers: { browser_use: { type: "local", command: [options.browserUseCommand, "--cli-mcp"] } } } } : {}),
    agents: { "ryze-agent": { permissions: [
      { action: "*", resource: "*", effect: "deny" },
      ...tools.map(action => ({ action, resource: "*", effect: "allow" })),
    ] } },
  }));
}

const STARTED = "2026-12-15T10:00:00.000Z";

function dependencies(overrides: Partial<CapabilityInventoryDependencies> = {}): CapabilityInventoryDependencies {
  return {
    rootDir: tmp,
    now: () => "2026-12-15T12:00:00.000Z",
    identity: () => ({
      ryzeVersion: "1.0.0", sourceRevision: "a".repeat(40), sourceRevisionSource: "installed-marker", buildId: "rev-aaaaaaaaaaaa",
      applicationStartedAt: STARTED, processUptimeSeconds: 7200, nodeMajorVersion: "22", platform: "windows", localMode: true,
      activeConfigVersion: "v1", activeConfigDigest: "d1", activeConfigSummary: ["gateway=configured"],
      openCodeConfigState: "generated", openCodeProfileDigest: "p1", openCodeExposedTools: ["ryze_inspect_capabilities", "ryze_read_memory"],
      openCodeNativeMutationAllowed: false, openCodeConfiguredModel: true,
    }),
    listTools: () => createOpenCodeLiveToolRegistry().list().map(tool => ({ name: tool.name, description: tool.description, risk: tool.risk })),
    integrationStatus: async () => ({ localMode: true, openCode: "connected", freeLlmApi: "connected", chatReady: true }),
    plannerProvider: async () => ({ profile: { id: "ollama", displayName: "Ollama (local loopback)", apiCompatibility: "ollama-native-chat", model: "qwen2.5", privacy: "local_loopback", configured: true, authorization: "none_required", capabilities: { chat: true, structuredJson: true, toolCalling: false } }, health: "connected" }),
    watchdogActivity: () => ({ state: "running", serviceStatuses: {}, failureCounts: {}, restartCounts: {}, rollbackRequired: false }) as never,
    memoryHealth: async () => ({ mode: "sqlite", enabled: true, searchable: true, failClosed: false, reconciliationStatus: "ok", canonicalSqliteAvailable: true }),
    skills: async () => [{ skillId: "brief-writer", status: "active", tier: "evolving", validationStatus: "passed", activeDeclarative: true, permissions: ["L0_READ"] }],
    adapters: async () => [],
    proposals: async () => ({ pendingApproval: 1, ownerApproved: 0, awaitingProposal: 0, failed: 0 }),
    telegram: async () => ({ adminConfigured: true, workerState: "online", accountConfigured: true }),
    masterCodeConfigured: async () => true,
    wakeLoopRunning: () => true,
    timerRunnerHealth: async () => false,
    ...overrides,
  };
}

describe("capability question routing", () => {
  it("recognises natural capability questions in English and Malay", () => {
    const questions = [
      "Are you aware what you can do? Is there any upgrade? Since last you online?",
      "What can you do?",
      "What tools do you currently have?",
      "What changed since your last session?",
      "Which skills are loaded?",
      "Why is image generation unavailable?",
      "Can you access my browser?",
      "Can you manage my files?",
      "Can you interact with my connected accounts?",
      "What upgrades have been installed?",
      "What capabilities need configuration?",
      "What can you do without additional approval?",
      "Apa yang boleh awak buat?",
      "Ada upgrade tak?",
      "Awak tahu tak apa awak boleh buat?",
      "What changed since you were last online?",
      "Run a runtime self-assessment and inspect your capabilities.",
    ];
    for (const question of questions) {
      expect(detectCapabilityQuestion(question), question).toMatchObject({ isCapabilityQuestion: true });
    }
  });

  it("does not hijack ordinary task requests", () => {
    const tasks = [
      "Create an image of a cat",
      "Can you open my browser and search for flights?",
      "Summarize this document",
      "What is the weather in Kuala Lumpur?",
      "Remind me tomorrow at 9am to call Ali",
      "/governed-opencode request proposal_12345678",
      "Can you make a note about my meeting",
    ];
    for (const task of tasks) {
      expect(detectCapabilityQuestion(task), task).toBeNull();
    }
  });
});

describe("runtime identity", () => {
  it("reads the installed revision marker and parses the generated OpenCode profile without secrets", () => {
    const installRoot = path.join(tmp, "install");
    mkdirSync(installRoot, { recursive: true });
    writeFileSync(path.join(installRoot, "package.json"), JSON.stringify({ version: "1.0.0" }));
    writeFileSync(path.join(installRoot, "ryze-source-revision.txt"), `${"b".repeat(40)}\n`);
    expect(readInstalledSourceMarker(installRoot)).toBe("b".repeat(40));
    writeOpenCodeConfig(["ryze_inspect_capabilities", "ryze_read_memory"]);
    const identity = readRuntimeIdentity(installRoot);
    expect(identity.sourceRevision).toBe("b".repeat(40));
    expect(identity.sourceRevisionSource).toBe("installed-marker");
    expect(identity.openCodeConfigState).toBe("generated");
    expect(identity.openCodeExposedTools).toEqual(["ryze_inspect_capabilities", "ryze_read_memory"]);
    expect(identity.openCodeNativeMutationAllowed).toBe(false);
    expect(identity.openCodeProfileDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(identity)).not.toMatch(/synthetic-secret|Bearer /i);
  });

  it("fails closed on a configuration that contains credential-like values", () => {
    const workspace = path.join(process.env.RYZE_DATA_DIR!, "opencode-workspace");
    writeFileSync(path.join(workspace, "opencode.json"), "{\"api_key\": \"should-not-be-read\"}");
    const identity = readRuntimeIdentity(tmp);
    expect(identity.openCodeConfigState).toBe("unreadable");
    expect(identity.openCodeExposedTools).toEqual([]);
  });

  it("reports Browser Use's four native tools when the MCP server and namespace permission are configured", () => {
    writeOpenCodeConfig(["ryze_inspect_capabilities", "browser_use_*"] , { browserUseCommand: "C:\\Ryze\\browser-use.exe" });
    const identity = readRuntimeIdentity(tmp);
    expect(identity.openCodeExposedTools).toEqual([
      "browser_use_browser_exec",
      "browser_use_browser_feedback",
      "browser_use_browser_login",
      "browser_use_browser_screenshot",
      "ryze_inspect_capabilities",
    ]);
  });
});

describe("capability inventory", () => {
  it("keeps states separate instead of collapsing them into available", async () => {
    writeOpenCodeConfig(["ryze_inspect_capabilities", "ryze_read_memory"]);
    const inventory = await buildCapabilityInventory(1, dependencies());
    const byId = new Map(inventory.entries.map(entry => [entry.id, entry]));
    expect(byId.get("ai.conversation")).toMatchObject({ disposition: "available_now" });
    expect(byId.get("ai.conversation")!.states).toEqual(expect.arrayContaining(["present_in_source", "installed", "registered", "configured", "connected", "healthy", "enabled"]));
    expect(byId.get("ai.conversation")!.states).not.toContain("loaded");
    expect(byId.get("ai.conversation")!.states).not.toContain("tested");
    expect(byId.get("ai.conversation")!.detail).toContain("actual agent loading and invocation are not observed");
    expect(byId.get("ai.conversation")!.detail).toContain("Endpoint health is not proof of valid inference");
    expect(byId.get("ai.ryze_planner_provider")).toMatchObject({ disposition: "available_now", detail: expect.stringContaining("privacy=local_loopback") });
    expect(byId.get("ai.ryze_planner_provider")!.states).toEqual(expect.arrayContaining(["configured", "connected", "healthy"]));
    expect(byId.get("ai.ryze_planner_provider")!.description).toContain("does not configure NerdAgent/OpenCode");
    expect(byId.get("tool.ryze_inspect_capabilities")!.disposition).toBe("available_now");
    expect(byId.get("tool.ryze_inspect_capabilities")!.states).toEqual(expect.arrayContaining(["configured", "registered"]));
    expect(byId.get("tool.ryze_inspect_capabilities")!.states).not.toEqual(expect.arrayContaining(["loaded", "enabled", "tested"]));
    expect(byId.get("tool.ryze_list_files")!.states).toContain("unavailable");
    expect(byId.get("tool.ryze_list_files")!.disposition).toBe("unavailable");
    expect(byId.has("tool.ryze_browser_bridge_browse")).toBe(false);
    expect(byId.has("browser.bridge_public_pages")).toBe(false);
    expect(byId.has("browser.interactive_cdp_control")).toBe(false);
    expect(byId.has("browser.interactive_approval_gating")).toBe(false);
    expect(byId.get("browser.browser_use_mcp")!.disposition).toBe("available_after_setup");
    expect(byId.get("browser.interactive_control")!.disposition).toBe("available_after_setup");
    expect(byId.get("accounts.github")!.disposition).toBe("available_after_setup");
    expect(byId.get("skill.brief-writer")).toMatchObject({ disposition: "available_now" });
    const specialists = byId.get("governed.specialist_delegation");
    expect(specialists?.detail).toContain("UNCONTAINED HOST MODE");
    expect(specialists?.detail).toContain("Safe launches fail closed");
    expect(specialists?.detail).not.toMatch(/non-Node helper exists/);
    expect(byId.get("opencode.native_workspace_tools")!.disposition).toBe("available_after_setup");
    expect(byId.get("opencode.native_workspace_tools")!.states).not.toContain("tested");
    expect(deriveDisposition(["registered", "unavailable"])).toBe("unavailable");
    expect(deriveDisposition([])).toBe("unknown");
  });

  it("does not infer native tool loading or invocation from generated declarations and healthy endpoints", async () => {
    writeOpenCodeConfig(["ryze_inspect_capabilities", "ryze_read_memory"]);
    const inventory = await buildCapabilityInventory(1, dependencies());
    const byId = new Map(inventory.entries.map(entry => [entry.id, entry]));
    for (const id of ["ai.conversation", "tool.ryze_inspect_capabilities", "tool.ryze_read_memory", "opencode.native_workspace_tools", "governed.opencode_self_evolution"]) {
      const entry = byId.get(id)!;
      expect(entry.states, id).not.toEqual(expect.arrayContaining(["loaded", "tested"]));
      expect(entry.description, id).not.toMatch(/isolated workspace/i);
    }
    expect(byId.get("tool.ryze_read_memory")!.detail).toContain("generated OpenCode profile");
    expect(byId.get("tool.ryze_read_memory")!.detail).toContain("Actual agent loading and invocation are not observed");
    expect(byId.get("tool.ryze_read_memory")!.detail).toContain("registration is not a test");
    expect(byId.get("opencode.native_workspace_tools")!.detail).toContain("UNCONTAINED HOST MODE");
    expect(inventory.limitations.join(" ")).toContain("UNCONTAINED HOST MODE");
    expect(inventory.identity).toEqual(dependencies().identity!());
  });

  it("labels owner-authorized unsafe host evidence as uncontained, never healthy OS isolation", async () => {
    const inventory = await buildCapabilityInventory(1, dependencies());
    const boundary = inventory.entries.find(entry => entry.id === "governed.os_sandbox")!;
    if (boundary.detail.includes("status=authorized-unsafe")) {
      expect(boundary.states).not.toContain("healthy");
      expect(boundary.states).not.toContain("enabled");
      expect(boundary.detail).toContain("UNCONTAINED HOST MODE");
      expect(boundary.disposition).toBe("available_after_setup");
    } else if (boundary.detail.includes("status=enforced")) {
      expect(boundary.states).toEqual(expect.arrayContaining(["enabled", "healthy"]));
      expect(boundary.detail).not.toContain("UNCONTAINED HOST MODE");
    } else {
      expect(boundary.detail).toContain("status=blocked");
      expect(boundary.states).toContain("unavailable");
      expect(boundary.states).not.toContain("healthy");
    }
  });

  it("reports Telegram timer runner health separately from the application wake loop", async () => {
    const inventory = await buildCapabilityInventory(1, dependencies({
      wakeLoopRunning: () => true,
      timerRunnerHealth: async () => false,
    }));
    const byId = new Map(inventory.entries.map(entry => [entry.id, entry]));
    expect(byId.get("timers.application_wake")!.states).toContain("healthy");
    expect(byId.get("timers.telegram_runner")!.states).toContain("degraded");
    expect(byId.get("timers.telegram_runner")!.states).not.toContain("healthy");

    const recovered = await buildCapabilityInventory(1, dependencies({
      wakeLoopRunning: () => false,
      timerRunnerHealth: async () => true,
    }));
    const recoveredById = new Map(recovered.entries.map(entry => [entry.id, entry]));
    expect(recoveredById.get("timers.application_wake")!.states).toContain("degraded");
    expect(recoveredById.get("timers.telegram_runner")!.states).toContain("healthy");
    expect(recoveredById.get("timers.telegram_runner")!.detail).not.toMatch(/token|prompt|chat id/i);
  });

  it("reports all four Browser Use names as pending until the active OpenCode MCP registry connects", async () => {
    const identity = dependencies().identity!();
    const inventory = await buildCapabilityInventory(1, dependencies({
      identity: () => ({ ...identity, openCodeExposedTools: [...identity.openCodeExposedTools, "browser_use_browser_exec", "browser_use_browser_screenshot", "browser_use_browser_login", "browser_use_browser_feedback"] }),
      browserUseMcpStatus: async () => "pending",
    }));
    const browserUse = inventory.entries.find(entry => entry.id === "browser.browser_use_mcp")!;
    expect(browserUse.disposition).toBe("unknown");
    expect(browserUse.detail).toMatch(/server is still starting/i);
    for (const tool of ["browser_exec", "browser_screenshot", "browser_login", "browser_feedback"]) {
      const entry = inventory.entries.find(item => item.id === `tool.browser_use_${tool}`)!;
      expect(entry.states).toContain("unknown");
      expect(entry.states).not.toContain("loaded");
    }
  });

  it("marks Browser Use usable only when OpenCode reports the MCP server connected", async () => {
    const identity = dependencies().identity!();
    const inventory = await buildCapabilityInventory(1, dependencies({
      identity: () => ({ ...identity, openCodeExposedTools: [...identity.openCodeExposedTools, "browser_use_browser_exec", "browser_use_browser_screenshot", "browser_use_browser_login", "browser_use_browser_feedback"] }),
      browserUseMcpStatus: async () => "connected",
    }));
    const browserUse = inventory.entries.find(entry => entry.id === "browser.browser_use_mcp")!;
    expect(browserUse.disposition).toBe("available_now");
    expect(browserUse.detail).toMatch(/OpenCode reports the Browser Use MCP server connected/i);
    expect(inventory.entries.find(entry => entry.id === "tool.browser_use_browser_exec")!.states).toEqual(expect.arrayContaining(["configured", "connected"]));
    expect(inventory.entries.find(entry => entry.id === "tool.browser_use_browser_exec")!.states).not.toEqual(expect.arrayContaining(["loaded", "enabled", "healthy", "tested"]));
  });

  it("never surfaces the retired Browser Bridge adapter from persisted legacy records", async () => {
    const inventory = await buildCapabilityInventory(1, dependencies({
      adapters: async () => [
        { providerKey: "ryze-browser-bridge", status: "active", active: true },
        { providerKey: "synthetic-weather", status: "active", active: true },
      ],
    }));
    expect(inventory.entries.some(entry => entry.id.includes("ryze-browser-bridge") || entry.label.includes("ryze-browser-bridge"))).toBe(false);
    expect(inventory.entries.some(entry => entry.id === "adapter.synthetic-weather")).toBe(true);
  });

  it("marks a degraded gateway as needing setup rather than available", async () => {
    const inventory = await buildCapabilityInventory(1, dependencies({
      integrationStatus: async () => ({ localMode: true, openCode: "connected", freeLlmApi: "unauthorized", chatReady: false }),
    }));
    const chat = inventory.entries.find(entry => entry.id === "ai.conversation")!;
    expect(chat.disposition).toBe("available_after_setup");
    expect(chat.detail).toMatch(/401/);
  });

  it("reports probe failures explicitly instead of inventing health", async () => {
    const inventory = await buildCapabilityInventory(1, dependencies({
      skills: async () => { throw new Error("db down"); },
      watchdogActivity: () => { throw new Error("no watchdog file"); },
    }));
    expect(inventory.probeErrors).toEqual(expect.arrayContaining(["skills", "watchdog"]));
  });
});

describe("snapshot comparison", () => {
  it("states honestly that no comparison baseline exists on the first run", () => {
    const inventory = { version: "capability-inventory-v2" as const, generatedAt: STARTED, identity: dependencies().identity!(), entries: [], limitations: [], probeErrors: [] };
    const snapshot = toCapabilitySnapshot(inventory as never);
    const diff = diffCapabilitySnapshots(null, snapshot);
    expect(diff.hasBaseline).toBe(false);
  });

  it("computes version, revision, and capability changes against a previous session", () => {
    const base = (overrides: Record<string, unknown>) => ({
      version: "capability-inventory-v2" as const, capturedAt: STARTED, applicationStartedAt: STARTED, ryzeVersion: "1.0.0", sourceRevision: "a".repeat(40),
      buildId: "rev-a", configDigest: "c1", configVersion: "v1", openCodeProfileDigest: "p1",
      entries: [{ id: "tool.a", disposition: "available_now" as const, states: ["registered" as never], requiresOwnerAction: false }],
      ...overrides,
    });
    const previous = base({});
    const current = base({
      applicationStartedAt: "2026-12-16T08:00:00.000Z", ryzeVersion: "1.1.0", sourceRevision: "b".repeat(40), openCodeProfileDigest: "p2",
      entries: [
        { id: "tool.a", disposition: "pending_approval" as const, states: ["registered" as never], requiresOwnerAction: true },
        { id: "tool.b", disposition: "available_now" as const, states: ["registered" as never], requiresOwnerAction: false },
      ],
    });
    const diff = diffCapabilitySnapshots(previous as never, current as never);
    expect(diff.hasBaseline).toBe(true);
    expect(diff.runtime).toMatchObject({ versionChanged: true, revisionChanged: true, openCodeProfileChanged: true, configChanged: false });
    expect(diff.added.map(item => item.id)).toEqual(["tool.b"]);
    expect(diff.changed).toEqual([{ id: "tool.a", from: "available_now", to: "pending_approval" }]);
  });

  it("persists bounded snapshots and compares against a different application start", async () => {
    const owner = await db.ensureLocalOwner();
    const first = await buildCapabilityReport(owner.id, dependencies());
    expect(first.changes.hasBaseline).toBe(false);
    const second = await buildCapabilityReport(owner.id, dependencies());
    expect(second.changes.hasBaseline).toBe(false, "same session must not be its own baseline");
    const nextSession = await buildCapabilityReport(owner.id, dependencies({
      identity: () => ({ ...dependencies().identity!(), applicationStartedAt: "2026-12-15T18:00:00.000Z", ryzeVersion: "1.0.1", sourceRevision: "c".repeat(40) }),
    }));
    expect(nextSession.changes.hasBaseline).toBe(true);
    expect(nextSession.changes.runtime).toMatchObject({ versionChanged: true, revisionChanged: true });
    const raw = JSON.stringify(nextSession.snapshot);
    expect(raw).not.toMatch(/api[-_]?key|password|bearer|secret|cookie|synthetic-only-key/i);
  });

  it("answers the owner's actual question truthfully from runtime data", async () => {
    const owner = await db.ensureLocalOwner();
    const { answer } = await answerCapabilityQuestion(owner.id, detectCapabilityQuestion("Are you aware what you can do? Is there any upgrade? Since last you online?")!, dependencies({
      identity: () => ({ ...dependencies().identity!(), applicationStartedAt: "2026-12-15T18:00:00.000Z", ryzeVersion: "1.0.2", sourceRevision: "d".repeat(40) }),
    }));
    expect(answer).toMatch(/Capability check — Ryze 1\.0\.2/);
    expect(answer).toMatch(/Version changed: 1\.0\.0 → 1\.0\.2/);
    expect(answer).toMatch(/Source revision changed/);
    expect(answer.length).toBeLessThanOrEqual(3800);
    const composed = composeCapabilityAnswer(await buildCapabilityReport(owner.id, dependencies()), { isCapabilityQuestion: true, topic: "browser" });
    expect(composed).toMatch(/Available after setup/);
    expect(composed).not.toMatch(/Available now \(.*browser/i);
  });
});

describe("OpenCode generator parity", () => {
  it("exposes every registered Ryze tool, including capability inspection, through the generated plugin and permission policy", () => {
    const source = readFileSync(path.resolve(process.cwd(), "scripts/windows/ensure-opencode-config.mjs"), "utf8");
    const pluginTools = Array.from(source.matchAll(/callRyze\("(ryze_[a-z0-9_]+)"/g)).map(match => match[1]!).sort();
    const permissionTools = Array.from(source.matchAll(/\{ action: "(ryze_[a-z0-9_]+)", resource: "\*", effect: "allow" \}/g)).map(match => match[1]!).sort();
    const registered = createOpenCodeLiveToolRegistry().list().map(tool => tool.name).sort();
    expect(pluginTools).toEqual(registered);
    expect(permissionTools).toEqual(registered);
    expect(source).toMatch(/call ryze_inspect_capabilities first/);
  });
});
