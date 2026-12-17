import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * Governed desktop inspection (WS4 desktop component) — read-only window
 * metadata only.
 *
 * Scope: list visible top-level windows (process id, process name, window
 * title) on the owner's own Windows session, behind an explicit opt-in flag.
 * Deliberately NOT provided: mouse/keyboard injection, window activation,
 * pixel capture, process control, or any interaction with other users'
 * desktops. Microsoft's UIPI/UIAccess model requires a signed UIAccess
 * application installed in a protected path for elevation-safe automation, and
 * SendInput/UI messages are silently blocked across integrity levels; an
 * unsigned, ungoverned injection path would create an unverifiable boundary.
 *
 * Fail-closed: disabled by default; unavailable on non-Windows platforms;
 * bounded timeout, output size and entry count; titles are sanitized and never
 * persisted by this module.
 */

export const DESKTOP_INSPECTION_VERSION = "ryze-desktop-inspection-v1" as const;
export const DESKTOP_MAX_WINDOWS = 40;
export const DESKTOP_TIMEOUT_MS = 4000;

export type DesktopInspectionStatus = { version: typeof DESKTOP_INSPECTION_VERSION; enabled: boolean; platformSupported: boolean; available: boolean; reason: string };
export type DesktopWindowInfo = { pid: number; processName: string; title: string };

export class DesktopInspectionUnavailableError extends Error {}

export function desktopInspectionStatus(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): DesktopInspectionStatus {
  const enabled = env.RYZE_DESKTOP_INSPECTION_ENABLED === "1";
  const platformSupported = platform === "win32";
  const reason = !platformSupported ? "Desktop inspection is Windows-only." : !enabled ? "Desktop inspection is disabled; set RYZE_DESKTOP_INSPECTION_ENABLED=1 to allow read-only window metadata listing." : "Read-only window metadata listing is enabled. Input injection, activation and screen capture are not provided.";
  return { version: DESKTOP_INSPECTION_VERSION, enabled, platformSupported, available: platformSupported && enabled, reason };
}

const SCRIPT = "$ErrorActionPreference='Stop'; Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Sort-Object ProcessName,Id | Select-Object -First 40 Id,ProcessName,MainWindowTitle | ConvertTo-Json -Compress";

export function sanitizeDesktopTitle(title: unknown): string {
  if (typeof title !== "string") return "";
  return title.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}

export function parseDesktopWindowList(stdout: string): DesktopWindowInfo[] {
  const text = stdout.trim();
  if (!text) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new DesktopInspectionUnavailableError("Desktop window list was not valid JSON."); }
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const seen = new Set<number>();
  const out: DesktopWindowInfo[] = [];
  for (const row of rows.slice(0, DESKTOP_MAX_WINDOWS * 2)) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const pid = record.Id;
    if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid < 1 || seen.has(pid)) continue;
    const title = sanitizeDesktopTitle(record.MainWindowTitle);
    if (!title) continue;
    const processName = sanitizeDesktopTitle(record.ProcessName).replace(/[^A-Za-z0-9._-]/g, "").slice(0, 60) || "unknown";
    seen.add(pid); out.push({ pid, processName, title });
    if (out.length >= DESKTOP_MAX_WINDOWS) break;
  }
  return out;
}

export async function listDesktopWindows(options: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  run?: (command: string, args: string[], options: { timeout: number; maxBuffer: number; windowsHide: boolean }) => Promise<{ stdout: string }>;
} = {}): Promise<DesktopWindowInfo[]> {
  const status = desktopInspectionStatus(options.env ?? process.env, options.platform ?? process.platform);
  if (!status.available) throw new DesktopInspectionUnavailableError(status.reason);
  const run = options.run ?? (async (command, args, opts) => { const result = await promisify(execFile)(command, args, opts); return { stdout: String(result.stdout) }; });
  try {
    const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", SCRIPT], { timeout: DESKTOP_TIMEOUT_MS, maxBuffer: 64 * 1024, windowsHide: true });
    return parseDesktopWindowList(stdout);
  } catch (error) {
    if (error instanceof DesktopInspectionUnavailableError) throw error;
    throw new DesktopInspectionUnavailableError("Desktop window listing failed or timed out.");
  }
}
