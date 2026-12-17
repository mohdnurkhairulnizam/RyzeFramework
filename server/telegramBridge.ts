import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promisify } from "node:util";
import { ENV } from "./_core/env";
import { getRuntimeServicePreferences, setRuntimeServiceDesiredState } from "./runtimeServicePreferences";

const execFileAsync = promisify(execFile);

type BridgePhase = "not_configured" | "installing" | "ready" | "awaiting_code" | "awaiting_2fa" | "authorized" | "running" | "paused" | "stopped" | "error";

type BridgeStatus = {
  phase: BridgePhase;
  message: string;
  workerId: string;
  phoneMasked?: string;
  configured: boolean;
  processRunning: boolean;
  updatedAt: string;
  startOnRyzeStart: boolean;
};

type TelegramSetup = {
  apiId: string;
  apiHash: string;
  phone: string;
  workerId?: string;
};

const state: { process: ChildProcessWithoutNullStreams | null; status: BridgeStatus } = {
  process: null,
  status: {
    phase: "not_configured",
    message: "Telegram worker is not configured.",
    workerId: "primary",
    configured: false,
    processRunning: false,
    updatedAt: new Date().toISOString(),
    startOnRyzeStart: false,
  },
};

function workerRoot() {
  return path.join(process.env.LOCALAPPDATA || os.homedir(), "RyzeFramework", "telegram-worker");
}
function workerEnvPath() { return path.join(workerRoot(), "worker.env"); }
function workerPythonPath() { return path.join(workerRoot(), ".venv", process.platform === "win32" ? "Scripts\\python.exe" : "bin/python"); }
function workerEntryPath() { return path.resolve(process.cwd(), "worker", "ryze_telegram_worker.py"); }
function setStatus(phase: BridgePhase, message: string, extra: Partial<BridgeStatus> = {}) {
  state.status = { ...state.status, ...extra, phase, message, processRunning: Boolean(state.process && !state.process.killed), updatedAt: new Date().toISOString() };
}
function validateSetup(input: TelegramSetup) {
  for (const [name, value, max] of [["Telegram API ID", input.apiId, 32], ["Telegram API hash", input.apiHash, 128], ["Telegram phone number", input.phone, 64]] as const) {
    if (!value.trim() || value.length > max || /[\r\n]/.test(value)) throw new Error(`${name} is required and must be a single line.`);
  }
  if (!/^\d+$/.test(input.apiId.trim())) throw new Error("Telegram API ID must be numeric.");
  if (!/^\+?[0-9 ()-]{5,64}$/.test(input.phone.trim())) throw new Error("Telegram phone number format is invalid.");
}
async function protectWorkerRoot() {
  if (process.platform !== "win32") return;
  try {
    const { stdout } = await execFileAsync("whoami", [], { windowsHide: true });
    await execFileAsync("icacls.exe", [workerRoot(), "/inheritance:r", "/grant:r", `${stdout.trim()}:(OI)(CI)F`, "/T", "/C"], { windowsHide: true });
  } catch {
    throw new Error("Ryze could not protect the local Telegram worker folder.");
  }
}
async function repairWorkerAcls() {
  if (process.platform !== "win32") return;
  await mkdir(workerRoot(), { recursive: true });
  try {
    await execFileAsync("icacls.exe", [workerRoot(), "/reset", "/T", "/C"], { windowsHide: true });
  } catch {
    throw new Error("Ryze could not repair access to the local Telegram worker files. Stop Ryze and run the operational baseline before retrying.");
  }
}
async function ensurePythonEnvironment() {
  await repairWorkerAcls();
  const pythonPath = workerPythonPath();
  try { await readFile(pythonPath); return pythonPath; } catch { /* create below */ }
  const python = process.platform === "win32" ? "py" : "python3";
  setStatus("installing", "Preparing the private Telegram worker environment.");
  await execFileAsync(python, ["-m", "venv", path.join(workerRoot(), ".venv")], { windowsHide: true, timeout: 120000 });
  await execFileAsync(pythonPath, ["-m", "pip", "install", "--disable-pip-version-check", "-r", path.resolve(process.cwd(), "worker", "requirements.txt")], { windowsHide: true, timeout: 300000 });
  return pythonPath;
}
async function writeWorkerEnvironment(input: TelegramSetup) {
  validateSetup(input);
  await mkdir(path.join(workerRoot(), "data"), { recursive: true });
  await repairWorkerAcls();
  const token = ENV.workerToken;
  if (!token) throw new Error("Ryze worker token is not available. Run the Ryze updater and restart Ryze.");
  const session = path.join(workerRoot(), "data", "ryze-user");
  const workerId = input.workerId?.trim() || "primary";
  const lines = [
    "RYZE_API_BASE_URL=http://127.0.0.1:3777",
    `RYZE_WORKER_TOKEN=${token}`,
    `RYZE_WORKER_ID=${workerId}`,
    `TELEGRAM_API_ID=${input.apiId.trim()}`,
    `TELEGRAM_API_HASH=${input.apiHash.trim()}`,
    `TELEGRAM_PHONE=${input.phone.trim()}`,
    `TELEGRAM_SESSION_PATH=${session}`,
    "RYZE_WORKER_VERSION=0.2.0-dashboard-bridge-inbound",
  ].join("\n") + "\n";
  await writeFile(workerEnvPath(), lines, { encoding: "utf8", mode: 0o600 });
  try { await chmod(workerEnvPath(), 0o600); } catch { /* Windows ACL is applied below. */ }
  await protectWorkerRoot();
  return { workerId, phoneMasked: `${input.phone.trim().slice(0, 3)}••••${input.phone.trim().slice(-2)}` };
}
async function readWorkerEnvironment() {
  const text = await readFile(workerEnvPath(), "utf8");
  const values = new Map(text.split(/\r?\n/).filter(line => line.includes("=")).map(line => {
    const index = line.indexOf("="); return [line.slice(0, index), line.slice(index + 1)];
  }));
  return values;
}
async function stopDetachedTelegramWorkers() {
  if (process.platform !== "win32") return;
  const entry = workerEntryPath().replace(/'/g, "''");
  const script = [
    `$entry = '${entry}'`,
    "$targets = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {",
    "  $_.Name -match '^pythonw?\\.exe$' -and $_.CommandLine -and $_.CommandLine.IndexOf($entry, [StringComparison]::OrdinalIgnoreCase) -ge 0",
    "})",
    "foreach ($target in $targets) { Stop-Process -Id ([int]$target.ProcessId) -Force -ErrorAction Stop }",
  ].join("; ");
  try {
    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 });
  } catch {
    throw new Error("Ryze could not stop the previous Telegram worker. Stop Ryze, then retry Telegram account preparation.");
  }
}
export async function clearStaleSessionLock(sessionPath: string) {
  const lockPath = `${sessionPath}.lock`;
  try {
    const lock = await readFile(lockPath, "utf8");
    const match = lock.match(/(?:^|\n)pid=(\d+)(?:\n|$)/);
    const pid = match ? Number(match[1]) : 0;
    if (pid > 0) {
      try {
        process.kill(pid, 0);
        throw new Error("Another Ryze Telegram worker owns this session. Stop the active worker before starting login.");
      } catch (error) {
        if (error instanceof Error && error.message.includes("owns this session")) throw error;
        // The recorded process no longer exists; the lock is stale.
      }
    }
    await rm(lockPath, { force: true });
  } catch (error) {
    if (error instanceof Error && error.message.includes("owns this session")) throw error;
    // A missing lock is the normal case.
  }
}
export async function resetTelegramSession(sessionPath: string) {
  await clearStaleSessionLock(sessionPath);
  const artifacts = new Set([
    sessionPath,
    `${sessionPath}.session`,
    `${sessionPath}-journal`,
    `${sessionPath}.session-journal`,
    `${sessionPath}.session-wal`,
    `${sessionPath}.session-shm`,
    `${sessionPath}-wal`,
    `${sessionPath}-shm`,
    `${sessionPath}.lock`,
  ]);
  await Promise.all(Array.from(artifacts).map(filePath => rm(filePath, { force: true })));
}
function telegramSetupChanged(previous: Map<string, string>, input: TelegramSetup) {
  return previous.get("TELEGRAM_API_ID") !== input.apiId.trim()
    || previous.get("TELEGRAM_API_HASH") !== input.apiHash.trim()
    || previous.get("TELEGRAM_PHONE") !== input.phone.trim();
}
function attachProcess(child: ChildProcessWithoutNullStreams, mode: "login" | "run") {
  state.process = child;
  let output = "";
  child.stdout.on("data", chunk => {
    output = (output + String(chunk)).slice(-2000);
    if (mode === "login") {
      if (output.includes('"event": "code_required"') || output.includes('"event":"code_required"')) setStatus("awaiting_code", "Telegram sent a login code. Enter it in the dashboard.");
      else if (output.toLowerCase().includes("two-step password")) setStatus("awaiting_2fa", "Telegram requires the account's two-step password. Enter it in the dashboard.");
      else if (output.includes('"event": "connected"') || output.includes('"event":"connected"')) setStatus("authorized", "Telegram account login completed.");
    }
  });
  child.stderr.on("data", () => { /* Never expose worker stderr; it may contain provider details. */ });
  child.on("error", () => setStatus("error", "Telegram worker process could not be started."));
  child.on("close", code => {
    state.process = null;
    if (code === 0 && mode === "login") setStatus("authorized", "Telegram account login completed.");
    else if (mode === "run" && code === 0) setStatus("stopped", "Telegram worker stopped.");
    else if (state.status.phase !== "authorized") setStatus("error", "Telegram worker stopped before completing the requested operation.");
  });
}

export async function getTelegramBridgeStatus(): Promise<BridgeStatus> {
  try {
    const values = await readWorkerEnvironment();
    if (!state.status.configured) state.status.configured = Boolean(values.get("TELEGRAM_API_ID") && values.get("TELEGRAM_API_HASH"));
    state.status.processRunning = Boolean(state.process && !state.process.killed);
  } catch {
    state.status.configured = false;
  }
  const preferences = await getRuntimeServicePreferences();
  return { ...state.status, startOnRyzeStart: preferences.telegramWorker };
}

export async function configureTelegramBridge(input: TelegramSetup) {
  validateSetup(input);
  await setRuntimeServiceDesiredState("telegramWorker", false);
  let previous: Map<string, string> | null = null;
  try { previous = await readWorkerEnvironment(); } catch { /* First-time setup has no previous environment. */ }
  const replacingAccount = Boolean(previous && telegramSetupChanged(previous, input));
  if (replacingAccount) {
    if (state.process) await stopTelegramWorker();
    await stopDetachedTelegramWorkers();
    const oldSession = previous?.get("TELEGRAM_SESSION_PATH");
    if (oldSession) await resetTelegramSession(oldSession);
  }
  const result = await writeWorkerEnvironment(input);
  await ensurePythonEnvironment();
  setStatus("ready", replacingAccount
    ? "Telegram account details replaced. The previous local session was removed; start a new login."
    : "Telegram worker is configured. Start login from this dashboard.", { configured: true, workerId: result.workerId, phoneMasked: result.phoneMasked });
  return getTelegramBridgeStatus();
}
export async function startTelegramLogin() {
  if (state.process && state.status.phase !== "running" && state.status.phase !== "paused")
    throw new Error("A Telegram setup operation is already running.");
  if (state.process) await stopTelegramWorker();
  const python = await ensurePythonEnvironment();
  const values = await readWorkerEnvironment();
  const sessionPath = values.get("TELEGRAM_SESSION_PATH");
  if (sessionPath) await clearStaleSessionLock(sessionPath);
  const child = spawn(python, ["-u", workerEntryPath(), "login"], { cwd: process.cwd(), env: { ...process.env, ...(await Object.fromEntries((await readWorkerEnvironment()).entries())), PYTHONUNBUFFERED: "1", NO_PROXY: "127.0.0.1,localhost" }, stdio: "pipe", windowsHide: true });
  setStatus("awaiting_code", "Starting Telegram login. Waiting for Telegram's response.");
  attachProcess(child, "login");
  return getTelegramBridgeStatus();
}
export async function submitTelegramLoginInput(value: string, kind: "code" | "password") {
  if (!state.process || state.process.stdin.destroyed) throw new Error("No Telegram login prompt is active.");
  if (!value.trim() || value.length > 256 || /[\r\n]/.test(value)) throw new Error("The login value is invalid.");
  state.process.stdin.write(`${value.trim()}\n`);
  setStatus(kind === "code" ? "awaiting_2fa" : "authorized", kind === "code" ? "Login code submitted. Waiting for Telegram." : "Two-step password submitted. Waiting for Telegram.");
  return getTelegramBridgeStatus();
}
export async function startTelegramWorker() {
  if (state.process) throw new Error("The Telegram worker is already running.");
  const python = await ensurePythonEnvironment();
  // Ryze can restart independently of the child process it previously spawned.
  // Reconcile any detached worker before starting a replacement so a dashboard
  // restart cannot create a second Telegram poller.
  await stopDetachedTelegramWorkers();
  const env = Object.fromEntries((await readWorkerEnvironment()).entries());
  const sessionPath = env.TELEGRAM_SESSION_PATH;
  if (sessionPath) await clearStaleSessionLock(sessionPath);
  const child = spawn(python, ["-u", workerEntryPath(), "run"], { cwd: process.cwd(), env: { ...process.env, ...env, PYTHONUNBUFFERED: "1", NO_PROXY: "127.0.0.1,localhost" }, stdio: "pipe", windowsHide: true });
  setStatus("running", "Telegram worker is running. Inbound messages are being monitored.", { configured: true });
  attachProcess(child, "run");
  try {
    await setRuntimeServiceDesiredState("telegramWorker", true);
  } catch (error) {
    child.kill();
    setStatus("error", "Telegram receiving was stopped because its restart preference could not be saved.", { processRunning: false });
    throw error;
  }
  return getTelegramBridgeStatus();
}
export async function stopTelegramWorker() {
  if (state.process) {
    const process = state.process;
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 3000);
      process.once("close", () => { clearTimeout(timer); resolve(); });
      process.kill();
    });
    state.process = null;
  }
  await setRuntimeServiceDesiredState("telegramWorker", false);
  setStatus("stopped", "Telegram worker is stopped.");
  return getTelegramBridgeStatus();
}
export async function removeTelegramBridgeSession() {
  await stopTelegramWorker();
  try {
    const values = await readWorkerEnvironment();
    const session = values.get("TELEGRAM_SESSION_PATH");
    if (session) await resetTelegramSession(session);
  } catch {
    // A missing worker environment/session is already a disconnected state.
  }
  setStatus("not_configured", "Telegram account disconnected. Configure a new account to continue.", { configured: false, phoneMasked: undefined });
  return getTelegramBridgeStatus();
}
export async function markTelegramBridgePaused(paused: boolean) {
  const receivingProcessLive = Boolean(state.process && !state.process.killed);
  const shouldRestore = !paused && receivingProcessLive;
  await setRuntimeServiceDesiredState("telegramWorker", shouldRestore);
  setStatus(paused ? "paused" : shouldRestore ? "running" : "stopped", paused
    ? "Telegram worker is paused; no inbound messages will be forwarded."
    : shouldRestore
      ? "Telegram worker is running. Inbound messages are being monitored."
      : "Telegram worker is not running; start receiving to enable it.");
  return getTelegramBridgeStatus();
}
export async function sendTelegramBridgeInput(value: string) {
  if (!state.process || state.status.phase !== "awaiting_2fa") throw new Error("The dashboard is not waiting for a two-step password.");
  return submitTelegramLoginInput(value, "password");
}
