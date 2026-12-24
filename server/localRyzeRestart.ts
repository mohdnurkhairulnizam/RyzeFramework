import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const RESTART_DELAY_MS = 2_500;

export type LocalRyzeRestartDependencies = {
  localMode?: boolean;
  platform?: NodeJS.Platform;
  rootDir?: string;
  exists?: (filePath: string) => boolean;
  launch?: typeof spawn;
  schedule?: typeof setTimeout;
};

/**
 * Queue an owner-requested local Windows restart. The fixed PowerShell helper
 * verifies the recorded PID/process before stopping it, then calls Start-Ryze.ps1.
 * Delaying launch gives tRPC time to deliver its accepted response to the UI.
 */
export function requestLocalRyzeRestart(dependencies: LocalRyzeRestartDependencies = {}) {
  const localMode = dependencies.localMode ?? process.env.RYZE_LOCAL_MODE === "true";
  const platform = dependencies.platform ?? process.platform;
  if (!localMode || platform !== "win32") throw new Error("Ryze restart is available only in local Windows mode.");

  const rootDir = dependencies.rootDir ?? process.cwd();
  const helperPath = path.resolve(rootDir, "scripts", "windows", "Restart-Ryze-ForWatchdog.ps1");
  if (!(dependencies.exists ?? existsSync)(helperPath)) throw new Error("The fixed Ryze restart helper is missing; no process was stopped.");

  const schedule = dependencies.schedule ?? setTimeout;
  const launch = dependencies.launch ?? spawn;
  const timer = schedule(() => {
    const child = launch("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      helperPath,
    ], { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", error => console.error("Could not start the fixed Ryze restart helper.", error.message));
    child.unref();
  }, RESTART_DELAY_MS);
  timer.unref?.();
  return { accepted: true as const, delayMs: RESTART_DELAY_MS };
}
