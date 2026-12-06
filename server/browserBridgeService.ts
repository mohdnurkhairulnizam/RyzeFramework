import { execFile, spawn, type ChildProcess } from "node:child_process";
import { copyFile, mkdir, access } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const bridgeDirectory = path.join(process.env.LOCALAPPDATA ?? path.join(process.cwd(), ".ryze-local"), "RyzeFramework", "browser-bridge");
const bridgeScript = path.join(bridgeDirectory, "browser_bridge.py");
const packagedBridgeScript = path.resolve(process.cwd(), "browser_bridge.py");
let bridgeProcess: ChildProcess | undefined;
let setupPromise: Promise<void> | undefined;

function pythonCommand(): string {
  return process.platform === "win32" ? "py.exe" : "python3";
}

async function runPython(args: string[], timeout: number) {
  return execFileAsync(pythonCommand(), args, { windowsHide: true, timeout, maxBuffer: 32 * 1024 });
}

async function provisionFiles() {
  await mkdir(bridgeDirectory, { recursive: true });
  await copyFile(packagedBridgeScript, bridgeScript);
}

export async function prepareBrowserBridge(): Promise<{ ready: boolean; directory: string }> {
  if (!setupPromise) {
    setupPromise = (async () => {
      await provisionFiles();
      await runPython(["-3.12", "-m", "pip", "install", "--upgrade", "fastapi==0.165.2", "uvicorn==0.55.0", "crawl4ai==0.9.6", "playwright==1.65.3"], 300_000);
      await runPython(["-3.12", "-m", "playwright", "install", "chromium"], 300_000);
    })().catch(error => {
      setupPromise = undefined;
      throw error;
    });
  }
  await setupPromise;
  return { ready: true, directory: bridgeDirectory };
}

export async function startBrowserBridge(): Promise<{ running: boolean; origin: string }> {
  await prepareBrowserBridge();
  if (bridgeProcess && !bridgeProcess.killed && bridgeProcess.exitCode === null) return { running: true, origin: "http://127.0.0.1:8000" };
  bridgeProcess = spawn(pythonCommand(), ["-3.12", "-m", "uvicorn", "browser_bridge:app", "--host", "127.0.0.1", "--port", "8000", "--app-dir", bridgeDirectory], {
    cwd: bridgeDirectory,
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  bridgeProcess.unref();
  bridgeProcess.once("exit", () => { bridgeProcess = undefined; });
  return { running: true, origin: "http://127.0.0.1:8000" };
}

export async function stopBrowserBridge(): Promise<{ running: boolean }> {
  if (bridgeProcess && !bridgeProcess.killed && bridgeProcess.exitCode === null) {
    bridgeProcess.kill();
    bridgeProcess = undefined;
  }
  return { running: false };
}

export async function browserBridgeStatus() {
  let prepared = false;
  try { await access(bridgeScript); prepared = true; } catch { /* not prepared */ }
  const running = Boolean(bridgeProcess && !bridgeProcess.killed && bridgeProcess.exitCode === null);
  return { prepared, running, directory: bridgeDirectory, origin: "http://127.0.0.1:8000", path: "/browse" };
}
