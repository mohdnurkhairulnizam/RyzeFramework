#!/usr/bin/env node
/**
 * One-shot Windows-only accelerated synthetic retention verification.
 * Uses only a generated TEMP root and never loads dotenv or the normal Ryze profile.
 * Invoke from the RyzeFramework repository root with:
 *   pnpm exec tsx .\scripts\windows\retention-10m-synthetic.ts --confirm-disposable --confirm-scope --owner-authorization-id <final-run-id>
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { access, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Phase = "seed" | "control" | "precheck" | "sweep";
type SyntheticFile = { id: string; storageKey: string; createdAtMs: number };
type RunState = {
  runId: string;
  ownerOpenId: string;
  ownerId: number;
  startAtMs: number;
  memoryId: string;
  markerA: SyntheticFile;
  markerB?: SyntheticFile;
  precheck?: Snapshot;
};
type Snapshot = {
  integrityCheck: string;
  counts: Record<string, number>;
  memoryFingerprint: string;
  identityFingerprint: string;
  usersFingerprint: string;
};

const RETENTION_MS = 10 * 60 * 1000;
const CONTROL_CREATE_AFTER_MS = 8 * 60 * 1000;
const PRECHECK_AFTER_MS = 9 * 60 * 1000;
const POST_EXPIRY_GRACE_MS = 60 * 1000;
const MAX_CHILD_OUTPUT = 16_000;
const SCRIPT_PATH = fileURLToPath(import.meta.url);
const PROJECT_ROOT = process.cwd();
const RETENTION_LABEL = "ACCELERATED_SYNTHETIC_10_MINUTES_NOT_30_DAY_OBSERVATION";
let stopRequested = false;

function assertWindows(): void {
  if (process.platform !== "win32") throw new Error("This runner is Windows-only; no test was started.");
  if (process.versions.node.split(".").map(Number)[0] < 20) throw new Error("Node.js 20 or newer is required; no test was started.");
}

function sha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function waitUntil(targetMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (stopRequested) {
        reject(new Error("operator_interrupted"));
        return;
      }
      const remaining = targetMs - Date.now();
      if (remaining <= 0) {
        resolve();
        return;
      }
      setTimeout(tick, Math.min(1000, remaining));
    };
    tick();
  });
}

function safeChildEnvironment(tempRoot: string, runId: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  const allow = [
    "PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE",
    "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)", "ComSpec",
    "PATHEXT", "HOME",
  ];
  for (const key of allow) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  Object.assign(env, {
    CI: "1",
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    NODE_ENV: "test",
    RYZE_DATA_DIR: tempRoot,
    RYZE_DATABASE_PATH: path.join(tempRoot, "data", "synthetic-retention.sqlite"),
    RYZE_STORAGE_DIR: path.join(tempRoot, "files"),
    RYZE_LOCAL_OWNER_OPEN_ID: `retention-synthetic-${runId}`,
    RYZE_LOCAL_OWNER_NAME: "Synthetic Retention Owner",
    RYZE_MEMPALACE_MODE: "disabled",
    RYZE_MEMPALACE_SEARCH_DERIVED: "false",
  });
  return env;
}

async function assertWorkspace(tempRoot: string, runId: string, mustBeEmpty = false): Promise<void> {
  const realTemp = await realpath(os.tmpdir());
  const realRoot = await realpath(tempRoot);
  const expectedPrefix = `ryze-retention-10m-${runId}`;
  const actualName = path.basename(realRoot);
  if (realRoot !== tempRoot || path.dirname(realRoot) !== realTemp ||
      !actualName.startsWith(expectedPrefix) || actualName.length !== expectedPrefix.length + 6) {
    throw new Error("Synthetic workspace path did not match the canonical generated TEMP boundary.");
  }
  for (const target of [path.join(realRoot, "data"), path.join(realRoot, "files")]) {
    const relative = path.relative(realRoot, target);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error("A synthetic data path escaped the generated workspace.");
    }
  }
  if (mustBeEmpty && (await (await import("node:fs/promises")).readdir(realRoot)).length !== 0) {
    throw new Error("The generated synthetic workspace is not empty.");
  }
}

async function runChild(phase: Phase, root: string, runId: string, state?: RunState): Promise<any> {
  const args = ["--import", "tsx", SCRIPT_PATH, "--internal-worker", phase, "--run-id", runId, "--root", root];
  if (state) args.push("--state", Buffer.from(JSON.stringify(state), "utf8").toString("base64url"));
  const childEnv = safeChildEnvironment(root, runId);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: PROJECT_ROOT,
      env: childEnv,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    let stdout = "";
    let settled = false;
    let stopReason: string | null = null;
    const timer = setTimeout(() => {
      stopReason = `${phase}_worker_timeout`;
      child.kill();
    }, 120_000);
    const cancelPoll = setInterval(() => {
      if (!stopRequested || stopReason) return;
      stopReason = `${phase}_worker_cancelled`;
      child.kill();
    }, 200);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout = `${stdout}${chunk.toString("utf8")}`.slice(0, MAX_CHILD_OUTPUT);
    });
    child.once("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(cancelPoll);
      reject(new Error(`${phase}_worker_start_failed`));
    });
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(cancelPoll);
      if (stopReason) {
        reject(new Error(stopReason));
        return;
      }
      if (code !== 0) {
        reject(new Error(`${phase}_worker_exit_${String(code)}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch {
        reject(new Error(`${phase}_worker_result_invalid`));
      }
    });
  });
}

async function workerSnapshot(databasePath: string): Promise<Snapshot> {
  const Database = (await import("better-sqlite3")).default;
  const db = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const integrityCheck = db.pragma("integrity_check", { simple: true }) as string;
    const tables = ["users", "ryze_files", "ryze_memory", "ryze_system_memory", "ryze_identity_profiles"];
    const counts: Record<string, number> = {};
    for (const table of tables) {
      counts[table] = Number(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count);
    }
    const memoryRows = db.prepare("SELECT id, userId, memoryType, content, tags, sourceSystemId, branchId, createdBy, version, status, sensitivity, syncStatus FROM ryze_system_memory ORDER BY id").all();
    const identityRows = db.prepare("SELECT id, userId, name, role, description, communicationStyle, workingPrinciples, version FROM ryze_identity_profiles ORDER BY id").all();
    const userRows = db.prepare("SELECT id, openId, role FROM users ORDER BY id").all();
    return {
      integrityCheck,
      counts,
      memoryFingerprint: sha256(memoryRows),
      identityFingerprint: sha256(identityRows),
      usersFingerprint: sha256(userRows),
    };
  } finally {
    db.close();
  }
}

async function loadWorkerModules() {
  // Dynamic imports ensure the generated, reduced environment is applied first.
  const [db, storage, retention, policyModule, envModule] = await Promise.all([
    import("../../server/db"),
    import("../../server/storage"),
    import("../../server/fileRetention"),
    import("../../shared/fileRetention"),
    import("../../server/_core/env"),
  ]);
  if (policyModule.FILE_RETENTION_DAYS !== 30 || policyModule.FILE_RETENTION_MS !== 30 * 24 * 60 * 60 * 1000) {
    throw new Error("Production retention default was not 30 days in the synthetic worker.");
  }
  const expectedData = path.resolve(process.env.RYZE_DATA_DIR || "");
  if (path.resolve(envModule.ENV.localDataDir) !== expectedData ||
      path.resolve(envModule.ENV.databasePath) !== path.join(expectedData, "data", "synthetic-retention.sqlite") ||
      path.resolve(envModule.ENV.storageDir) !== path.join(expectedData, "files")) {
    throw new Error("Resolved database or storage path escaped the explicit synthetic root.");
  }
  return { db, storage, retention, policyModule, envModule };
}

async function worker(phase: Phase, root: string, runId: string, state?: RunState): Promise<unknown> {
  assertWindows();
  await assertWorkspace(root, runId, phase === "seed");
  const { db, storage, retention, policyModule, envModule } = await loadWorkerModules();
  const testPolicy = policyModule.createFileRetentionPolicy(RETENTION_MS);
  const databasePath = envModule.ENV.databasePath;
  try {
    if (phase === "seed") {
      await db.getDb();
      const owner = await db.ensureLocalOwner();
      const memory = await db.createSystemMemory(owner.id, {
        memoryType: "semantic",
        content: `Synthetic retention smoke ${runId}`,
        tags: ["synthetic", "retention-test"],
      });
      const { key } = await storage.storagePut(`retention-test/${runId}/expired.txt`, `synthetic expired marker ${runId}\n`, "text/plain");
      const file = await db.saveFileMetadata(owner.id, {
        storageKey: key,
        originalName: "expired-synthetic-marker.txt",
        mimeType: "text/plain",
        byteSize: Buffer.byteLength(`synthetic expired marker ${runId}\n`),
        category: "uploads",
        source: "upload",
      });
      const savedFile = await db.getFileForDeletion(file.id, owner.id);
      if (!savedFile) throw new Error("Synthetic expired marker metadata was not persisted.");
      const now = Date.now();
      if (Math.abs(savedFile.createdAt.getTime() - now) > 60_000) throw new Error("Synthetic marker timestamp was not current.");
      await db.closeDb();
      return {
        runId,
        ownerOpenId: owner.openId,
        ownerId: owner.id,
        startAtMs: savedFile.createdAt.getTime(),
        memoryId: memory.id,
        markerA: { id: file.id, storageKey: key, createdAtMs: savedFile.createdAt.getTime() },
      } satisfies RunState;
    }

    if (!state || state.runId !== runId) throw new Error("Synthetic phase state did not match the run.");
    await db.getDb();
    const owner = await db.getUserByOpenId(state.ownerOpenId);
    if (!owner || owner.id !== state.ownerId) throw new Error("Synthetic owner did not match the run state.");

    if (phase === "control") {
      const markerText = `synthetic current control ${runId}\n`;
      const { key } = await storage.storagePut(`retention-test/${runId}/control.txt`, markerText, "text/plain");
      const file = await db.saveFileMetadata(owner.id, {
        storageKey: key,
        originalName: "current-control-marker.txt",
        mimeType: "text/plain",
        byteSize: Buffer.byteLength(markerText),
        category: "uploads",
        source: "upload",
      });
      const savedFile = await db.getFileForDeletion(file.id, owner.id);
      if (!savedFile) throw new Error("Synthetic control marker metadata was not persisted.");
      await db.closeDb();
      return { ...state, markerB: { id: file.id, storageKey: key, createdAtMs: savedFile.createdAt.getTime() } } satisfies RunState;
    }

    if (!state.markerB) throw new Error("Synthetic control marker is missing.");
    const markerA = await db.getFileForUser(state.markerA.id, owner.id, testPolicy);
    const markerB = await db.getFileForUser(state.markerB.id, owner.id, testPolicy);
    if (phase === "precheck") {
      if (Date.now() - state.markerA.createdAtMs >= RETENTION_MS || !markerA || !markerB) {
        throw new Error("Pre-expiry check did not preserve both synthetic markers.");
      }
      const dashboard = await db.getDashboard(owner.id, testPolicy);
      const memoryRows = await db.listSystemMemory(owner.id);
      const memory = memoryRows.find((row) => row.id === state.memoryId);
      if (!dashboard.files.some((row) => row.id === state.markerA.id) ||
          !dashboard.files.some((row) => row.id === state.markerB!.id) || !memory) {
        throw new Error("Synthetic dashboard or Memory Vault data was incomplete before expiry.");
      }
      await db.closeDb();
      return { ...state, precheck: await workerSnapshot(databasePath) } satisfies RunState;
    }

    if (phase === "sweep") {
      if (!state.precheck || Date.now() - state.markerA.createdAtMs < RETENTION_MS + POST_EXPIRY_GRACE_MS) {
        throw new Error("The expired marker has not passed the 10-minute TTL plus grace period.");
      }
      const expiredBeforeSweep = policyModule.isFileExpired(state.markerA.createdAtMs, Date.now(), testPolicy);
      const expiredMetadataBeforeSweep = await db.getFileForDeletion(state.markerA.id, owner.id);
      if (!expiredBeforeSweep || markerA || !expiredMetadataBeforeSweep || !markerB) {
        throw new Error("Sweep preconditions were not met.");
      }
      const service = retention.createFileRetentionService(testPolicy);
      const deletedCount = await service.runStartupSweep();
      const expiredAfter = await db.getFileForUser(state.markerA.id, owner.id, testPolicy);
      const expiredMetadata = await db.getFileForDeletion(state.markerA.id, owner.id);
      const controlAfter = await db.getFileForUser(state.markerB.id, owner.id, testPolicy);
      const dashboard = await db.getDashboard(owner.id, testPolicy);
      const memoryRows = await db.listSystemMemory(owner.id);
      const memory = memoryRows.find((row) => row.id === state.memoryId);
      let expiredBytesAbsent = false;
      try {
        await storage.getStoredFilePath(state.markerA.storageKey);
      } catch {
        expiredBytesAbsent = true;
      }
      const controlPath = await storage.getStoredFilePath(state.markerB.storageKey);
      const controlBytesPresent = Boolean(controlPath);
      const dashboardCorrect = !dashboard.files.some((row) => row.id === state.markerA.id) &&
        dashboard.files.some((row) => row.id === state.markerB!.id);
      const memoryVaultCorrect = Boolean(memory) && memoryRows.length === state.precheck.counts.ryze_system_memory;
      await db.closeDb();
      const finalSnapshot = await workerSnapshot(databasePath);
      const integrityPass = finalSnapshot.integrityCheck === "ok";
      const countsPass = finalSnapshot.counts.users === state.precheck.counts.users &&
        finalSnapshot.counts.ryze_system_memory === state.precheck.counts.ryze_system_memory &&
        finalSnapshot.counts.ryze_files === state.precheck.counts.ryze_files - 1;
      const fingerprintsPass = finalSnapshot.memoryFingerprint === state.precheck.memoryFingerprint &&
        finalSnapshot.identityFingerprint === state.precheck.identityFingerprint &&
        finalSnapshot.usersFingerprint === state.precheck.usersFingerprint;
      return {
        status: deletedCount === 1 && !expiredAfter && !expiredMetadata && expiredBytesAbsent &&
          Boolean(controlAfter) && controlBytesPresent && dashboardCorrect && memoryVaultCorrect &&
          integrityPass && countsPass && fingerprintsPass ? "PASS" : "FAIL",
        runId,
        resultLabel: RETENTION_LABEL,
        productionDefaultDays: policyModule.FILE_RETENTION_DAYS,
        productionDefaultMs: policyModule.FILE_RETENTION_MS,
        effectiveTestRetentionMs: RETENTION_MS,
        actualElapsedSeconds: Number(((Date.now() - state.markerA.createdAtMs) / 1000).toFixed(3)),
        sweepTrigger: "fresh synthetic worker process calling the same startup-sweep routine",
        deletedByStartupSweep: deletedCount,
        checks: {
          markerAAvailableBeforeExpiry: true,
          markerAExpiredAtSweep: expiredBeforeSweep,
          markerAMetadataAbsentAfterSweep: !expiredMetadata,
          markerABytesAbsentAfterSweep: expiredBytesAbsent,
          markerBRemainsAvailable: Boolean(controlAfter) && controlBytesPresent,
          dashboardDataLayerAfterSweepCorrect: dashboardCorrect,
          syntheticMemoryVaultDataLayerAvailableAndUnchanged: memoryVaultCorrect,
          dashboardCheckScope: "getDashboard data-layer response only; no browser UI inspection",
          memoryVaultCheckScope: "synthetic system-memory database records only; no browser UI inspection",
          browserUiOpened: false,
          sqliteIntegrityCheck: finalSnapshot.integrityCheck,
          fileRowsBeforeAfter: [state.precheck.counts.ryze_files, finalSnapshot.counts.ryze_files],
          syntheticMemoryCountBeforeAfter: [state.precheck.counts.ryze_system_memory, finalSnapshot.counts.ryze_system_memory],
          nonFileFingerprintsMatched: fingerprintsPass,
          productionDefaultRemained30Days: policyModule.FILE_RETENTION_DAYS === 30 && policyModule.FILE_RETENTION_MS === 30 * 24 * 60 * 60 * 1000,
        },
        preSweep: state.precheck,
        postSweep: finalSnapshot,
      };
    }
    throw new Error("Unknown synthetic worker phase.");
  } finally {
    await db.closeDb().catch(() => undefined);
  }
}

function initialEvidence(runId: string): Record<string, any> {
  return {
    schemaVersion: 1,
    recordType: "STAGE2_DISPOSABLE_WINDOWS_ACCELERATED_RETENTION",
    status: "INVALID",
    packageIdentity: "RyzeFramework-Windows-Stage2-Retention-10m-Synthetic-20261130-Prep",
    sourceBaselineCommit: "52b97ef4c172e288d7127ed8edea5226d3682e5c",
    resultLabel: RETENTION_LABEL,
    runId,
    authorization: {
      preparationAuthorized: true,
      windowsRunAuthorized: false,
      finalRunConfirmationRequired: true,
      ownerAuthorizationId: null,
    },
    testConfiguration: {
      effectiveTestRetentionMs: RETENTION_MS,
      productionRetentionDefaultDays: 30,
      productionEnvironmentSettingChanged: false,
      testOnlyDurationInjection: true,
      sweepTrigger: "fresh synthetic worker process calling the same startup-sweep routine",
    },
    checks: {
      markerAAvailableBeforeExpiry: false,
      markerAExpiredAtSweep: false,
      markerAMetadataAbsentAfterSweep: false,
      markerABytesAbsentAfterSweep: false,
      markerBRemainsAvailable: false,
      dashboardDataLayerAfterSweepCorrect: false,
      syntheticMemoryVaultDataLayerAvailableAndUnchanged: false,
      dashboardCheckScope: "getDashboard data-layer response only; no browser UI inspection",
      memoryVaultCheckScope: "synthetic system-memory database records only; no browser UI inspection",
      browserUiOpened: false,
      sqliteIntegrityCheck: null,
      nonFileFingerprintsMatched: false,
      productionDefaultRemained30Days: false,
    },
    timing: { actualElapsedSeconds: null, markerACreatedUtc: null, controlMarkerCreatedUtc: null, sweepUtc: null },
    counts: { fileRowsBefore: null, fileRowsAfter: null, syntheticMemoryBefore: null, syntheticMemoryAfter: null },
    fingerprints: { memoryBefore: null, memoryAfter: null, identityBefore: null, identityAfter: null, usersBefore: null, usersAfter: null },
    safetyBoundary: {
      normalRyzeProfileAccessed: false,
      liveDatabaseAccessedOrMutated: false,
      privateBackupOrUserFileAccessed: false,
      dotenvOrCredentialsLoaded: false,
      telegramSessionAccessed: false,
      memPalaceEnabled: false,
      externalProviderContacted: false,
      persistentEnvironmentOrServiceSettingChanged: false,
      productionProcessStartedStoppedOrRestarted: false,
    },
    cleanup: { syntheticChildProcessesStopped: false, temporaryWorkspaceRemoved: false },
    limitation: "Accelerated synthetic evidence only. It is not a literal 30-day observation and does not validate a 30-day uninterrupted Windows run.",
    failurePhase: null,
  };
}

async function exportEvidence(evidence: Record<string, any>, runId: string): Promise<string> {
  const downloads = path.join(os.homedir(), "Downloads");
  await (await import("node:fs/promises")).mkdir(downloads, { recursive: true });
  const output = path.join(downloads, `RyzeFramework-Retention-10m-${runId}.json`);
  await writeFile(output, `${JSON.stringify(evidence, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  return output;
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv[0] === "--internal-worker") {
    const phase = argv[1] as Phase;
    const get = (name: string) => argv[argv.indexOf(name) + 1];
    const root = get("--root");
    const runId = get("--run-id");
    const stateArg = get("--state");
    const state = stateArg ? JSON.parse(Buffer.from(stateArg, "base64url").toString("utf8")) as RunState : undefined;
    const result = await worker(phase, root, runId, state);
    process.stdout.write(JSON.stringify(result));
    return 0;
  }

  assertWindows();
  if (!argv.includes("--confirm-disposable") || !argv.includes("--confirm-scope")) {
    throw new Error("Both --confirm-disposable and --confirm-scope are required; no test was started.");
  }
  const authorizationIndex = argv.indexOf("--owner-authorization-id");
  const ownerAuthorizationId = authorizationIndex >= 0 ? argv[authorizationIndex + 1] : "";
  if (!ownerAuthorizationId || !/^RYZE-RET10M-[A-F0-9-]{8,64}$/.test(ownerAuthorizationId)) {
    throw new Error("A final run-specific owner authorization ID is required; no test was started.");
  }
  if (!(await access(path.join(PROJECT_ROOT, "package.json")).then(() => true, () => false)) ||
      !(await access(path.join(PROJECT_ROOT, "drizzle", "sqlite")).then(() => true, () => false)) ||
      !(await access(path.join(PROJECT_ROOT, "node_modules", "tsx")).then(() => true, () => false))) {
    throw new Error("Run this test from the initialized RyzeFramework repository root with dependencies installed.");
  }
  const runId = randomBytes(8).toString("hex");
  process.on("SIGINT", () => {
    stopRequested = true;
    console.log("Stop requested; cleaning only the generated synthetic TEMP workspace.");
  });
  process.on("SIGTERM", () => {
    stopRequested = true;
  });
  const tempBase = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(tempBase, `ryze-retention-10m-${runId}`));
  await assertWorkspace(root, runId, true);
  const evidence = initialEvidence(runId);
  evidence.authorization = {
    preparationAuthorized: true,
    windowsRunAuthorized: true,
    finalRunConfirmationRequired: false,
    ownerAuthorizationId,
  };
  let phase = "seed";
  let childrenStopped = true;
  let rootRemoved = false;
  try {
    console.log(`Synthetic retention run ID: ${runId}`);
    console.log("Scope: isolated synthetic SQLite/files under TEMP; no normal profile or .env is used.");
    console.log("The production retention setting remains at its 30-day default.");
    let state = await runChild("seed", root, runId) as RunState;
    console.log("Marker A created. Waiting until minute 8 to create the unrelated control marker.");
    await waitUntil(state.markerA.createdAtMs + CONTROL_CREATE_AFTER_MS);
    phase = "control";
    state = await runChild("control", root, runId, state) as RunState;
    console.log("Control marker created. Waiting until minute 9 for the pre-expiry check.");
    await waitUntil(state.markerA.createdAtMs + PRECHECK_AFTER_MS);
    phase = "precheck";
    state = await runChild("precheck", root, runId, state) as RunState;
    if (!state.precheck || state.precheck.integrityCheck !== "ok" || state.precheck.counts.ryze_files !== 2) {
      throw new Error("precheck_invalid");
    }
    console.log("Pre-expiry check passed: both synthetic markers remain accessible.");
    await waitUntil(state.markerA.createdAtMs + RETENTION_MS + POST_EXPIRY_GRACE_MS);
    phase = "sweep";
    const outcome = await runChild("sweep", root, runId, state);
    Object.assign(evidence, outcome);
    evidence.timing = {
      actualElapsedSeconds: outcome.actualElapsedSeconds,
      markerACreatedUtc: new Date(state.markerA.createdAtMs).toISOString(),
      controlMarkerCreatedUtc: state.markerB ? new Date(state.markerB.createdAtMs).toISOString() : null,
      sweepUtc: new Date().toISOString(),
    };
    evidence.counts = {
      fileRowsBefore: state.precheck?.counts.ryze_files ?? null,
      fileRowsAfter: outcome.postSweep?.counts?.ryze_files ?? null,
      syntheticMemoryBefore: state.precheck?.counts.ryze_system_memory ?? null,
      syntheticMemoryAfter: outcome.postSweep?.counts?.ryze_system_memory ?? null,
    };
    evidence.fingerprints = {
      memoryBefore: state.precheck?.memoryFingerprint ?? null,
      memoryAfter: outcome.postSweep?.memoryFingerprint ?? null,
      identityBefore: state.precheck?.identityFingerprint ?? null,
      identityAfter: outcome.postSweep?.identityFingerprint ?? null,
      usersBefore: state.precheck?.usersFingerprint ?? null,
      usersAfter: outcome.postSweep?.usersFingerprint ?? null,
    };
    evidence.cleanup.syntheticChildProcessesStopped = childrenStopped;
  } catch (error) {
    evidence.status = "INVALID";
    evidence.failurePhase = phase;
    evidence.safetyBoundary = { ...evidence.safetyBoundary, syntheticWorkerErrorDetailsOmitted: true };
    console.error(`Synthetic run did not complete at phase ${phase}; no PASS is claimed.`);
  } finally {
    try {
      await assertWorkspace(root, runId);
      await rm(root, { recursive: true, force: true });
      rootRemoved = !(await (await import("node:fs/promises")).stat(root).then(() => true, () => false));
    } catch {
      rootRemoved = false;
    }
    evidence.cleanup = { syntheticChildProcessesStopped: childrenStopped, temporaryWorkspaceRemoved: rootRemoved };
    if (!rootRemoved) evidence.status = "INVALID";
  }
  const output = await exportEvidence(evidence, runId);
  console.log(`Sanitized evidence: ${path.basename(output)}`);
  console.log(`Temporary workspace removed: ${rootRemoved}`);
  console.log(`Accelerated synthetic result: ${evidence.status} (${RETENTION_LABEL}).`);
  return evidence.status === "PASS" && rootRemoved ? 0 : 2;
}

async function runWorkerEntry(): Promise<void> {
  try {
    const code = await main();
    process.exitCode = code;
  } catch (error) {
    // Worker errors intentionally omit exception messages and filesystem paths.
    process.stderr.write("Synthetic worker stopped; detailed exception omitted.\n");
    process.exitCode = 2;
  }
}

void runWorkerEntry();
