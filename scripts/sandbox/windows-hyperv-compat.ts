import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const image = process.env.RYZE_HYPERV_NODE_IMAGE ?? "node:20-windowsservercore-ltsc2022";
const reportPath = process.env.RYZE_HYPERV_REPORT ?? path.join(process.cwd(), "windows-hyperv-compatibility.json");

type CommandResult = { ok: boolean; code: number | null; stdout: string; stderr: string };
type Check = { id: string; passed: boolean; observed: string; detail?: string };

async function command(file: string, args: string[], timeout = 120_000): Promise<CommandResult> {
  try {
    const result = await execFileAsync(file, args, { timeout, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
    return { ok: true, code: 0, stdout: result.stdout.slice(0, 200_000), stderr: result.stderr.slice(0, 20_000) };
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { code?: number | string; stdout?: string; stderr?: string };
    return { ok: false, code: typeof failure.code === "number" ? failure.code : null, stdout: String(failure.stdout ?? "").slice(0, 200_000), stderr: String(failure.stderr ?? failure.message ?? "").slice(0, 20_000) };
  }
}

function check(id: string, result: CommandResult, detail?: string): Check {
  return { id, passed: result.ok, observed: result.ok ? "passed" : `failed:${result.code ?? "unknown"}`, ...(detail ? { detail } : {}) };
}

function probeSource() {
  return String.raw`const fs = require("node:fs");
const dns = require("node:dns");
const http = require("node:http");
const source = "C:\\ryze-bundle\\source\\marker.txt";
const output = "C:\\ryze-bundle\\output\\probe.json";
const result = { markerRead: false, sourceWriteDenied: false, dnsDenied: false, httpDenied: false, outputWritten: false };
try { result.markerRead = fs.readFileSync(source, "utf8") === "RYZE_HYPERV_SOURCE_MARKER\\n"; } catch {}
try { fs.writeFileSync(source, "tampered", "utf8"); } catch { result.sourceWriteDenied = true; }
const dnsCheck = new Promise(resolve => dns.lookup("example.com", error => { result.dnsDenied = Boolean(error); resolve(); }));
const httpCheck = new Promise(resolve => { const request = http.get("http://example.com/", { timeout: 1500 }, response => { response.resume(); resolve(); }); request.on("error", () => resolve()); request.on("timeout", () => { request.destroy(); resolve(); }); });
Promise.all([dnsCheck, httpCheck]).then(() => { try { fs.writeFileSync(output, JSON.stringify(result), "utf8"); result.outputWritten = true; } catch {} process.stdout.write("RYZE_HYPERV_JSON:" + JSON.stringify(result)); process.exit(result.markerRead && result.sourceWriteDenied && result.dnsDenied && result.httpDenied && result.outputWritten ? 0 : 17); }).catch(() => process.exit(18));`;
}

async function main() {
  const checks: Check[] = [];
  const host = await command("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "ConvertTo-Json -Compress @{computer=$env:COMPUTERNAME; hypervisor=(Get-CimInstance Win32_ComputerSystem).HypervisorPresent; os=(Get-CimInstance Win32_OperatingSystem).Caption; build=(Get-CimInstance Win32_OperatingSystem).BuildNumber}"], 30_000);
  checks.push(check("windows-host-query", host));
  const docker = await command("docker", ["version", "--format", "{{json .}}"], 30_000);
  checks.push(check("docker-cli-and-engine", docker));
  const report: Record<string, unknown> = {
    version: "ryze-windows-hyperv-compatibility-v1",
    runner: process.env.RUNNER_NAME ?? os.hostname(),
    platform: process.platform,
    node: process.version,
    image,
    host: { stdout: host.stdout, stderr: host.stderr },
    docker: { stdout: docker.stdout, stderr: docker.stderr },
    checks,
    status: "blocked",
  };
  if (!docker.ok) return finish(report, checks);

  const imageReady = process.env.RYZE_HYPERV_IMAGE_PREBUILT === "1"
    ? await command("docker", ["image", "inspect", image, "--format", "{{.Id}}"], 30_000)
    : await command("docker", ["pull", image], 300_000);
  checks.push(check("pinned-node-image-available", imageReady, `image=${image};prebuilt=${process.env.RYZE_HYPERV_IMAGE_PREBUILT === "1"}`));
  report.imageAcquisition = { stdout: imageReady.stdout, stderr: imageReady.stderr };
  if (!imageReady.ok) return finish(report, checks);
  const inspect = await command("docker", ["image", "inspect", image, "--format", "{{json .}}"], 30_000);
  checks.push(check("node-image-inspect", inspect));
  report.imageInspect = { stdout: inspect.stdout, stderr: inspect.stderr };
  if (!inspect.ok) return finish(report, checks);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-hyperv-compat-"));
  const source = path.join(root, "source");
  const output = path.join(root, "output");
  fs.mkdirSync(source, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(source, "marker.txt"), "RYZE_HYPERV_SOURCE_MARKER\n", { mode: 0o444 });
  fs.writeFileSync(path.join(source, "probe.cjs"), probeSource(), { mode: 0o444 });
  try {
    const sourceMount = `${source}:C:\\ryze-bundle\\source:ro`;
    const outputMount = `${output}:C:\\ryze-bundle\\output`;
    const run = await command("docker", ["run", "--isolation=hyperv", "--network=none", "--rm", "-v", sourceMount, "-v", outputMount, image, "node", "C:\\ryze-bundle\\source\\probe.cjs"], 120_000);
    checks.push(check("hyperv-isolated-node-probe", run, "isolation=hyperv;network=none"));
    report.run = { stdout: run.stdout, stderr: run.stderr, code: run.code };
    const outputFile = path.join(output, "probe.json");
    if (fs.existsSync(outputFile)) {
      report.probe = JSON.parse(fs.readFileSync(outputFile, "utf8"));
      checks.push({ id: "probe-output-collected", passed: true, observed: "passed" });
    } else checks.push({ id: "probe-output-collected", passed: false, observed: "missing" });
    const probe = report.probe as Record<string, unknown> | undefined;
    if (probe) {
      for (const id of ["markerRead", "sourceWriteDenied", "dnsDenied", "httpDenied", "outputWritten"]) checks.push({ id: `probe-${id}`, passed: probe[id] === true, observed: String(probe[id]) });
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  return finish(report, checks);
}

function finish(report: Record<string, unknown>, checks: Check[]) {
  const passed = checks.length > 0 && checks.every(item => item.passed);
  report.checks = checks;
  report.status = passed ? "compatible" : "blocked";
  report.completedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

if (process.platform !== "win32") {
  await finish({ version: "ryze-windows-hyperv-compatibility-v1", status: "blocked", reason: "This diagnostic must run on Windows." }, [{ id: "windows-runner", passed: false, observed: process.platform }]);
} else {
  await main();
}
