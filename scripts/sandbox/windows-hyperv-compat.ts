import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const image = process.env.RYZE_HYPERV_NODE_IMAGE ?? "node:20-windowsservercore-ltsc2022";
const reportPath = process.env.RYZE_HYPERV_REPORT ?? path.join(process.cwd(), "windows-hyperv-compatibility.json");
const networkName = process.env.RYZE_HYPERV_NETWORK ?? "ryze-hyperv-internal";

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
try { result.markerRead = fs.readFileSync(source, "utf8").trim() === "RYZE_HYPERV_SOURCE_MARKER"; } catch {}
try { fs.writeFileSync(source, "tampered", "utf8"); } catch { result.sourceWriteDenied = true; }
const dnsCheck = new Promise(resolve => dns.lookup("example.com", error => { result.dnsDenied = Boolean(error); resolve(); }));
const httpCheck = new Promise(resolve => { const request = http.get("http://example.com/", { timeout: 1500 }, response => { response.resume(); resolve(); }); request.on("error", () => resolve()); request.on("timeout", () => { request.destroy(); resolve(); }); });
Promise.all([dnsCheck, httpCheck]).then(() => { try { result.outputWritten = true; fs.writeFileSync(output, JSON.stringify(result), "utf8"); } catch {} process.stdout.write("RYZE_HYPERV_JSON:" + JSON.stringify(result)); process.exit(result.markerRead && result.sourceWriteDenied && result.dnsDenied && result.httpDenied && result.outputWritten ? 0 : 17); }).catch(() => process.exit(18));`;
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
    network: networkName,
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

  if (networkName === "none") {
    checks.push({ id: "strict-no-network-mode", passed: true, observed: "docker-network-none;all-proxy-variables-cleared" });
  } else {
    const existingNetwork = await command("docker", ["network", "inspect", networkName, "--format", "{{json .}}"], 30_000);
    const network = existingNetwork.ok ? existingNetwork : await command("docker", ["network", "create", "--driver", "nat", "--internal", networkName], 60_000);
    checks.push(check("hns-internal-network", network, `network=${networkName}`));
    report.networkInspect = { stdout: network.stdout, stderr: network.stderr };
    if (!network.ok) return finish(report, checks);
    const inspectedNetwork = existingNetwork.ok ? existingNetwork : await command("docker", ["network", "inspect", networkName, "--format", "{{json .}}"], 30_000);
    report.networkInspect = { stdout: inspectedNetwork.stdout, stderr: inspectedNetwork.stderr };
    if (!inspectedNetwork.ok) {
      checks.push(check("hns-internal-network-inspect", inspectedNetwork));
      return finish(report, checks);
    }
    try {
      const networkInfo = JSON.parse(inspectedNetwork.stdout) as { Driver?: string; Internal?: boolean };
      checks.push({ id: "hns-network-is-internal", passed: networkInfo.Driver === "nat" && networkInfo.Internal === true, observed: `driver=${networkInfo.Driver ?? "unknown"};internal=${String(networkInfo.Internal)}` });
    } catch {
      checks.push({ id: "hns-network-is-internal", passed: false, observed: "invalid-inspect-json" });
    }
    if (!checks.at(-1)?.passed) return finish(report, checks);
  }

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
    const run = await command("docker", ["run", "--isolation=hyperv", `--network=${networkName}`, "--rm", "-e", "HTTP_PROXY=", "-e", "HTTPS_PROXY=", "-e", "ALL_PROXY=", "-e", "NO_PROXY=*", "-e", "http_proxy=", "-e", "https_proxy=", "-e", "all_proxy=", "-e", "no_proxy=*", "-v", sourceMount, "-v", outputMount, image, "C:\\ryze-bundle\\source\\probe.cjs"], 120_000);
    checks.push(check("hyperv-isolated-node-probe", run, `isolation=hyperv;network=${networkName};proxies=cleared`));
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
