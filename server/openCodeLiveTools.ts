import { assertNonSecretContent } from "./nonSecretContent";
import { configureExecutableSkillApprovalVerifier, registerExecutableSkillTools } from "./governedExecutableSkills";
import { verifyAndConsumeExecutableSkillApproval } from "./executableSkillApproval";
import { verifyExecutableSkillApprovalWithOwnerDirect } from "./ownerDirectMode";
import { registerGovernedDesktopTool } from "./governedDesktopTools";
import { registerGovernedAccountTools } from "./governedAccountServices";
import { z } from "zod";
import { listFiles, saveFileMetadata, searchMemory } from "./db";
import { createReviewedMemory } from "./memoryGovernance";
import { activeMemoryProvider } from "./memoryProviderRuntime";
import { getStoredFilePath, storageDelete, storagePut } from "./storage";
import { makeGeneratedNote } from "./ryzeDemo";
import { createLocalTextArtifact } from "./localTextArtifact";
import { validateGeneratedArtifact } from "./resultValidators";
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";
import { loadVendedPublicApiCatalog, searchPublicApiCatalog } from "./publicApiCatalog";
import { createCatalogAdapterProposal, validateCatalogAdapterProposal } from "./catalogAdapterEvolution";
import { createOpenMeteoWeatherAdapter, validateWeatherInput } from "./weatherAdapter";
import { requestSelfCapabilityInspection } from "./selfCapabilityInspection";
import { buildCapabilityReport, inspectCapabilityReportWithoutPersistence } from "./capabilityAnswer";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { OWNER_AUTOMATION_MAX_INTERVAL_MINUTES, OWNER_AUTOMATION_MIN_INTERVAL_MINUTES, createOwnerAutomation, listOwnerAutomations, setOwnerAutomationStatus } from "./ownerAutomations";
import { OWNER_SUBAGENT_CONTEXT_MAX, OWNER_SUBAGENT_GOAL_MAX, OWNER_SUBAGENT_GOAL_MIN, getOwnerSubagent, listOwnerSubagents, spawnOwnerSubagent } from "./ownerSubagents";

const selfCapabilityInput = z.object({}).strict();
const selfCapabilityResult = z.object({
  summary: z.string().max(500),
  readOnly: z.literal(true),
  scannedAt: z.string().max(40),
  health: z.object({
    state: z.enum(["healthy", "degraded", "not_configured", "unavailable"]),
    checkedAt: z.string().max(40),
    integration: z.object({ localMode: z.boolean(), openCode: z.enum(["connected", "unavailable", "not_configured"]), freeLlmApi: z.enum(["connected", "unavailable", "unauthorized", "not_configured"]), chatReady: z.boolean() }).strict(),
    browserUseMcp: z.enum(["connected", "pending", "disabled", "failed", "needs_auth", "not_reported", "unavailable", "unknown", "not_configured"]),
    watchdog: z.object({ state: z.enum(["running", "stopped", "stale", "not_detected", "unavailable"]), rollbackRequired: z.boolean(), serviceStatuses: z.record(z.string(), z.string()), restartCounts: z.record(z.string(), z.number().int().nonnegative()) }).strict(),
    memory: z.object({ mode: z.string().max(64), enabled: z.boolean(), searchable: z.boolean(), failClosed: z.boolean(), reconciliationStatus: z.string().max(64), canonicalSqliteAvailable: z.boolean() }).strict(),
  }).strict(),
  capabilities: z.array(z.object({ name: z.string().max(80), description: z.string().max(500), risk: z.string().max(32) }).strict()).max(100),
  serviceSurfaces: z.array(z.object({ id: z.string().max(80), label: z.string().max(160), mode: z.string().max(80), state: z.enum(["present", "missing"]) }).strict()).max(20),
  structure: z.array(z.object({ path: z.string().max(120), present: z.boolean(), files: z.number().int().nonnegative(), directories: z.number().int().nonnegative(), skippedSensitiveEntries: z.number().int().nonnegative(), truncated: z.boolean() }).strict()).max(20),
  limitations: z.array(z.string().max(300)).max(30),
  runtime: z.object({
    ryzeVersion: z.string().max(40), sourceRevision: z.string().max(40).nullable(), buildId: z.string().max(64).nullable(),
    applicationStartedAt: z.string().max(40), activeConfigVersion: z.string().max(40), openCodeConfigState: z.string().max(20),
    openCodeExposedTools: z.array(z.string().max(80)).max(40), openCodeNativeMutationAllowed: z.boolean(),
  }).strict().optional(),
  capabilitiesInventory: z.array(z.object({
    id: z.string().max(100), label: z.string().max(120), category: z.string().max(32), description: z.string().max(300),
    states: z.array(z.string().max(32)).max(16), disposition: z.string().max(32), requiresOwnerAction: z.boolean(), detail: z.string().max(300),
  }).strict()).max(120).optional(),
  changes: z.object({
    hasBaseline: z.boolean(), previousApplicationStartedAt: z.string().max(40).nullable(),
    runtime: z.object({ versionChanged: z.boolean(), revisionChanged: z.boolean(), buildChanged: z.boolean(), configChanged: z.boolean(), openCodeProfileChanged: z.boolean() }).strict(),
    added: z.array(z.string().max(100)).max(50), removed: z.array(z.string().max(100)).max(50), changed: z.array(z.string().max(200)).max(50),
  }).strict().optional(),
}).strict();

const readMemoryInput = z.object({ query: z.string().trim().max(500) }).strict();
const readMemoryResult = z.object({ entries: z.array(z.object({ id: z.string(), content: z.string().max(5000), kind: z.string().max(64), category: z.string().nullable(), memoryType: z.string().nullable() })).max(8) }).strict();
const writeMemoryInput = z.object({
  category: z.enum(["system", "experience", "personal"]),
  memoryType: z.enum(["episodic", "semantic", "procedural", "preference", "project"]),
  content: z.string().trim().min(1).max(5000),
  tags: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
}).strict();
const writeMemoryResult = z.object({
  memoryId: z.string().min(1).max(100),
  created: z.boolean(),
  decision: z.enum(["new", "duplicate", "conflict"]),
  storage: z.literal("canonical-stage2-sqlite"),
}).strict();
const listFilesResult = z.object({ files: z.array(z.object({ id: z.string(), originalName: z.string().max(120), mimeType: z.string().max(120), byteSize: z.number().int().nonnegative(), source: z.string().max(32) })).max(50) }).strict();
const generateNoteInput = z.object({ prompt: z.string().trim().min(2).max(2000) }).strict();
const generateNoteResult = z.object({ fileId: z.string().regex(/^file_[A-Za-z0-9_-]{14}$/), originalName: z.string().regex(/^ryze-note-[A-Za-z0-9_-]{1,80}\.md$/), byteSize: z.number().int().positive().max(5 * 1024 * 1024) }).strict();
const createTextFileInput = z.object({
  directoryName: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional(),
  fileName: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(?:txt|md|csv|json)$/i),
  content: z.string().min(1).max(64 * 1024),
}).strict();
const createTextFileResult = z.object({
  localPath: z.string().max(4096),
  fileId: z.string().regex(/^file_[A-Za-z0-9_-]{14}$/),
  originalName: z.string().max(120),
  byteSize: z.number().int().positive().max(64 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  verified: z.literal(true),
}).strict();
const publicApiCatalogInput = z.object({ query: z.string().trim().max(160).default(""), category: z.string().trim().max(100).optional(), auth: z.string().trim().max(80).optional(), https: z.enum(["Yes", "No", "Unknown"]).optional(), cors: z.enum(["Yes", "No", "Unknown"]).optional() }).strict();
const publicApiCatalogResult = z.object({ entries: z.array(z.object({ name: z.string().max(160), description: z.string().max(500), auth: z.string().max(80), https: z.enum(["Yes", "No", "Unknown"]), cors: z.enum(["Yes", "No", "Unknown"]), documentationUrl: z.string().url(), category: z.string().max(100), status: z.literal("catalog-only") })).max(100), note: z.string().max(300) }).strict();
const weatherResult = z.object({
  provider: z.literal("open-meteo"),
  location: z.object({ name: z.string().max(120), country: z.string().max(120).optional(), admin1: z.string().max(120).optional(), latitude: z.number().finite(), longitude: z.number().finite(), timezone: z.string().max(120) }).strict(),
  current: z.object({ time: z.string().max(64), temperature: z.number().finite(), temperatureUnit: z.string().max(20), apparentTemperature: z.number().finite(), relativeHumidity: z.number().finite(), precipitation: z.number().finite(), weatherCode: z.number().int(), weatherDescription: z.string().max(40), windSpeed: z.number().finite(), windSpeedUnit: z.string().max(20), isDay: z.boolean() }).strict(),
  source: z.literal("open-meteo"),
  note: z.string().max(300),
}).strict();
const adapterProposalInput = z.object({
  catalogQuery: z.string().trim().min(2).max(160),
  providerKey: z.string().trim().regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/).max(80),
  revision: z.string().trim().regex(/^(?:v?[1-9]\d*(?:\.\d+){0,2}|[a-f0-9]{7,64})$/i).max(64),
  rollbackRevision: z.string().trim().regex(/^(?:v?[1-9]\d*(?:\.\d+){0,2}|[a-f0-9]{7,64})$/i).max(64),
  allowedOrigins: z.array(z.string().trim().max(160)).min(1).max(3),
  allowedPaths: z.array(z.string().trim().max(180)).min(1).max(8),
  method: z.enum(["GET", "POST"]),
  authMode: z.enum(["none", "configured-secret-reference"]),
  inputContract: z.record(z.string(), z.unknown()),
  outputContract: z.record(z.string(), z.unknown()),
  timeoutMs: z.number().int().min(250).max(15_000),
  maxResponseBytes: z.number().int().min(1024).max(256 * 1024),
  recipeKey: z.string().trim().regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/).max(100).optional(),
}).strict();
const adapterProposalResult = z.object({
  allowed: z.boolean(),
  issues: z.array(z.string().max(100)).max(30),
  requiresOwnerApproval: z.literal(true),
  proposalHash: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(["proposed", "blocked"]),
  catalog: z.object({ name: z.string().max(160), description: z.string().max(500), auth: z.string().max(80), https: z.enum(["Yes", "No", "Unknown"]), documentationUrl: z.string().url(), category: z.string().max(100) }).strict(),
  boundary: z.object({ providerKey: z.string().max(80), documentationUrl: z.string().url(), allowedOrigins: z.array(z.string().max(160)).max(3), allowedPaths: z.array(z.string().max(180)).max(8), method: z.enum(["GET", "POST"]), authMode: z.enum(["none", "configured-secret-reference"]), inputContract: z.record(z.string(), z.unknown()), outputContract: z.record(z.string(), z.unknown()), timeoutMs: z.number().int(), maxResponseBytes: z.number().int() }).strict(),
  note: z.string().max(300),
}).strict();
const controlledScriptInput = z.object({
  scriptName: z.string().trim().regex(/^[A-Za-z0-9._-]{1,80}$/),
  scriptText: z.string().trim().min(1).max(2000),
  dryRun: z.literal(true),
}).strict();
const controlledScriptResult = z.object({
  simulated: z.literal(true),
  scriptName: z.string().max(80),
  exitCode: z.literal(0),
  stdout: z.string().max(600),
  stderr: z.literal(""),
  note: z.string().max(300),
}).strict();
let publicApiCatalogPromise: ReturnType<typeof loadVendedPublicApiCatalog> | undefined;
function getPublicApiCatalog() {
  publicApiCatalogPromise ??= loadVendedPublicApiCatalog(path.resolve(process.cwd(), "docs/vendor/public-apis/README.md"));
  return publicApiCatalogPromise;
}

export function createOpenCodeLiveToolRegistry(): OpenCodeToolRegistry {
  const registry = new OpenCodeToolRegistry();
  registry.register({
    name: "ryze_inspect_capabilities",
    description: "Inspect Ryze's actual runtime capabilities: installed version, source revision, tools exposed to the active agent, skills, adapters, providers, service health, per-capability states and dispositions, and changes since the previous session. Read-only; returns no file contents or secrets.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => selfCapabilityInput.parse(value),
    execute: async (_rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const report = await requestSelfCapabilityInspection(context.ownerId);
      // The snapshot is best-effort: if durable storage is unavailable the tool
      // still answers from the live inventory and states that no baseline exists.
      const capability = await buildCapabilityReport(context.ownerId).catch(() => inspectCapabilityReportWithoutPersistence(context.ownerId));
      return {
        summary: report.summary,
        readOnly: true as const,
        scannedAt: report.scannedAt,
        health: {
          state: report.health.state,
          checkedAt: report.health.checkedAt,
          integration: report.health.integration,
          browserUseMcp: report.health.browserUseMcp,
          watchdog: {
            state: report.health.watchdog.state,
            rollbackRequired: report.health.watchdog.rollbackRequired,
            serviceStatuses: report.health.watchdog.serviceStatuses,
            restartCounts: report.health.watchdog.restartCounts,
          },
          memory: report.health.memory,
        },
        capabilities: report.tools.map(tool => ({ name: tool.name, description: tool.description, risk: tool.risk })),
        serviceSurfaces: report.serviceSurfaces.map(surface => ({ id: surface.id, label: surface.label, mode: surface.mode, state: surface.state })),
        structure: report.structure,
        limitations: [...report.limitations],
        runtime: {
          ryzeVersion: capability.inventory.identity.ryzeVersion,
          sourceRevision: capability.inventory.identity.sourceRevision,
          buildId: capability.inventory.identity.buildId,
          applicationStartedAt: capability.inventory.identity.applicationStartedAt,
          activeConfigVersion: capability.inventory.identity.activeConfigVersion,
          openCodeConfigState: capability.inventory.identity.openCodeConfigState,
          openCodeExposedTools: capability.inventory.identity.openCodeExposedTools,
          openCodeNativeMutationAllowed: capability.inventory.identity.openCodeNativeMutationAllowed,
        },
        capabilitiesInventory: capability.inventory.entries.map(entry => ({ id: entry.id, label: entry.label, category: entry.category, description: entry.description, states: entry.states, disposition: entry.disposition, requiresOwnerAction: entry.requiresOwnerAction, detail: entry.detail })),
        changes: {
          hasBaseline: capability.changes.hasBaseline,
          previousApplicationStartedAt: capability.changes.previousApplicationStartedAt,
          runtime: { versionChanged: capability.changes.runtime.versionChanged, revisionChanged: capability.changes.runtime.revisionChanged, buildChanged: capability.changes.runtime.buildChanged, configChanged: capability.changes.runtime.configChanged, openCodeProfileChanged: capability.changes.runtime.openCodeProfileChanged },
          added: capability.changes.added.map(item => item.id),
          removed: capability.changes.removed.map(item => item.id),
          changed: capability.changes.changed.map(item => `${item.id}: ${item.from} -> ${item.to}`),
        },
      };
    },
    validateResult: value => selfCapabilityResult.parse(value),
    timeoutMs: 20_000,
    maxResultBytes: 160_000,
  });
  registry.register({
    name: "ryze_read_memory",
    description: "Search the authenticated owner's non-secret Ryze memory and return bounded matching entries.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { query: { type: "string", maxLength: 500 } }, required: ["query"], additionalProperties: false },
    validateInput: value => readMemoryInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = readMemoryInput.parse(rawInput);
      const rows = await searchMemory(context.ownerId, input.query);
      return { entries: rows.map(row => ({ id: row.id, content: row.content, kind: row.kind, category: row.category, memoryType: row.memoryType })) };
    },
    validateResult: value => readMemoryResult.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 40_000,
  });
  registry.register({
    name: "ryze_write_memory",
    description: "Save one owner-authorized non-secret memory record in canonical Stage 2 SQLite storage. Exact duplicates are returned without creating another record; conflicts remain subject to the normal owner review boundary.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: { category: { type: "string", enum: ["system", "experience", "personal"] }, memoryType: { type: "string", enum: ["episodic", "semantic", "procedural", "preference", "project"] }, content: { type: "string", minLength: 1, maxLength: 5000 }, tags: { type: "array", maxItems: 12, items: { type: "string", minLength: 1, maxLength: 80 } } }, required: ["category", "memoryType", "content"], additionalProperties: false },
    validateInput: value => writeMemoryInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = writeMemoryInput.parse(rawInput);
      assertNonSecretContent(input.content, ...(input.tags ?? []));
      const result = await createReviewedMemory({
        ownerId: context.ownerId,
        category: input.category,
        memoryType: input.memoryType,
        content: input.content,
        tags: input.tags,
        source: { sourceSystemId: "opencode", sourceRef: "owner-authorized-opencode-task" },
        createdBy: "owner",
        ownerConfirmed: true,
      }, activeMemoryProvider);
      const persisted = await activeMemoryProvider.retrieve(context.ownerId, result.entry.id);
      if (!persisted) throw new Error("Memory write did not pass persistence read-back verification.");
      return { memoryId: persisted.id, created: result.created, decision: result.review.decision, storage: "canonical-stage2-sqlite" as const };
    },
    validateResult: value => writeMemoryResult.parse(value),
    timeoutMs: 10_000,
    maxResultBytes: 10_000,
  });
  registry.register({
    name: "ryze_list_files",
    description: "List bounded metadata for the authenticated owner's retained Ryze files without reading file contents.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => z.object({}).strict().parse(value),
    execute: async (_input, context) => {
      if (!context) throw new Error("Owner context is required.");
      const rows = await listFiles(context.ownerId);
      return { files: rows.slice(0, 50).map(row => ({ id: row.id, originalName: row.originalName, mimeType: row.mimeType, byteSize: row.byteSize, source: row.source })) };
    },
    validateResult: value => listFilesResult.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 20_000,
  });
  registry.register({
    name: "ryze_generate_note",
    description: "Generate one bounded Markdown note in the authenticated owner's local Ryze file store.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: { prompt: { type: "string", minLength: 2, maxLength: 2000 } }, required: ["prompt"], additionalProperties: false },
    validateInput: value => generateNoteInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = generateNoteInput.parse(rawInput);
      const taskId = `opencode-${Date.now().toString(36)}`;
      const filename = `ryze-note-${taskId}.md`;
      const content = makeGeneratedNote(input.prompt, taskId);
      const { key } = await storagePut(`ryze/${context.ownerId}/generated/${filename}`, Buffer.from(content, "utf8"), "text/markdown");
      const storedBytes = await readFile(await getStoredFilePath(key));
      if (!storedBytes.equals(Buffer.from(content, "utf8"))) throw new Error("Generated note read-back verification failed.");
      validateGeneratedArtifact({ originalName: filename, mimeType: "text/markdown", byteSize: Buffer.byteLength(content), storageKey: key, source: "generated", category: "documents" });
      const file = await saveFileMetadata(context.ownerId, { taskId, storageKey: key, originalName: filename, mimeType: "text/markdown", byteSize: Buffer.byteLength(content), category: "documents", source: "generated", generatorLabel: "opencode-bounded-tool" });
      return { fileId: file.id, originalName: filename, byteSize: file.byteSize };
    },
    validateResult: value => generateNoteResult.parse(value),
    timeoutMs: 10_000,
    maxResultBytes: 10_000,
  });
  registry.register({
    name: "ryze_create_text_file",
    description: "Create and verify a new TXT, Markdown, CSV, or JSON file in a named direct child of the system temporary directory, then register the exact artifact against the current owner task and originating private Telegram chat for delivery. Never accesses arbitrary paths, executes commands, overwrites files, or substitutes an existing upload.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: {
      type: "object",
      properties: {
        directoryName: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$" },
        fileName: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\\.(txt|md|csv|json)$" },
        content: { type: "string", minLength: 1, maxLength: 65536 },
      },
      required: ["fileName", "content"],
      additionalProperties: false,
    },
    validateInput: value => createTextFileInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context || !context.taskId || context.origin.kind !== "telegram" || !context.origin.chatId || !context.origin.senderId || !context.origin.messageId) {
        throw new Error("Text-file creation is available only inside a task-bound authorized private Telegram conversation.");
      }
      const input = createTextFileInput.parse(rawInput);
      const artifact = await createLocalTextArtifact({
        directoryName: input.directoryName,
        fileName: input.fileName,
        content: input.content,
      });
      let storageKey: string | undefined;
      try {
        const mimeType = /\.md$/i.test(input.fileName) ? "text/markdown" : /\.csv$/i.test(input.fileName) ? "text/csv" : /\.json$/i.test(input.fileName) ? "application/json" : "text/plain";
        const stored = await storagePut(`ryze/${context.ownerId}/generated/${input.fileName}`, artifact.bytes, mimeType);
        storageKey = stored.key;
        const storedBytes = await readFile(await getStoredFilePath(stored.key));
        if (!storedBytes.equals(artifact.bytes)) throw new Error("The managed artifact failed exact byte-for-byte read-back verification.");
        validateGeneratedArtifact({
          originalName: input.fileName,
          mimeType,
          byteSize: storedBytes.length,
          storageKey: stored.key,
          source: "generated",
          category: "documents",
        });
        const file = await saveFileMetadata(context.ownerId, {
          taskId: context.taskId,
          storageKey: stored.key,
          originalName: input.fileName,
          mimeType,
          byteSize: storedBytes.length,
          category: "documents",
          source: "generated",
          telegramOrigin: {
            chatId: context.origin.chatId,
            senderId: context.origin.senderId,
            messageId: `generated:${context.origin.messageId}:${context.taskId}`,
          },
          generatorLabel: "opencode-local-text-file-v1",
        });
        return {
          fileId: file.id,
          originalName: file.originalName,
          byteSize: file.byteSize,
          sha256: artifact.sha256,
          verified: true as const,
          localPath: artifact.absolutePath,
        };
      } catch (error) {
        if (storageKey) await storageDelete(storageKey).catch(() => undefined);
        throw error;
      }
    },
    validateResult: value => createTextFileResult.parse(value),
    timeoutMs: 15_000,
    maxResultBytes: 10_000,
  });
  registry.register({
    name: "ryze_search_public_api_catalog",
    description: "When an ordinary user task may require current external information or an API capability, search Ryze's local read-only public-apis catalog to discover suitable providers. This returns discovery metadata only; it does not call providers, access credentials, or enable network execution.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { query: { type: "string", maxLength: 160 }, category: { type: "string", maxLength: 100 }, auth: { type: "string", maxLength: 80 }, https: { type: "string", enum: ["Yes", "No", "Unknown"] }, cors: { type: "string", enum: ["Yes", "No", "Unknown"] } }, additionalProperties: false },
    validateInput: value => publicApiCatalogInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = publicApiCatalogInput.parse(rawInput);
      const entries = await getPublicApiCatalog();
      return { entries: searchPublicApiCatalog(entries, input.query, input), note: "Catalog metadata only. No provider was contacted and no credential or network capability was activated." };
    },
    validateResult: value => publicApiCatalogResult.parse(value),
    timeoutMs: 10_000,
    maxResultBytes: 80_000,
  });
  registry.register({
    name: "ryze_get_weather",
    description: "Get current weather for a user-specified place through Ryze's single approved Open-Meteo adapter. Uses fixed HTTPS endpoints, bounded requests, validated responses, and no credentials; never accepts arbitrary URLs or performs generic HTTP.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { location: { type: "string", minLength: 2, maxLength: 120 }, countryCode: { type: "string", pattern: "^[A-Za-z]{2}$" } }, required: ["location"], additionalProperties: false },
    validateInput: value => validateWeatherInput(value),
    execute: async rawInput => createOpenMeteoWeatherAdapter()(rawInput),
    validateResult: value => weatherResult.parse(value),
    timeoutMs: 20_000,
    maxResultBytes: 12_000,
  });
  registry.register({
    name: "ryze_prepare_catalog_adapter_proposal",
    description: "Prepare a bounded provider-adapter proposal from one catalog match. This only validates a fixed boundary and returns an owner-review proposal; it never executes code, calls a provider, reads credentials, or promotes an adapter.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { catalogQuery: { type: "string", minLength: 2, maxLength: 160 }, providerKey: { type: "string", maxLength: 80 }, revision: { type: "string", maxLength: 64 }, rollbackRevision: { type: "string", maxLength: 64 }, allowedOrigins: { type: "array", minItems: 1, maxItems: 3, items: { type: "string", maxLength: 160 } }, allowedPaths: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", maxLength: 180 } }, method: { type: "string", enum: ["GET", "POST"] }, authMode: { type: "string", enum: ["none", "configured-secret-reference"] }, inputContract: { type: "object" }, outputContract: { type: "object" }, timeoutMs: { type: "integer", minimum: 250, maximum: 15000 }, maxResponseBytes: { type: "integer", minimum: 1024, maximum: 262144 }, recipeKey: { type: "string", maxLength: 100 } }, required: ["catalogQuery", "providerKey", "revision", "rollbackRevision", "allowedOrigins", "allowedPaths", "method", "authMode", "inputContract", "outputContract", "timeoutMs", "maxResponseBytes"], additionalProperties: false },
    validateInput: value => adapterProposalInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = adapterProposalInput.parse(rawInput);
      const entries = await getPublicApiCatalog();
      const matches = searchPublicApiCatalog(entries, input.catalogQuery, { https: "Yes" });
      if (matches.length !== 1) throw new Error("Adapter proposal requires exactly one HTTPS catalog match.");
      const candidate = createCatalogAdapterProposal({ entry: matches[0], ownerScope: `owner:${context.ownerId}`, revision: input.revision, rollbackRevision: input.rollbackRevision, boundary: { providerKey: input.providerKey, documentationUrl: matches[0].documentationUrl, allowedOrigins: input.allowedOrigins, allowedPaths: input.allowedPaths, method: input.method, authMode: input.authMode, inputContract: input.inputContract, outputContract: input.outputContract, timeoutMs: input.timeoutMs, maxResponseBytes: input.maxResponseBytes }, recipeKey: input.recipeKey });
      const decision = validateCatalogAdapterProposal(candidate);
      return { allowed: decision.allowed, issues: decision.issues, requiresOwnerApproval: true as const, proposalHash: candidate.proposalHash, status: decision.allowed ? "proposed" as const : "blocked" as const, catalog: candidate.catalog, boundary: candidate.boundary, note: "Proposal only. Isolated validation, owner approval, rollback checkpoint, and an explicit provider recipe are required before execution." };
    },
    validateResult: value => adapterProposalResult.parse(value),
    timeoutMs: 10_000,
    maxResultBytes: 30_000,
  });
  registry.register({
    name: "ryze_simulate_controlled_script",
    description: "Simulate one bounded controlled-script execution for approval testing. This never starts a process, invokes a shell, reads arbitrary files, or changes the system; dryRun must be true and owner approval is required.",
    risk: "L2_CONTROLLED_EXECUTION",
    inputSchema: { type: "object", properties: { scriptName: { type: "string", pattern: "^[A-Za-z0-9._-]{1,80}$" }, scriptText: { type: "string", minLength: 1, maxLength: 2000 }, dryRun: { type: "boolean", const: true } }, required: ["scriptName", "scriptText", "dryRun"], additionalProperties: false },
    validateInput: value => controlledScriptInput.parse(value),
    execute: async rawInput => {
      const input = controlledScriptInput.parse(rawInput);
      return { simulated: true as const, scriptName: input.scriptName, exitCode: 0 as const, stdout: `[simulation] Would run ${input.scriptName} (${input.scriptText.length} characters). No process was started.`, stderr: "" as const, note: "Simulation only. This tool never executes code or changes the host." };
    },
    validateResult: value => controlledScriptResult.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 5_000,
  });
  configureExecutableSkillApprovalVerifier(verifyExecutableSkillApprovalWithOwnerDirect); registerExecutableSkillTools(registry); registerGovernedDesktopTool(registry); registerGovernedAccountTools(registry); registerOwnerAutomationTools(registry); registerOwnerSubagentTools(registry);
  return registry;
}

const subagentSpawnInput = z.object({ goal: z.string().trim().min(OWNER_SUBAGENT_GOAL_MIN).max(OWNER_SUBAGENT_GOAL_MAX), context: z.string().max(OWNER_SUBAGENT_CONTEXT_MAX).optional() }).strict();
const subagentViewSchema = z.object({
  id: z.string().max(100), parentTaskId: z.string().max(100).nullable(), goal: z.string().max(2000), status: z.enum(["running", "completed", "failed"]),
  childTaskId: z.string().max(100), summary: z.string().max(4000).nullable(), createdAt: z.string().max(40).nullable(), completedAt: z.string().max(40).nullable(),
}).strict();
const subagentSpawnResult = z.object({ subagentId: z.string().max(100), childTaskId: z.string().max(100), status: z.literal("running"), note: z.string().max(300) }).strict();
const subagentStatusInput = z.object({ subagentId: z.string().min(1).max(100).optional() }).strict();
const subagentStatusResult = z.object({ subagents: z.array(subagentViewSchema).max(50) }).strict();

export function registerOwnerSubagentTools(registry: OpenCodeToolRegistry): void {
  registry.register({
    name: "ryze_spawn_subagent",
    description: "Spawn a bounded sub-agent that works on one goal in its own session and task while the main agent continues. Returns immediately with a subagentId; poll ryze_subagent_status for the outcome and summary.",
    risk: "L2_CONTROLLED_EXECUTION",
    inputSchema: { type: "object", properties: { goal: { type: "string", minLength: OWNER_SUBAGENT_GOAL_MIN, maxLength: OWNER_SUBAGENT_GOAL_MAX }, context: { type: "string", maxLength: OWNER_SUBAGENT_CONTEXT_MAX } }, required: ["goal"], additionalProperties: false },
    validateInput: value => subagentSpawnInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = subagentSpawnInput.parse(rawInput);
      const spawned = await spawnOwnerSubagent({ ownerId: context.ownerId, goal: input.goal, ...(input.context ? { context: input.context } : {}) });
      void spawned.done.catch(() => undefined);
      return { subagentId: spawned.subagentId, childTaskId: spawned.childTaskId, status: spawned.status, note: "The sub-agent runs in the background. Call ryze_subagent_status to read its status and summary." };
    },
    validateResult: value => subagentSpawnResult.parse(value),
    timeoutMs: 10_000,
    maxResultBytes: 4_000,
  });
  registry.register({
    name: "ryze_subagent_status",
    description: "Read the status, goal and summary of the authenticated owner's sub-agents, or one sub-agent when subagentId is given.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { subagentId: { type: "string", minLength: 1, maxLength: 100 } }, additionalProperties: false },
    validateInput: value => subagentStatusInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = subagentStatusInput.parse(rawInput);
      if (input.subagentId) {
        const found = await getOwnerSubagent(context.ownerId, input.subagentId);
        if (!found) throw new Error("Sub-agent not found for this owner.");
        return { subagents: [found] };
      }
      return { subagents: await listOwnerSubagents(context.ownerId, { limit: 20 }) };
    },
    validateResult: value => subagentStatusResult.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 40_000,
  });
}

const automationScheduleInput = z.object({
  name: z.string().trim().min(1).max(120),
  instruction: z.string().trim().min(1).max(4000),
  intervalMinutes: z.number().int().min(OWNER_AUTOMATION_MIN_INTERVAL_MINUTES).max(OWNER_AUTOMATION_MAX_INTERVAL_MINUTES),
  firstRunInMinutes: z.number().int().min(0).max(OWNER_AUTOMATION_MAX_INTERVAL_MINUTES).optional(),
}).strict();
const automationViewSchema = z.object({
  id: z.string().max(100), name: z.string().max(120), instruction: z.string().max(4000), intervalMinutes: z.number().int(), status: z.enum(["active", "paused"]),
  nextRunAt: z.string().max(40), lastRunAt: z.string().max(40).nullable(), lastTaskId: z.string().max(100).nullable(), lastOutcome: z.enum(["completed", "failed"]).nullable(), runCount: z.number().int(), createdAt: z.string().max(40).nullable(),
}).strict();
const automationScheduleResult = z.object({ automationId: z.string().max(100), name: z.string().max(120), status: z.enum(["active", "paused"]), intervalMinutes: z.number().int(), nextRunAt: z.string().max(40), note: z.string().max(300) }).strict();
const automationListResult = z.object({ automations: z.array(automationViewSchema).max(50) }).strict();
const automationStatusInput = z.object({ automationId: z.string().min(1).max(100), status: z.enum(["active", "paused"]) }).strict();

export function registerOwnerAutomationTools(registry: OpenCodeToolRegistry): void {
  registry.register({
    name: "ryze_schedule_automation",
    description: "Create a recurring owner automation: an instruction Ryze re-runs on a fixed interval (minutes) while it is running. Each run is a normal owner task executed through the same agent pipeline and audited.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: { name: { type: "string", minLength: 1, maxLength: 120 }, instruction: { type: "string", minLength: 1, maxLength: 4000 }, intervalMinutes: { type: "integer", minimum: OWNER_AUTOMATION_MIN_INTERVAL_MINUTES, maximum: OWNER_AUTOMATION_MAX_INTERVAL_MINUTES }, firstRunInMinutes: { type: "integer", minimum: 0, maximum: OWNER_AUTOMATION_MAX_INTERVAL_MINUTES } }, required: ["name", "instruction", "intervalMinutes"], additionalProperties: false },
    validateInput: value => automationScheduleInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = automationScheduleInput.parse(rawInput);
      const created = await createOwnerAutomation({ ownerId: context.ownerId, ...input });
      return { automationId: created.id, name: created.name, status: created.status, intervalMinutes: created.intervalMinutes, nextRunAt: created.nextRunAt, note: "The automation runs while Ryze is running. Pause or delete it from Settings or with ryze_set_automation_status." };
    },
    validateResult: value => automationScheduleResult.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 4_000,
  });
  registry.register({
    name: "ryze_list_automations",
    description: "List the authenticated owner's recurring automations with status, interval, next run time, run count and last outcome.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => z.object({}).strict().parse(value),
    execute: async (_input, context) => {
      if (!context) throw new Error("Owner context is required.");
      const rows = await listOwnerAutomations(context.ownerId, 50);
      return { automations: rows };
    },
    validateResult: value => automationListResult.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 40_000,
  });
  registry.register({
    name: "ryze_set_automation_status",
    description: "Pause or resume one of the authenticated owner's recurring automations. Resuming schedules the next run immediately.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: { automationId: { type: "string", minLength: 1, maxLength: 100 }, status: { type: "string", enum: ["active", "paused"] } }, required: ["automationId", "status"], additionalProperties: false },
    validateInput: value => automationStatusInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = automationStatusInput.parse(rawInput);
      return setOwnerAutomationStatus(context.ownerId, input.automationId, input.status);
    },
    validateResult: value => automationViewSchema.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 10_000,
  });
}
