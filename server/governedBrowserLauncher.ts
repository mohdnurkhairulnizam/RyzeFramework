import { spawn, execFile, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, readFile, chmod } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { assertBrowserIdentifier, assertBrowserOwner } from "./governedBrowserStore";
import { assertBrowserSafePath, isBrowserLoopbackTestEnabled } from "./governedBrowserPolicy";
const execFileAsync = promisify(execFile);
export type BrowserProfileLayout = { rootDir: string; profileDir: string; downloadDir: string };
export function browserDataRoot(environment: NodeJS.ProcessEnv = process.env, home = os.homedir()): string { return path.resolve(environment.LOCALAPPDATA || home, "RyzeFramework", "browser"); }
export function createBrowserProfileLayout(ownerId: number, taskId: string, environment: NodeJS.ProcessEnv = process.env, home = os.homedir()): BrowserProfileLayout {
  assertBrowserOwner(ownerId); assertBrowserIdentifier(taskId, "task");
  const rootDir = browserDataRoot(environment,home);
  const profileDir = assertBrowserSafePath(path.join(rootDir, `owner-${ownerId}`, `task-${taskId}`),rootDir);
  return { rootDir, profileDir, downloadDir: assertBrowserSafePath(path.join(profileDir, "downloads"),profileDir) };
}
async function executableAt(candidate: string | undefined, options: { platform?: NodeJS.Platform } = {}): Promise<string | null> {
  if (!candidate || !(options.platform===undefined || options.platform===process.platform ? path.isAbsolute(candidate) : path.win32.isAbsolute(candidate))) return null;
  try { await access(candidate,constants.X_OK); return options.platform===undefined || options.platform===process.platform ? path.resolve(candidate) : path.win32.normalize(candidate); } catch { return null; }
}
export function browserExecutableCandidates(options: { platform?: NodeJS.Platform; environment?: NodeJS.ProcessEnv; pathValue?: string } = {}): string[] {
  const platform = options.platform ?? process.platform; const environment = options.environment ?? process.env;
  if (environment.RYZE_BROWSER_BINARY) return [platform==="win32"?path.win32.normalize(environment.RYZE_BROWSER_BINARY):path.resolve(environment.RYZE_BROWSER_BINARY)];
  if (platform === "win32") {
    const roots = [environment.ProgramFiles,environment["ProgramFiles(x86)"],environment.LOCALAPPDATA].filter((value): value is string => Boolean(value));
    return [...roots.map(root => path.win32.join(root,"Microsoft","Edge","Application","msedge.exe")),...roots.map(root => path.win32.join(root,"Google","Chrome","Application","chrome.exe"))].slice(0,8);
  }
  const pathValue = options.pathValue ?? environment.PATH ?? "";
  return pathValue.split(path.delimiter).filter(item => path.isAbsolute(item)).flatMap(directory => ["chromium","chromium-browser","google-chrome"].map(name => path.join(directory,name))).slice(0,64);
}
export async function discoverBrowserBinary(options: { platform?: NodeJS.Platform; environment?: NodeJS.ProcessEnv; pathValue?: string } = {}): Promise<string | null> {
  for (const candidate of browserExecutableCandidates(options)) { const found = await executableAt(candidate,{platform:options.platform}); if (found) return found; }
  return null;
}
export async function prepareBrowserProfile(layout: BrowserProfileLayout) {
  await mkdir(layout.profileDir,{recursive:true,mode:0o700}); await mkdir(layout.downloadDir,{recursive:true,mode:0o700});
  if (process.platform !== "win32") { await chmod(layout.profileDir,0o700); await chmod(layout.downloadDir,0o700); }
}
export function browserLaunchArguments(layout: BrowserProfileLayout, visible = false, isolateExternalNetwork = false): string[] {
  const args = ["--remote-debugging-address=127.0.0.1","--remote-debugging-port=0",`--user-data-dir=${layout.profileDir}`,"--no-first-run","--no-default-browser-check","--disable-sync","--disable-extensions","--disable-background-networking","--disable-component-update","--disable-breakpad","--password-store=basic","--window-size=1280,900"];
  if (!visible) args.push("--headless=new");
  if (isolateExternalNetwork) args.push("--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost", "--proxy-server=http://127.0.0.1:9");
  args.push("about:blank"); return args;
}
export let lastBrowserCleanupReason = "not-attempted";
export function recordBrowserCleanupFailure() { lastBrowserCleanupReason="adapter-stop-error"; }
export type BrowserProcess = { process: ChildProcess; pid: number; profileDir: string; processIdentity: string; executable: string };
export type BrowserProcessAdapter = { launch: (input: { executable: string; args: string[]; cwd: string; timeoutMs: number }) => Promise<BrowserProcess>; stop: (browser: BrowserProcess) => Promise<boolean>; verifyOrphan: (input: { pid: number; profileDir: string; processIdentity: string }) => Promise<BrowserProcess | null> };
function safeStderr(line: string): string { return line.replace(/[^\x20-\x7e]/g,"").replace(/[A-Za-z0-9_+/=-]{32,}/g,"[redacted]").slice(0,1000); }
async function linuxProcess(pid: number): Promise<{ processIdentity: string; cmdline: string } | null> {
  if (process.platform !== "linux" || !Number.isSafeInteger(pid) || pid < 2) return null;
  try { const [stat,cmdline] = await Promise.all([readFile(`/proc/${pid}/stat`,"utf8"),readFile(`/proc/${pid}/cmdline`,"utf8")]); const close = stat.lastIndexOf(")"); const fields = stat.slice(close+2).trim().split(/\s+/); return { processIdentity: `linux:${pid}:${fields[19]}`,cmdline: cmdline.replaceAll("\0"," ").trim().slice(0,65536) }; } catch { return null; }
}
async function windowsProcess(pid: number): Promise<{ processIdentity: string; cmdline: string } | null> {
  if (process.platform !== "win32" || !Number.isSafeInteger(pid) || pid < 2) return null;
  try { const { stdout } = await execFileAsync("powershell.exe",["-NoProfile","-NonInteractive","-Command",`$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' -ErrorAction Stop; if($p){$p | Select-Object ProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress}`],{timeout:8000,maxBuffer:65536,windowsHide:true}); const value = JSON.parse(stdout); if (!value.CommandLine || !value.CreationDate) return null; return { processIdentity:`win32:${pid}:${String(value.CreationDate)}`,cmdline:String(value.CommandLine).slice(0,65536) }; } catch { return null; }
}
async function inspectProcess(pid: number) { return process.platform === "win32" ? windowsProcess(pid) : linuxProcess(pid); }
async function descendants(pid: number): Promise<number[]> {
  const output = new Set<number>(); const queue = [pid];
  while (queue.length && output.size < 128) { const parent = queue.shift()!; const children = process.platform === "linux" ? await linuxChildren(parent) : await windowsChildren(parent); for (const child of children) if (!output.has(child) && child !== pid) { output.add(child); queue.push(child); } }
  return Array.from(output).reverse();
}
async function linuxChildren(pid: number): Promise<number[]> {
  try { const { stdout } = await execFileAsync("pgrep",["-P",String(pid)],{timeout:2000,maxBuffer:8192}); return stdout.trim().split(/\s+/).map(Number).filter(value => Number.isSafeInteger(value) && value > 1).slice(0,64); } catch { return []; }
}
async function windowsChildren(pid: number): Promise<number[]> {
  try { const { stdout } = await execFileAsync("powershell.exe",["-NoProfile","-NonInteractive","-Command",`Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | Select-Object -ExpandProperty ProcessId`],{timeout:3000,maxBuffer:8192,windowsHide:true}); return stdout.trim().split(/\s+/).map(Number).filter(value => Number.isSafeInteger(value) && value > 1).slice(0,64); } catch { return []; }
}
async function verifiedTree(browser: BrowserProcess): Promise<number[]> {
  const own = await inspectProcess(browser.pid);
  if (!own || own.processIdentity !== browser.processIdentity || !own.cmdline.includes(`--user-data-dir=${browser.profileDir}`)) return [];
  return [browser.pid,...await descendants(browser.pid)];
}
export function createBrowserProcessAdapter(launchImpl: typeof spawn = spawn): BrowserProcessAdapter {
  return {
    launch: ({ executable,args,cwd,timeoutMs }) => new Promise((resolve,reject) => {
      const child = launchImpl(executable,args,{cwd,windowsHide:true,stdio:["ignore","ignore","pipe"],env:{ ...process.env }});
      let settled = false; let stderr = ""; let identity: string | null = null;
      const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); if (error) { void terminateOwned(child.pid,cwd,null).finally(() => reject(error)); } };
      const timer = setTimeout(() => finish(new Error("Browser launch timed out waiting for a loopback CDP endpoint.")),timeoutMs);
      child.once("error", () => finish(new Error("Browser executable could not be started.")));
      child.once("exit",(code,signal) => finish(new Error(`Browser exited before its CDP endpoint became available (code ${code ?? "none"}, signal ${signal ?? "none"}).`)));
      child.stderr?.on("data",(bytes: Buffer) => {
        stderr = (stderr+bytes.toString("utf8")).slice(-65536);
        const line = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[A-Za-z0-9-]+)/.exec(stderr);
        if (!line || settled || !child.pid) return;
        const pid = child.pid; const profileDir = path.resolve(cwd);
        (async () => { const info = await inspectProcess(pid); if (!info || !info.cmdline.includes(`--user-data-dir=${profileDir}`)) throw new Error("Browser process identity could not be verified."); identity = info.processIdentity; if (settled) return; settled = true; clearTimeout(timer); const port = Number(new URL(line[1]).port); if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Browser CDP endpoint port is invalid."); child.stderr?.removeAllListeners("data"); child.stderr?.resume(); child.stderr?.on("data",() => undefined); const result = { process:child,pid,profileDir,processIdentity:info.processIdentity,executable:path.resolve(executable),cdpUrl:line[1] }; resolve(result); })().catch(error => { void terminateOwned(pid,profileDir,identity).finally(() => reject(error)); });
      });
    }),
    verifyOrphan: async input => {
      const info = await inspectProcess(input.pid); if (!info || info.processIdentity !== input.processIdentity || !info.cmdline.includes(`--user-data-dir=${path.resolve(input.profileDir)}`)) return null;
      return { process:{ pid:input.pid, exitCode:null, once:() => undefined, removeListener:() => undefined, stderr:null } as unknown as ChildProcess,pid:input.pid,profileDir:path.resolve(input.profileDir),processIdentity:info.processIdentity,executable:"" };
    },
    stop: async browser => {
      lastBrowserCleanupReason="attempted";
      if (browser.process?.exitCode != null || browser.process?.signalCode != null) {lastBrowserCleanupReason="parent-exited";return true;}
      const info = await inspectProcess(browser.pid);
      if (!info) {lastBrowserCleanupReason="already-absent";return true;}
      if (info.processIdentity !== browser.processIdentity || !info.cmdline.includes(`--user-data-dir=${path.resolve(browser.profileDir)}`)) { lastBrowserCleanupReason="identity-mismatch"; return false; }
      if ((await verifiedTree(browser)).length > 0) await terminateOwned(browser.pid,browser.profileDir,browser.processIdentity);
      const deadline=Date.now()+4000;
      while(Date.now()<deadline) {
        const current=await inspectProcess(browser.pid);
        if(!current) {lastBrowserCleanupReason="verified-exit";return true;}
        if(current.processIdentity!==browser.processIdentity || !current.cmdline.includes(`--user-data-dir=${path.resolve(browser.profileDir)}`)) {lastBrowserCleanupReason="identity-changed";return true;}
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      lastBrowserCleanupReason="identity-verified-exit-timeout";return false;
    },
  };
}
/** Kill descendants before parents; never touch an unverified/reused PID. */
async function terminateOwned(pid: number | undefined, profileDir: string, identity: string | null): Promise<boolean> {
  if (!pid) return false;
  const placeholder: BrowserProcess = { pid,profileDir:path.resolve(profileDir),processIdentity:identity ?? "",executable:"",process:null as unknown as ChildProcess };
  if (!identity) { const info = await inspectProcess(pid); if (!info || !info.cmdline.includes(`--user-data-dir=${placeholder.profileDir}`)) return false; placeholder.processIdentity = info.processIdentity; }
  const tree = await verifiedTree(placeholder); if (!tree.length) return false;
  for (const target of tree) { try { process.kill(target,"SIGKILL"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw new Error("Verified browser process could not be stopped."); } }
  const deadline = Date.now()+4000;
  while (Date.now() < deadline) { const current = await inspectProcess(pid); if (!current || current.processIdentity !== placeholder.processIdentity) return true; await new Promise(resolve => setTimeout(resolve,50)); }
  return false;
}
export async function launchGovernedBrowser(input: { layout: BrowserProfileLayout; visible?: boolean; timeoutMs?: number; adapter?: BrowserProcessAdapter; isolateExternalNetworkForTests?: boolean }): Promise<BrowserProcess & { cdpUrl: string }> {
  const executable = await discoverBrowserBinary(); if (!executable) throw new Error("No Microsoft Edge or Chromium-family browser executable was found. Install Edge/Chrome or configure RYZE_BROWSER_BINARY.");
  await prepareBrowserProfile(input.layout);
  const adapter = input.adapter ?? createBrowserProcessAdapter();
  const browser = await adapter.launch({ executable,args:browserLaunchArguments(input.layout,input.visible,input.isolateExternalNetworkForTests&&isBrowserLoopbackTestEnabled()),cwd:input.layout.profileDir,timeoutMs:Math.min(input.timeoutMs ?? 15000,30000) });
  return { ...browser,cdpUrl:(browser as unknown as { cdpUrl:string }).cdpUrl };
}
export async function reconcileBrowserOrphans(input: { records: Array<{ pid: number | null; profileDir: string; processIdentity: string | null }>; adapter?: BrowserProcessAdapter }): Promise<{ killed: number; skipped: number }> {
  const adapter = input.adapter ?? createBrowserProcessAdapter(); let killed = 0; let skipped = 0;
  for (const record of input.records.slice(0,20)) { if (!record.pid || !record.processIdentity) { skipped++; continue; } const browser = await adapter.verifyOrphan({ pid:record.pid,profileDir:record.profileDir,processIdentity:record.processIdentity }); if (!browser || await adapter.stop(browser)) killed++; else skipped++; }
  return { killed,skipped };
}
