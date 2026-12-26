import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";

export type KoboldCppManagerAction = "Status" | "Activate" | "Verify" | "Stop";
export type KoboldCppManagerExecutor = (executable: string, args: string[], timeoutMs: number) => Promise<string>;

const MAX_OUTPUT_BYTES = 256 * 1024;
const MANAGER_TIMEOUT_MS = 125_000;
const VERIFY_TIMEOUT_MS = 150_000;
const ACTIVATE_TIMEOUT_MS = 360_000;

function validateModelName(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)) {
    throw new Error("Model name must be a managed identifier of at most 80 letters, digits, dots, underscores, or hyphens.");
  }
  return value;
}

const spawnPowerShell: KoboldCppManagerExecutor = (executable, args, timeoutMs) => new Promise((resolve, reject) => {
  const child = spawn(executable, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let bytes = 0;
  let settled = false;
  const fail = (error: Error) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    child.kill();
    reject(error);
  };
  const collect = (target: Buffer[]) => (chunk: Buffer | string) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.byteLength;
    if (bytes > MAX_OUTPUT_BYTES) return fail(new Error("KoboldCpp manager output exceeded the configured limit."));
    target.push(buffer);
  };
  child.stdout.on("data", collect(stdout));
  child.stderr.on("data", collect(stderr));
  child.once("error", error => fail(new Error(`Could not start the fixed KoboldCpp manager: ${error.message}`)));
  child.once("close", code => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    const out = Buffer.concat(stdout).toString("utf8").trim();
    const err = Buffer.concat(stderr).toString("utf8").trim();
    if (code !== 0) return reject(new Error((err || out || `KoboldCpp manager exited with code ${String(code)}.`).slice(0, 4_000)));
    resolve(out);
  });
  const timer = setTimeout(() => fail(new Error("KoboldCpp manager operation exceeded its bounded runtime.")), timeoutMs);
});

/**
 * Invoke only the checked-in manager with an enum action and an optional validated model identifier.
 * No shell is used; arbitrary commands, paths, URLs, and argument strings are never accepted.
 */
export async function runKoboldCppManager(
  action: KoboldCppManagerAction,
  modelName?: string,
  options: { platform?: NodeJS.Platform | string; cwd?: string; executor?: KoboldCppManagerExecutor } = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") throw new Error("The managed KoboldCpp process lifecycle is available only on Windows.");
  if ((action === "Activate" || action === "Verify") && modelName === undefined) throw new Error(`${action} requires a managed model name.`);
  if (action !== "Activate" && action !== "Verify" && modelName !== undefined) throw new Error(`A model name is accepted only for Activate or Verify.`);
  const safeModelName = modelName === undefined ? undefined : validateModelName(modelName);
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const scriptPath = path.join(cwd, "scripts", "windows", "Manage-KoboldCpp.ps1");
  try {
    if (!(await stat(scriptPath)).isFile()) throw new Error("not-a-file");
  } catch {
    throw new Error("The checked-in Windows KoboldCpp manager script is not available in this Ryze installation.");
  }
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath, "-Action", action];
  if (safeModelName) args.push("-ModelName", safeModelName);
  const executor = options.executor ?? spawnPowerShell;
  const timeout = action === "Verify" ? VERIFY_TIMEOUT_MS : action === "Activate" ? ACTIVATE_TIMEOUT_MS : MANAGER_TIMEOUT_MS;
  return executor("powershell.exe", args, timeout);
}
