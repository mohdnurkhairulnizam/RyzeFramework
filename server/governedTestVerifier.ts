import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ApprovedSourceSnapshot } from "./governedSourceSnapshot";
import { validateWorkspaceRelativePath } from "./governedOpenCodeWorkspace";

const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_SECONDS = 120;
const allowedExecutables = new Set(["node", "node.exe", "npm", "npm.cmd", "pnpm", "pnpm.cmd", "python", "python.exe", "python3", "python3.exe", "pytest", "pytest.exe", "cmd.exe", "powershell.exe"]);

export type VerificationCommand = { executable: string; args: string[] };
export type IndependentTestEvidence = {
  status: "passed" | "failed" | "not_run" | "blocked";
  executable: string;
  args: string[];
  cwd: string;
  startedAt: string;
  completedAt: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  evidenceDigest: string;
};

function bounded(value: string) { return Buffer.from(value, "utf8").subarray(0, MAX_OUTPUT_BYTES).toString("utf8"); }
function digest(value: unknown) { return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

export async function executeIndependentTest(command: VerificationCommand, cwd: string, timeoutSeconds = 120): Promise<IndependentTestEvidence> {
  const executable = path.basename(command.executable).toLowerCase();
  if (!allowedExecutables.has(executable)) return blocked(command, cwd, "test executable is not allowlisted");
  if (!Array.isArray(command.args) || command.args.length > 12 || command.args.some(arg => typeof arg !== "string" || arg.length > 1000 || /[;&|<>`]/.test(arg))) return blocked(command, cwd, "test arguments are outside the bounded policy");
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > MAX_SECONDS) return blocked(command, cwd, "test timeout is outside the bounded policy");
  const startedAt = new Date().toISOString();
  const started = Date.now();
  let stdout = "";
  let stderr = "";
  let child: ReturnType<typeof spawn>;
  try { child = spawn(command.executable, command.args, { cwd, env: safeEnvironment(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); }
  catch { return blocked(command, cwd, "test process could not be started"); }
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeoutSeconds * 1000);
  child.stdout?.on("data", chunk => { stdout = bounded(stdout + chunk.toString()); });
  child.stderr?.on("data", chunk => { stderr = bounded(stderr + chunk.toString()); });
  const exitCode = await new Promise<number | null>(resolve => child.once("close", code => resolve(code)));
  clearTimeout(timer);
  const completedAt = new Date().toISOString();
  const evidence = { status: timedOut ? "failed" : exitCode === 0 ? "passed" : "failed", executable: command.executable, args: command.args, cwd: path.resolve(cwd), startedAt, completedAt, exitCode, stdout, stderr, durationMs: Date.now() - started } as const;
  return { ...evidence, evidenceDigest: digest(evidence) };
}

function safeEnvironment() {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE", "LANG", "LC_ALL"]) if (process.env[name] !== undefined) env[name] = process.env[name];
  env.RYZE_GOVERNED_TEST = "true";
  env.RYZE_NETWORK_POLICY = "deny";
  return env;
}

function blocked(command: VerificationCommand, cwd: string, reason: string): IndependentTestEvidence {
  const now = new Date().toISOString();
  const evidence = { status: "blocked" as const, executable: command.executable, args: command.args, cwd: path.resolve(cwd), startedAt: now, completedAt: now, exitCode: null, stdout: "", stderr: reason, durationMs: 0 };
  return { ...evidence, evidenceDigest: digest(evidence) };
}

function inside(root: string, relative: string) {
  const target = path.resolve(root, relative);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error("Workspace diff path escaped root.");
  return target;
}

export function inventoryWorkspaceChanges(input: { snapshot: ApprovedSourceSnapshot; workspaceRoot: string; allowedPaths: string[] }) {
  const allowed = input.allowedPaths.map(validateWorkspaceRelativePath);
  const files = new Map(input.snapshot.files.map(file => [file.path, file]));
  const paths = new Set<string>();
  for (const relative of input.snapshot.files.map(file => file.path)) if (allowed.some(prefix => relative === prefix || relative.startsWith(`${prefix}/`))) paths.add(relative);
  const walk = (directory: string, prefix: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === "workspace-manifest.json" || entry.name === "source-manifest.json") continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(directory, entry.name), relative); else paths.add(relative);
    }
  };
  walk(input.workspaceRoot, "");
  return Array.from(paths).sort().map(relative => {
    const target = inside(input.workspaceRoot, relative);
    const baseline = files.get(relative);
    if (!fs.existsSync(target)) return { path: relative, change: "deleted" as const, bytes: 0, digest: baseline?.sha256 ?? crypto.createHash("sha256").update("").digest("hex") };
    const bytes = fs.readFileSync(target);
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    if (!baseline) return { path: relative, change: "added" as const, bytes: bytes.length, digest: sha256 };
    if (baseline.sha256 !== sha256) return { path: relative, change: "modified" as const, bytes: bytes.length, digest: sha256 };
    return null;
  }).filter((value): value is { path: string; change: "added" | "modified" | "deleted"; bytes: number; digest: string } => value !== null);
}
