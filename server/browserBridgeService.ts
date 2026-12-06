import { execFile, spawn, type ChildProcess } from "node:child_process";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { BROWSER_BRIDGE_HEALTH_CONTRACT, BROWSER_BRIDGE_HEALTH_URL, BROWSER_BRIDGE_ORIGIN, BROWSER_BRIDGE_PATH } from "./browserBridgeAdapter";
import { getRuntimeServicePreferences, setRuntimeServiceDesiredState } from "./runtimeServicePreferences";

const execFileAsync = promisify(execFile);
const bridgeDirectory = path.join(process.env.LOCALAPPDATA ?? path.join(process.cwd(), ".ryze-local"), "RyzeFramework", "browser-bridge");
const bridgeScript = path.join(bridgeDirectory, "browser_bridge.py");
const bridgePidFile = path.join(bridgeDirectory, "browser_bridge.pid");
const packagedBridgeScript = path.resolve(process.cwd(), "browser_bridge.py");

export const BROWSER_BRIDGE_PROBE_TIMEOUT_MS = 1_500;
export const BROWSER_BRIDGE_START_TIMEOUT_MS = 30_000;
const BROWSER_BRIDGE_POLL_INTERVAL_MS = 500;
const BROWSER_BRIDGE_MAX_HEALTH_BODY_BYTES = 2_048;

export type BrowserBridgeHealthDetail = "healthy" | "unreachable" | "unexpected-response";
export type BrowserBridgeHealth = { healthy: boolean; detail: BrowserBridgeHealthDetail };

export type BrowserBridgeStatus = {
  prepared: boolean;
  running: boolean;
  supervised: boolean;
  health: BrowserBridgeHealthDetail;
  directory: string;
  origin: string;
  path: string;
  checkedAt: string;
  startOnRyzeStart: boolean;
};

export type BrowserBridgeStartResult = { running: boolean; started: boolean; origin: string; health: BrowserBridgeHealthDetail };
export type BrowserBridgeStopResult = { running: boolean; origin: string; health: BrowserBridgeHealthDetail };

type ChildProcessLike = Pick<ChildProcess, "pid" | "killed" | "exitCode" | "once" | "unref" | "kill">;

/**
 * Python is launched through the Windows py launcher when available. On other
 * platforms the interpreter is addressed directly, so the launcher argument is
 * not passed to a python binary that would reject it.
 */
export function pythonLauncher(): { command: string; prefix: string[] } {
  return process.platform === "win32" ? { command: "py.exe", prefix: ["-3.12"] } : { command: "python3", prefix: [] };
}

async function runPython(args: string[], timeout: number) {
  const launcher = pythonLauncher();
  return execFileAsync(launcher.command, [...launcher.prefix, ...args], { windowsHide: true, timeout, maxBuffer: 32 * 1024 });
}

/**
 * The dashboard previously reported `running` from an in-memory child handle.
 * A sidecar started in an earlier Ryze session keeps serving after a restart,
 * so that handle is empty while the bridge is actually listening. Health is
 * therefore confirmed only by the sidecar's own fixed loopback contract.
 */
export async function probeBrowserBridgeHealth(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = BROWSER_BRIDGE_PROBE_TIMEOUT_MS,
): Promise<BrowserBridgeHealth> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(BROWSER_BRIDGE_HEALTH_URL, { method: "GET", headers: { accept: "application/json" }, signal: controller.signal });
    if (!response.ok) return { healthy: false, detail: "unexpected-response" };
    const body = await response.text();
    if (Buffer.byteLength(body, "utf8") > BROWSER_BRIDGE_MAX_HEALTH_BODY_BYTES) return { healthy: false, detail: "unexpected-response" };
    let parsed: unknown;
    try { parsed = JSON.parse(body); } catch { return { healthy: false, detail: "unexpected-response" }; }
    const envelope = parsed as { status?: unknown; contract?: unknown } | null;
    const healthy = Boolean(envelope && envelope.status === "ok" && envelope.contract === BROWSER_BRIDGE_HEALTH_CONTRACT);
    return healthy ? { healthy: true, detail: "healthy" } : { healthy: false, detail: "unexpected-response" };
  } catch {
    return { healthy: false, detail: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

export type BrowserBridgeServiceDeps = {
  probe: () => Promise<BrowserBridgeHealth>;
  spawnBridge: () => ChildProcessLike;
  prepareRuntime: () => Promise<{ ready: boolean }>;
  readBridgePid: () => Promise<number | null>;
  writeBridgePid: (pid: number) => Promise<void>;
  removeBridgePid: () => Promise<void>;
  signalBridgePid: (pid: number) => void;
  delay: (ms: number) => Promise<void>;
  now: () => number;
};

async function pythonDependenciesReady(): Promise<boolean> {
  try {
    await runPython(["-c", "import fastapi, uvicorn, crawl4ai, playwright"], 20_000);
    return true;
  } catch {
    return false;
  }
}

async function defaultPrepareRuntime(): Promise<{ ready: boolean }> {
  await mkdir(bridgeDirectory, { recursive: true });
  await copyFile(packagedBridgeScript, bridgeScript);
  if (await pythonDependenciesReady()) return { ready: true };
  await runPython(["-m", "pip", "install", "--upgrade", "fastapi==0.165.2", "uvicorn==0.55.0", "crawl4ai==0.9.6", "playwright==1.65.3"], 300_000);
  await runPython(["-m", "playwright", "install", "chromium"], 300_000);
  return { ready: true };
}

function defaultSpawnBridge(): ChildProcessLike {
  const launcher = pythonLauncher();
  const child = spawn(launcher.command, [...launcher.prefix, "-m", "uvicorn", "browser_bridge:app", "--host", "127.0.0.1", "--port", "8000", "--app-dir", bridgeDirectory], {
    cwd: bridgeDirectory,
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  child.unref();
  return child;
}

async function readBridgePid(): Promise<number | null> {
  try {
    const raw = (await readFile(bridgePidFile, "utf8")).trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function writeBridgePid(pid: number): Promise<void> {
  await mkdir(bridgeDirectory, { recursive: true });
  await writeFile(bridgePidFile, `${pid}\n`, { mode: 0o600 });
}

async function removeBridgePid(): Promise<void> {
  await rm(bridgePidFile, { force: true });
}

function signalBridgePid(pid: number): void {
  process.kill(pid, "SIGTERM");
}

export function createBrowserBridgeService(overrides: Partial<BrowserBridgeServiceDeps> = {}) {
  const deps: BrowserBridgeServiceDeps = {
    probe: () => probeBrowserBridgeHealth(),
    spawnBridge: defaultSpawnBridge,
    prepareRuntime: defaultPrepareRuntime,
    readBridgePid,
    writeBridgePid,
    removeBridgePid,
    signalBridgePid,
    delay: ms => new Promise(resolve => setTimeout(resolve, ms)),
    now: () => Date.now(),
    ...overrides,
  };
  let bridgeProcess: ChildProcessLike | undefined;
  let setupPromise: Promise<{ ready: boolean }> | undefined;

  function supervised(): boolean {
    return Boolean(bridgeProcess && !bridgeProcess.killed && bridgeProcess.exitCode === null);
  }

  async function prepare(): Promise<{ ready: boolean; directory: string }> {
    if (!setupPromise) {
      setupPromise = deps.prepareRuntime().catch(error => {
        setupPromise = undefined;
        throw error;
      });
    }
    const result = await setupPromise;
    return { ready: result.ready, directory: bridgeDirectory };
  }

  async function status(): Promise<BrowserBridgeStatus> {
    let prepared = false;
    try { await access(bridgeScript); prepared = true; } catch { /* not prepared */ }
    const [health, preferences] = await Promise.all([deps.probe(), getRuntimeServicePreferences()]);
    return {
      prepared,
      running: health.healthy,
      supervised: supervised(),
      health: health.detail,
      directory: bridgeDirectory,
      origin: BROWSER_BRIDGE_ORIGIN,
      path: BROWSER_BRIDGE_PATH,
      checkedAt: new Date().toISOString(),
      startOnRyzeStart: preferences.browserBridge,
    };
  }

  async function start(): Promise<BrowserBridgeStartResult> {
    const existing = await deps.probe();
    if (existing.healthy) return { running: true, started: false, origin: BROWSER_BRIDGE_ORIGIN, health: existing.detail };
    if (existing.detail === "unexpected-response") {
      throw new Error("Port 8000 is already answering with a different service. Stop that program before starting the Ryze Browser Bridge.");
    }

    await prepare();
    if (!supervised()) {
      const child = deps.spawnBridge();
      bridgeProcess = child;
      if (typeof child.pid === "number" && child.pid > 0) await deps.writeBridgePid(child.pid).catch(() => undefined);
      child.once("exit", () => { bridgeProcess = undefined; });
    }

    const deadline = deps.now() + BROWSER_BRIDGE_START_TIMEOUT_MS;
    let health = await deps.probe();
    while (!health.healthy && supervised() && deps.now() < deadline) {
      await deps.delay(BROWSER_BRIDGE_POLL_INTERVAL_MS);
      health = await deps.probe();
    }
    if (!health.healthy) await deps.removeBridgePid().catch(() => undefined);
    return { running: health.healthy, started: true, origin: BROWSER_BRIDGE_ORIGIN, health: health.detail };
  }

  /**
   * Stops only the bridge this service started, or the recorded bridge process
   * after a restart. A recorded PID is signalled only while the fixed health
   * contract still answers, so an unrelated reused PID is never killed.
   */
  async function stop(): Promise<BrowserBridgeStopResult> {
    if (supervised()) {
      try { bridgeProcess!.kill(); } catch { /* already exiting */ }
      bridgeProcess = undefined;
    } else {
      const pid = await deps.readBridgePid().catch(() => null);
      if (pid) {
        const health = await deps.probe();
        if (health.healthy) {
          try { deps.signalBridgePid(pid); } catch { /* already exiting */ }
          await deps.delay(BROWSER_BRIDGE_POLL_INTERVAL_MS);
        }
      }
    }
    await deps.removeBridgePid().catch(() => undefined);
    const after = await deps.probe();
    return { running: after.healthy, origin: BROWSER_BRIDGE_ORIGIN, health: after.detail };
  }

  return { prepare, status, start, stop };
}

const defaultService = createBrowserBridgeService();

export const prepareBrowserBridge = () => defaultService.prepare();
export const startBrowserBridge = async (options: { preserveIntentOnFailure?: boolean } = {}) => {
  await setRuntimeServiceDesiredState("browserBridge", true);
  try {
    const result = await defaultService.start();
    if (!result.running && !options.preserveIntentOnFailure) await setRuntimeServiceDesiredState("browserBridge", false);
    return result;
  } catch (error) {
    if (!options.preserveIntentOnFailure) await setRuntimeServiceDesiredState("browserBridge", false).catch(() => undefined);
    throw error;
  }
};
export const stopBrowserBridge = async () => {
  await setRuntimeServiceDesiredState("browserBridge", false);
  const result = await defaultService.stop();
  if (result.running) await setRuntimeServiceDesiredState("browserBridge", true);
  return result;
};
export const browserBridgeStatus = () => defaultService.status();
