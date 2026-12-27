import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";

export type KoboldCppManagerAction = "Status" | "InstallRuntime" | "Activate" | "Verify" | "Stop";
export type KoboldCppManagerExecutor = (executable: string, args: string[], timeoutMs: number) => Promise<string>;

const MAX_OUTPUT_BYTES = 256 * 1024;
const MANAGER_TIMEOUT_MS = 125_000;
// CPU-only GGUF startup can spend several minutes loading and probing a model.
// Keep a finite ceiling, but do not fail normal large-model verification merely
// because Windows needs more than 2.5 minutes to map and initialize the file.
const VERIFY_TIMEOUT_MS = 1_800_000;
const ACTIVATE_TIMEOUT_MS = 3_600_000;
// Large Windows release assets can be slow on owner networks. Keep installation
// bounded, but allow a 20-minute download/verification window; lifecycle and
// inference operations retain their shorter limits.
const INSTALL_TIMEOUT_MS = 1_200_000;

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
 * Invoke only the checked-in manager with a closed action set and validated arguments.
 * No shell is used; arbitrary commands, paths, URLs, and argument strings are never accepted.
 */
export async function runKoboldCppManager(
  action: KoboldCppManagerAction,
  modelName?: string,
  options: { platform?: NodeJS.Platform | string; cwd?: string; executor?: KoboldCppManagerExecutor; runtimeUri?: string; expectedSha256?: string } = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") throw new Error("Managed KoboldCpp setup and process lifecycle are available only on Windows.");
  const hasRuntimeArgument = options.runtimeUri !== undefined || options.expectedSha256 !== undefined;
  if (action === "InstallRuntime") {
    if (modelName !== undefined) throw new Error("InstallRuntime does not accept a model name.");
    if (!options.runtimeUri || !options.expectedSha256) throw new Error("InstallRuntime requires an official CPU-only release URL and its GitHub SHA-256 digest.");
    let runtimeUrl: URL;
    try { runtimeUrl = new URL(options.runtimeUri); } catch { throw new Error("InstallRuntime URL is invalid."); }
    if (runtimeUrl.protocol !== "https:" || runtimeUrl.hostname !== "github.com" || runtimeUrl.username || runtimeUrl.password || runtimeUrl.search || runtimeUrl.hash
      || !/^\/LostRuins\/koboldcpp\/releases\/download\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/koboldcpp-nocuda\.exe$/.test(runtimeUrl.pathname)) {
      throw new Error("InstallRuntime accepts only the official LostRuins/koboldcpp Windows CPU-only release asset URL.");
    }
    if (!/^[a-f0-9]{64}$/i.test(options.expectedSha256)) throw new Error("InstallRuntime requires a 64-character GitHub SHA-256 digest.");
  } else if (hasRuntimeArgument) {
    throw new Error("A runtime URL and digest are accepted only for InstallRuntime.");
  }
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
  if (action === "InstallRuntime") args.push("-RuntimeUri", options.runtimeUri!, "-ExpectedSHA256", options.expectedSha256!);
  const executor = options.executor ?? spawnPowerShell;
  const timeout = action === "InstallRuntime" ? INSTALL_TIMEOUT_MS : action === "Verify" ? VERIFY_TIMEOUT_MS : action === "Activate" ? ACTIVATE_TIMEOUT_MS : MANAGER_TIMEOUT_MS;
  return executor("powershell.exe", args, timeout);
}
