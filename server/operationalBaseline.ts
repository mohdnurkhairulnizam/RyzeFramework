import { createHash } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { ENV } from "./_core/env";
import {
  addTaskLog,
  createTask,
  ensureSession,
  saveFileMetadata,
  updateTask,
  getSqliteDatabase,
} from "./db";
import { storagePut } from "./storage";

const execFileAsync = promisify(execFile);

function runQuietProcess(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("exit", code => {
      if (code === 0) resolve();
      else
        reject(new Error(`${command} exited with code ${code ?? "unknown"}.`));
    });
  });
}

type CheckStatus = "PASS" | "WARN" | "FAIL";
export type BaselineCheck = {
  name: string;
  status: CheckStatus;
  detail: string;
};

function stamp() {
  return new Date()
    .toISOString()
    .replace(/[-:TZ.]/g, "")
    .slice(0, 17);
}

function homeDocuments() {
  return path.join(process.env.USERPROFILE || os.homedir(), "Documents");
}

async function copyIfPresent(source: string, destination: string) {
  if (await exists(source)) {
    await mkdir(path.dirname(destination), { recursive: true });
    await cp(source, destination, { recursive: true, force: true });
    return true;
  }
  return false;
}

async function copyCredentialVaultKeys(sourceRoot: string, destinationRoot: string) {
  if (!(await exists(sourceRoot))) return [] as string[];
  const rootInfo = await lstat(sourceRoot);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink())
    throw new Error("Credential vault key directory is not a regular directory.");
  const entries = await readdir(sourceRoot, { withFileTypes: true });
  const copied: string[] = [];
  for (const entry of entries) {
    if (!/^account-vault\.key(?:\.v[1-9]\d*)?$/.test(entry.name)) continue;
    if (!entry.isFile() || entry.isSymbolicLink())
      throw new Error(`Credential vault key is not a regular file: ${entry.name}`);
    const source = path.join(sourceRoot, entry.name);
    if ((await sizeOf(source)) !== 32)
      throw new Error(`Credential vault key has an invalid size: ${entry.name}`);
    await copyIfPresent(source, path.join(destinationRoot, entry.name));
    copied.push(entry.name);
  }
  return copied.sort();
}

async function preserveVaultEnvironmentKey(configPath: string) {
  const value = process.env.RYZE_ACCOUNT_VAULT_KEY;
  if (!value) return false;
  let key: Buffer;
  if (Buffer.byteLength(value, "utf8") === 32) key = Buffer.from(value, "utf8");
  else if (/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    key = Buffer.from(value, "base64");
    if (key.length !== 32 || key.toString("base64") !== value)
      throw new Error("The configured account-vault environment key is invalid; no migration backup was created.");
  } else {
    throw new Error("The configured account-vault environment key is invalid; no migration backup was created.");
  }
  const encoded = key.toString("base64");
  const content = await readFile(configPath, "utf8");
  const assignment = `RYZE_ACCOUNT_VAULT_KEY=${encoded}`;
  const expression = /^[ \t]*(?:export[ \t]+)?RYZE_ACCOUNT_VAULT_KEY=.*$/gm;
  const existsInConfig = /^[ \t]*(?:export[ \t]+)?RYZE_ACCOUNT_VAULT_KEY=.*$/m.test(content);
  const next = existsInConfig
    ? content.replace(expression, assignment)
    : `${content}${content && !content.endsWith("\n") ? "\n" : ""}${assignment}\n`;
  await writeFile(configPath, next, { mode: 0o600 });
  return true;
}

async function exists(target: string) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function sizeOf(target: string): Promise<number> {
  const info = await stat(target);
  if (info.isFile()) return info.size;
  const entries = await readdir(target, { withFileTypes: true });
  let total = 0;
  for (const entry of entries)
    total += await sizeOf(path.join(target, entry.name));
  return total;
}

function boundDiagnosticText(value: string, limit = 8_192) {
  const text = value.trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n...[diagnostic output truncated]`;
}

async function aclReport(targets: string[]) {
  if (process.platform !== "win32")
    return "ACL check skipped: this workflow is intended for Windows; filesystem paths were still verified.";
  const lines: string[] = [];
  for (const target of targets) {
    if (!(await exists(target))) {
      lines.push(`[WARN] Missing path: ${target}`);
      continue;
    }
    try {
      const result = await execFileAsync("icacls.exe", [target], {
        windowsHide: true,
        maxBuffer: 256 * 1024,
      });
      lines.push(`[ACL] ${target}\n${boundDiagnosticText(result.stdout)}`);
    } catch (error) {
      const detail =
        error && typeof error === "object" && "stdout" in error
          ? String(error.stdout)
          : String(error);
      lines.push(
        `[FAIL] icacls failed for ${target}\n${boundDiagnosticText(detail)}`
      );
    }
  }
  return boundDiagnosticText(lines.join("\n"), 32_768);
}

async function protectBackupDirectory(target: string) {
  if (process.platform !== "win32") return;
  const identity =
    (process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : "") +
    (process.env.USERNAME || "");
  if (!identity)
    throw new Error(
      "Windows account identity was not available to protect the backup."
    );
  await runQuietProcess("icacls.exe", [
    target,
    "/inheritance:r",
    "/grant:r",
    `${identity}:(OI)(CI)F`,
    "/T",
    "/C",
  ]);
}

export async function createPrivateBackup() {
  if (!ENV.localMode)
    throw new Error(
      "Private backup is available only in the local Windows build."
    );
  const runStamp = stamp();
  const filesDirectory = ENV.storageDir;
  const installDirectory = process.cwd();
  const envFile = path.join(installDirectory, ".env");
  const localDataRoot = ENV.localDataDir;
  const telegramRoot = path.join(localDataRoot, "telegram-worker");
  const freeLlmApiRoot = path.join(localDataRoot, "freellmapi-sidecar");
  const credentialVaultRoot = path.join(localDataRoot, "keys");
  const servicePreferencesFile = path.join(
    localDataRoot,
    "service-start-preferences.json"
  );
  const backupRoot = path.join(homeDocuments(), "RyzeFramework-backups");
  const backupDirectory = path.join(backupRoot, `Ryze-backup-${runStamp}`);
  await mkdir(backupRoot, { recursive: true });
  await mkdir(path.join(backupDirectory, "data"), { recursive: true });
  await mkdir(path.join(backupDirectory, "config"), { recursive: true });
  await mkdir(path.join(backupDirectory, "telegram", "data"), {
    recursive: true,
  });
  await mkdir(path.join(backupDirectory, "freellmapi"), { recursive: true });
  await protectBackupDirectory(backupRoot);
  await protectBackupDirectory(backupDirectory);
  const sidecarManager = path.join(
    installDirectory,
    "scripts",
    "windows",
    "Manage-FreeLLMAPI.ps1"
  );
  let restartFreeLlmApi = false;
  try {
    if (process.platform === "win32" && (await exists(sidecarManager))) {
      const statusResult = await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          sidecarManager,
          "-Action",
          "Status",
          "-InstallDirectory",
          installDirectory,
        ],
        { windowsHide: true, maxBuffer: 256 * 1024 }
      );
      let sidecarStatus: { running?: boolean };
      try {
        sidecarStatus = JSON.parse(statusResult.stdout.trim());
      } catch {
        throw new Error(
          "Could not safely determine FreeLLMAPI sidecar state; no migration backup was created."
        );
      }
      restartFreeLlmApi = sidecarStatus.running === true;
      if (restartFreeLlmApi)
        await runQuietProcess("powershell.exe", [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          sidecarManager,
          "-Action",
          "Stop",
          "-InstallDirectory",
          installDirectory,
        ]);
    }
    const liveDatabase = await getSqliteDatabase();
    await liveDatabase.backup(
      path.join(backupDirectory, "data", "ryze.sqlite")
    );
    const filesCopied = await copyIfPresent(
      filesDirectory,
      path.join(backupDirectory, "data", "files")
    );
    const configCopied = await copyIfPresent(
      envFile,
      path.join(backupDirectory, "config", "app.env")
    );
    const freeLlmApiDataCopied = await copyIfPresent(
      path.join(freeLlmApiRoot, "data"),
      path.join(backupDirectory, "freellmapi", "data")
    );
    const freeLlmApiConfigCopied = await copyIfPresent(
      path.join(freeLlmApiRoot, "sidecar.env"),
      path.join(backupDirectory, "freellmapi", "sidecar.env")
    );
    const freeLlmApiStateCopied = await copyIfPresent(
      path.join(freeLlmApiRoot, "state.json"),
      path.join(backupDirectory, "freellmapi", "state.json")
    );
    const credentialVaultKeyFiles = await copyCredentialVaultKeys(
      credentialVaultRoot,
      path.join(backupDirectory, "keys")
    );
    const servicePreferencesCopied = await copyIfPresent(
      servicePreferencesFile,
      path.join(backupDirectory, "runtime", "service-start-preferences.json")
    );
    const telegramConfigCopied = await copyIfPresent(
      path.join(telegramRoot, "worker.env"),
      path.join(backupDirectory, "telegram", "worker.env")
    );
    let telegramSessionCopied = false;
    for (const suffix of [
      ".session",
      ".session-wal",
      ".session-shm",
      ".session-journal",
    ]) {
      telegramSessionCopied =
        (await copyIfPresent(
          path.join(telegramRoot, "data", `ryze-user${suffix}`),
          path.join(backupDirectory, "telegram", "data", `ryze-user${suffix}`)
        )) || telegramSessionCopied;
    }
    if (!configCopied)
      throw new Error(
        "The local .env configuration is missing; no usable backup was created."
      );
    const credentialVaultEnvironmentKeyIncluded = await preserveVaultEnvironmentKey(
      path.join(backupDirectory, "config", "app.env")
    );
    const manifest = {
      format: "ryze-private-backup-v3",
      createdAt: new Date().toISOString(),
      warning:
        "Private backup: may contain password hashes, signing secrets, account-vault keys, provider API keys, Telegram session credentials, and personal data. Keep encrypted or otherwise physically protected during transfer.",
      entries: {
        databaseBytes: await sizeOf(
          path.join(backupDirectory, "data", "ryze.sqlite")
        ),
        filesBytes: filesCopied
          ? await sizeOf(path.join(backupDirectory, "data", "files"))
          : 0,
        filesIncluded: filesCopied,
        configIncluded: configCopied,
        telegramConfigIncluded: telegramConfigCopied,
        telegramSessionIncluded: telegramSessionCopied,
        freeLlmApiIncluded:
          freeLlmApiDataCopied &&
          (await exists(path.join(freeLlmApiRoot, "data", "freeapi.db"))) &&
          freeLlmApiConfigCopied,
        freeLlmApiDataBytes: freeLlmApiDataCopied
          ? await sizeOf(path.join(backupDirectory, "freellmapi", "data"))
          : 0,
        freeLlmApiStateIncluded: freeLlmApiStateCopied,
        credentialVaultKeyFiles,
        credentialVaultEnvironmentKeyIncluded,
        servicePreferencesIncluded: servicePreferencesCopied,
      },
    };
    await writeFile(
      path.join(backupDirectory, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      { mode: 0o600 }
    );
    return { backupDirectory, manifest };
  } catch (error) {
    await rm(backupDirectory, { recursive: true, force: true });
    throw error;
  } finally {
    if (restartFreeLlmApi)
      await runQuietProcess("powershell.exe", [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        sidecarManager,
        "-Action",
        "Start",
        "-InstallDirectory",
        installDirectory,
      ]);
  }
}

export async function listPrivateBackups() {
  if (!ENV.localMode) return [];
  const root = path.join(homeDocuments(), "RyzeFramework-backups");
  if (!(await exists(root))) return [];
  const entries = await readdir(root, { withFileTypes: true });
  const backups = [];
  for (const entry of entries) {
    const isBackupFolder = entry.isDirectory() && /^Ryze-backup-/i.test(entry.name);
    const isBackupZip =
      !entry.isDirectory() && /^Ryze-backup-.*\.zip$/i.test(entry.name);
    if (!isBackupFolder && !isBackupZip)
      continue;
    const fullPath = path.join(root, entry.name);
    const info = await stat(fullPath);
    backups.push({
      name: entry.name,
      backupPath: fullPath,
      modifiedAt: info.mtime.toISOString(),
      kind: entry.isDirectory() ? "folder" : "zip",
    });
  }
  return backups.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

export function validateRestoreSelection(
  backupRoot: string,
  backupPath: string
) {
  const root = `${path.resolve(backupRoot)}${path.sep}`;
  const requested = path.resolve(backupPath);
  if (!requested.toLowerCase().startsWith(root.toLowerCase()))
    throw new Error(
      "The selected backup is outside the protected Ryze backup folder."
    );
  if (!/^Ryze-backup-/i.test(path.basename(requested))) {
    throw new Error(
      "The selected item is not a Ryze migration backup. Operational-baseline rehearsals cannot be restored."
    );
  }
  if (path.extname(requested).toLowerCase() === ".zip" && !/^Ryze-backup-.*\.zip$/i.test(path.basename(requested)))
    throw new Error("The selected ZIP is not a Ryze migration backup archive.");
  return requested;
}

export async function requestPrivateRestore(backupPath: string) {
  if (!ENV.localMode)
    throw new Error("Restore is available only in the local Windows build.");
  const root = path.join(homeDocuments(), "RyzeFramework-backups");
  const requested = validateRestoreSelection(root, backupPath);
  if (!(await exists(requested)))
    throw new Error("The selected backup no longer exists.");
  const selectedInfo = await stat(requested);
  if (selectedInfo.isDirectory()) {
    if (
      !(await exists(path.join(requested, "data", "ryze.sqlite"))) ||
      !(await exists(path.join(requested, "config", "app.env")))
    )
      throw new Error(
        "The selected backup is missing the Ryze database or configuration."
      );
  } else if (path.extname(requested).toLowerCase() !== ".zip") {
    throw new Error(
      "The selected item is not a Ryze backup folder or ZIP archive."
    );
  }
  const requestPath = path.join(
    ENV.localDataDir,
    "data",
    "ryze-restore-request.json"
  );
  await mkdir(path.dirname(requestPath), { recursive: true });
  await writeFile(
    requestPath,
    JSON.stringify(
      { backupPath: requested, requestedAt: new Date().toISOString() },
      null,
      2
    ),
    { encoding: "utf8", mode: 0o600 }
  );
  return { name: path.basename(requested), restartRequired: true };
}

export async function runOperationalBaseline(userId: number) {
  if (!ENV.localMode)
    throw new Error(
      "The operational baseline is available only in the local Windows build."
    );

  const checks: BaselineCheck[] = [];
  const runStamp = stamp();
  const dataRoot = ENV.localDataDir;
  const databaseFile = ENV.databasePath;
  const filesDirectory = ENV.storageDir;
  const logsDirectory = path.join(dataRoot, "logs");
  const installDirectory = process.cwd();
  const envFile = path.join(installDirectory, ".env");
  const backupRoot = path.join(homeDocuments(), "RyzeFramework-backups");
  const backupDirectory = path.join(backupRoot, `Ryze-baseline-${runStamp}`);
  const restoreCheckDirectory = path.join(
    os.tmpdir(),
    `Ryze-restore-check-${runStamp}`
  );

  try {
    await mkdir(backupRoot, { recursive: true });
    await mkdir(path.join(backupDirectory, "data"), { recursive: true });
    await mkdir(path.join(backupDirectory, "config"), { recursive: true });
    await protectBackupDirectory(backupRoot);
    await protectBackupDirectory(backupDirectory);

    const databaseCopied = await copyIfPresent(
      databaseFile,
      path.join(backupDirectory, "data", "ryze.sqlite")
    );
    await copyIfPresent(
      `${databaseFile}-wal`,
      path.join(backupDirectory, "data", "ryze.sqlite-wal")
    );
    await copyIfPresent(
      `${databaseFile}-shm`,
      path.join(backupDirectory, "data", "ryze.sqlite-shm")
    );
    const filesCopied = await copyIfPresent(
      filesDirectory,
      path.join(backupDirectory, "data", "files")
    );
    const configCopied = await copyIfPresent(
      envFile,
      path.join(backupDirectory, "config", "app.env")
    );

    if (!databaseCopied || !configCopied) {
      checks.push({
        name: "Private backup",
        status: "FAIL",
        detail:
          "The database or local configuration was missing, so no usable backup was created.",
      });
      throw new Error("The local database or .env configuration is missing.");
    }
    const manifest = {
      format: "ryze-operational-baseline-v1",
      createdAt: new Date().toISOString(),
      warning:
        "Private backup: may contain the owner password hash, signing secret, gateway key, and personal data.",
      entries: {
        databaseBytes: await sizeOf(
          path.join(backupDirectory, "data", "ryze.sqlite")
        ),
        filesBytes: filesCopied
          ? await sizeOf(path.join(backupDirectory, "data", "files"))
          : 0,
        configIncluded: configCopied,
      },
    };
    await writeFile(
      path.join(backupDirectory, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      { mode: 0o600 }
    );
    checks.push({
      name: "Private backup",
      status: "PASS",
      detail: `Created protected backup folder: ${backupDirectory}`,
    });

    await cp(backupDirectory, restoreCheckDirectory, {
      recursive: true,
      force: true,
    });
    const restoredDatabase = path.join(
      restoreCheckDirectory,
      "data",
      "ryze.sqlite"
    );
    const restoredConfig = path.join(
      restoreCheckDirectory,
      "config",
      "app.env"
    );
    if (!(await exists(restoredDatabase)) || !(await exists(restoredConfig)))
      throw new Error(
        "Restore rehearsal could not find the database and configuration in the temporary copy."
      );
    checks.push({
      name: "Restore rehearsal",
      status: "PASS",
      detail:
        "Backup copied into a temporary restore-check folder. Live data was not replaced.",
    });

    const session = await ensureSession(userId);
    const task = await createTask(
      userId,
      session.id,
      `Operational baseline check ${runStamp}`,
      "operational_baseline"
    );
    await addTaskLog(
      userId,
      task.id,
      "system",
      "info",
      "Baseline check started from the local dashboard button."
    );
    await addTaskLog(
      userId,
      task.id,
      "system",
      "success",
      "Backup and non-destructive restore rehearsal completed."
    );
    await updateTask(userId, task.id, {
      status: "COMPLETED",
      summary: "Operational baseline test record created.",
      completedSteps: 1,
      completedAt: new Date(),
    });
    checks.push({
      name: "Database and log record",
      status: "PASS",
      detail: `Created task ${task.id} with persisted activity logs.`,
    });

    const testContent = `# Ryze operational baseline test\n\nCreated: ${new Date().toISOString()}\nThis file can be deleted after verification.\n`;
    const testName = `ryze-baseline-test-${runStamp}.md`;
    const stored = await storagePut(
      `ryze/${userId}/baseline/${testName}`,
      Buffer.from(testContent, "utf8"),
      "text/markdown"
    );
    const testFile = await saveFileMetadata(userId, {
      taskId: task.id,
      storageKey: stored.key,
      originalName: testName,
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength(testContent),
      category: "baseline-test",
      source: "generated",
    });
    checks.push({
      name: "Uploaded-file record",
      status: "PASS",
      detail: `Created ${testFile.originalName} and stored its bytes under the local files directory.`,
    });

    const pathsForAcl = [
      dataRoot,
      path.dirname(databaseFile),
      databaseFile,
      `${databaseFile}-wal`,
      `${databaseFile}-shm`,
      logsDirectory,
      filesDirectory,
      path.join(filesDirectory, stored.key),
    ];
    const aclText = await aclReport(pathsForAcl);
    const aclSkipped = process.platform !== "win32";
    checks.push({
      name: "Windows ACL inheritance",
      status: aclSkipped
        ? "WARN"
        : aclText.includes("[FAIL]")
          ? "FAIL"
          : "PASS",
      detail: aclSkipped
        ? "This sandbox is not Windows; run the same button on the target Windows computer for the real icacls result."
        : "icacls completed for the live data, database, logs, and test-file paths.",
    });

    const checkText = checks
      .map(check => `[${check.status}] ${check.name}: ${check.detail}`)
      .join("\n");
    const consoleText = [
      `RYZE OPERATIONAL BASELINE · ${new Date().toLocaleString()}`,
      `Platform: ${process.platform} · Local mode: ${ENV.localMode}`,
      `Backup: ${backupDirectory}`,
      `Restore rehearsal: temporary copy only; live data was not replaced`,
      "",
      checkText,
      "",
      "ACL / FILESYSTEM DETAILS",
      aclText,
      "",
      "Copy this entire console to support if a check fails.",
    ].join("\n");
    return {
      ok: checks.every(check => check.status !== "FAIL"),
      checks,
      consoleText,
      backupPath: backupDirectory,
      testFile: testName,
    };
  } finally {
    await rm(restoreCheckDirectory, { recursive: true, force: true }).catch(
      () => undefined
    );
  }
}
