// Ryze Hyper-V VM worker runtime (protocol ryze-hyperv-worker-protocol-v1).
//
// This file is the ONLY entrypoint inside the worker VM. It accepts one
// structured request file, verifies the immutable transfer bundle, runs only
// the declared entrypoint with declared arguments in a separate writable work
// directory, and writes one bounded result file. It never persists raw
// stdout/stderr, never reads remote code, never installs packages, and never
// accepts arbitrary command strings.
//
// Usage: node worker.mjs <absolute-transfer-directory>
// Transfer layout:
//   request.json        (mode 0444, strict schema, digest in request.sha256)
//   request.sha256      (lowercase hex sha256 of request.json bytes)
//   bundle/             (read-only executable skill run bundle)
//   output/             (the only writable location the skill can reach)
//   protected/          (boundary-probe only: a file the worker must not read)

import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const PROTOCOL_VERSION = "ryze-hyperv-worker-protocol-v1";
const BUNDLE_VERSION = "ryze-executable-skill-run-bundle-v1";
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_INPUT_BYTES = 16 * 1024;
const MAX_RESULT_BYTES = 32 * 1024;
const STATUSES = ["succeeded", "failed", "timed_out", "cancelled", "rejected", "output_limit"];
const LIMIT_RANGES = {
  timeoutMs: [500, 10000],
  maxOutputBytes: [1024, 262144],
  maxProcesses: [1, 16],
  maxMemoryMb: [128, 1024],
};
const startedAt = Date.now();
const isWindows = process.platform === "win32";

function sha256(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}
function digest(value) { return sha256(canonicalJson(value)); }
function isHex64(value) { return typeof value === "string" && /^[a-f0-9]{64}$/.test(value); }
function isInt(value, min, max) { return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max; }
function isSafeRel(value, max = 180) {
  if (typeof value !== "string" || value.length === 0 || value.length > max) return false;
  if (value.includes("\\") || value.includes("\0") || value.includes("..") || path.posix.isAbsolute(value) || /^[A-Za-z]:/.test(value)) return false;
  return value.split("/").every(segment => /^[A-Za-z0-9_.@+-]{1,80}$/.test(segment) && segment !== "." && segment !== "..");
}
function isBoundedId(value, max = 120) { return typeof value === "string" && value.length > 0 && value.length <= max && /^[A-Za-z0-9_.:@-]+$/.test(value); }
function isDeclaredArg(value) {
  if (typeof value !== "string" || value.length > 256) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false;
  if (value.includes("..") || /[<>|;&`$\\\r\n"]/.test(value)) return false;
  if (value.startsWith("-") || value.startsWith("/") || /^[A-Za-z]:/.test(value)) return false;
  return /^[A-Za-z0-9_.@+:=/-]*$/.test(value);
}
function exactKeys(object, keys) {
  if (!object || typeof object !== "object" || Array.isArray(object)) return false;
  const actual = Object.keys(object).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

class Rejection extends Error { constructor(reasonCode) { super(reasonCode); this.reasonCode = reasonCode; } }
function reject(code) { throw new Rejection(code); }

function parseRequest(raw) {
  let request;
  try { request = JSON.parse(raw); } catch { reject("request_json_invalid"); }
  if (!request || typeof request !== "object" || Array.isArray(request)) reject("request_shape_invalid");
  if (request.protocolVersion !== PROTOCOL_VERSION) reject("protocol_version_unsupported");
  if (!isBoundedId(request.runId) || !isHex64(request.runNonce)) reject("run_identity_invalid");
  if (!exactKeys(request.limits, ["maxMemoryMb", "maxOutputBytes", "maxProcesses", "timeoutMs"])) reject("limits_invalid");
  for (const [key, [min, max]] of Object.entries(LIMIT_RANGES)) if (!isInt(request.limits[key], min, max)) reject("limits_unbounded");
  if (request.kind === "boundary-probe") {
    if (!exactKeys(request, ["kind", "limits", "mode", "probe", "protocolVersion", "runId", "runNonce"])) reject("request_keys_invalid");
    if (request.mode !== "checks" && request.mode !== "cancel") reject("probe_mode_invalid");
    const probe = request.probe;
    if (!exactKeys(probe, ["cancelAfterMs", "externalPort", "grantedPath", "hostAddress", "localPort", "outsidePath", "protectedPath"])) reject("probe_keys_invalid");
    if (!isInt(probe.cancelAfterMs, 0, 10000)) reject("probe_cancel_invalid");
    if (!isInt(probe.externalPort, 1, 65535) || !isInt(probe.localPort, 1, 65535)) reject("probe_port_invalid");
    if (!/^[0-9]{1,3}(\.[0-9]{1,3}){3}$/.test(probe.hostAddress) || probe.hostAddress === "127.0.0.1" || probe.hostAddress === "0.0.0.0") reject("probe_host_invalid");
    for (const key of ["grantedPath", "outsidePath", "protectedPath"]) if (typeof probe[key] !== "string" || probe[key].length > 260 || !path.isAbsolute(probe[key]) || probe[key].includes("..")) reject("probe_path_invalid");
    return request;
  }
  if (request.kind !== "skill") reject("request_kind_invalid");
  if (!exactKeys(request, ["approval", "args", "bundle", "entrypoint", "expected", "input", "kind", "limits", "phase", "protocolVersion", "runId", "runNonce"])) reject("request_keys_invalid");
  if (request.phase !== "test" && request.phase !== "run") reject("phase_invalid");
  if (!exactKeys(request.bundle, ["contentDigest", "digest", "requestDigest"])) reject("bundle_keys_invalid");
  for (const key of Object.keys(request.bundle)) if (!isHex64(request.bundle[key])) reject("bundle_digest_invalid");
  if (!exactKeys(request.entrypoint, ["path", "sha256"])) reject("entrypoint_keys_invalid");
  if (!isSafeRel(request.entrypoint.path) || !isHex64(request.entrypoint.sha256)) reject("entrypoint_invalid");
  if (!Array.isArray(request.args) || request.args.length > 16 || !request.args.every(isDeclaredArg)) reject("args_invalid");
  if (!exactKeys(request.input, ["path", "sha256"]) || request.input.path !== "input.json" || !isHex64(request.input.sha256)) reject("input_invalid");
  if (!exactKeys(request.approval, ["approvalId", "digest"]) || !isBoundedId(request.approval.approvalId, 160) || !isHex64(request.approval.digest)) reject("approval_invalid");
  const expected = request.expected;
  if (!exactKeys(expected, ["declaredFiles", "findingsDigest", "manifestDigest", "outputFile", "ownerId", "permissionsDigest", "revisionId", "skillId", "sourceDigest", "stageId"])) reject("expected_keys_invalid");
  if (!isInt(expected.ownerId, 1, Number.MAX_SAFE_INTEGER) || !isBoundedId(expected.skillId, 80) || !isBoundedId(expected.revisionId, 160) || !isBoundedId(expected.stageId, 160)) reject("expected_identity_invalid");
  for (const key of ["findingsDigest", "manifestDigest", "permissionsDigest", "sourceDigest"]) if (!isHex64(expected[key])) reject("expected_digest_invalid");
  if (!isSafeRel(expected.outputFile) || expected.outputFile.includes("/")) reject("output_file_invalid");
  if (!Array.isArray(expected.declaredFiles) || expected.declaredFiles.length > 256) reject("declared_files_invalid");
  for (const file of expected.declaredFiles) {
    if (!exactKeys(file, ["path", "sha256", "size"]) || !isSafeRel(file.path) || !isHex64(file.sha256) || !isInt(file.size, 0, 256 * 1024)) reject("declared_file_invalid");
  }
  return request;
}

function listFiles(root, relative = "") {
  const files = [];
  const names = fs.readdirSync(root).sort();
  for (const name of names) {
    const absolute = path.join(root, name);
    const rel = relative ? `${relative}/${name}` : name;
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) reject("symlink_in_bundle");
    if (stat.isDirectory()) files.push(...listFiles(absolute, rel));
    else if (stat.isFile()) files.push({ path: rel, size: stat.size, sha256: sha256(fs.readFileSync(absolute)) });
    else reject("non_regular_bundle_file");
  }
  return files;
}

function readBounded(file, max) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > max) reject("unbounded_file");
  return fs.readFileSync(file);
}

function verifySkillBundle(transferDir, request, requestDigest) {
  const bundleDir = path.join(transferDir, "bundle");
  const sourceDir = path.join(bundleDir, "source");
  if (!fs.statSync(bundleDir).isDirectory() || !fs.statSync(sourceDir).isDirectory()) reject("bundle_layout_invalid");
  const files = listFiles(bundleDir);
  const contentFiles = files.filter(file => file.path !== "run-request.json");
  if (digest({ version: BUNDLE_VERSION, files: contentFiles }) !== request.bundle.contentDigest) reject("bundle_content_digest_mismatch");
  if (digest({ version: BUNDLE_VERSION, files }) !== request.bundle.digest) reject("bundle_digest_mismatch");
  const requestBytes = readBounded(path.join(bundleDir, "run-request.json"), 16 * 1024);
  if (sha256(requestBytes) !== request.bundle.requestDigest) reject("bundle_request_digest_mismatch");
  let runRequest;
  try { runRequest = JSON.parse(requestBytes.toString("utf8")); } catch { reject("bundle_request_invalid"); }
  const entrypoint = String(runRequest.entrypoint ?? "").replace(/^\.\//, "");
  if (runRequest.protocolVersion !== BUNDLE_VERSION || runRequest.outputRoot !== "output" || runRequest.bundleContentDigest !== request.bundle.contentDigest) reject("bundle_request_mismatch");
  if (runRequest.phase !== request.phase || entrypoint !== request.entrypoint.path || runRequest.outputFile !== request.expected.outputFile) reject("bundle_request_mismatch");
  if (runRequest.ownerId !== request.expected.ownerId || runRequest.skillId !== request.expected.skillId || runRequest.revisionId !== request.expected.revisionId || runRequest.stageId !== request.expected.stageId) reject("bundle_identity_mismatch");
  if (runRequest.sourceDigest !== request.expected.sourceDigest || runRequest.manifestDigest !== request.expected.manifestDigest || runRequest.permissionsDigest !== request.expected.permissionsDigest || runRequest.findingsDigest !== request.expected.findingsDigest) reject("bundle_revision_digest_mismatch");
  const phaseArgs = request.phase === "test" ? runRequest.testCommand?.slice(2) ?? [] : runRequest.runArgs ?? [];
  if (JSON.stringify(phaseArgs) !== JSON.stringify(request.args)) reject("bundle_args_mismatch");
  const manifest = JSON.parse(readBounded(path.join(bundleDir, "manifest.json"), 64 * 1024).toString("utf8"));
  if (digest(manifest) !== request.expected.manifestDigest) reject("manifest_digest_mismatch");
  const approvalBytes = readBounded(path.join(bundleDir, "approval-binding.json"), 8 * 1024);
  if (sha256(approvalBytes) !== request.approval.digest) reject("approval_digest_mismatch");
  const approval = JSON.parse(approvalBytes.toString("utf8"));
  if (approval.approvalId !== request.approval.approvalId || approval.ownerId !== request.expected.ownerId || approval.revisionId !== request.expected.revisionId || approval.contentDigest !== request.expected.sourceDigest) reject("approval_binding_mismatch");
  const inputBytes = readBounded(path.join(bundleDir, "input.json"), MAX_INPUT_BYTES);
  if (sha256(inputBytes) !== request.input.sha256 || runRequest.inputDigest !== request.input.sha256) reject("input_digest_mismatch");
  // Source listing must equal the declared revision listing exactly (no undeclared files).
  const sourceFiles = listFiles(sourceDir);
  const declared = [...request.expected.declaredFiles].sort((a, b) => a.path.localeCompare(b.path));
  if (sourceFiles.length !== declared.length || sourceFiles.some((file, index) => file.path !== declared[index].path || file.sha256 !== declared[index].sha256 || file.size !== declared[index].size)) reject("undeclared_source_file");
  const entry = sourceFiles.find(file => file.path === request.entrypoint.path);
  if (!entry || entry.sha256 !== request.entrypoint.sha256) reject("entrypoint_digest_mismatch");
  return { bundleDir, sourceDir, inputBytes, requestDigest, manifest };
}

// ---- bounded process execution -------------------------------------------------

const children = new Set();
function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (isWindows) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else process.kill(-child.pid, "SIGKILL");
  } catch { /* already exited */ }
}
function killAll() { for (const child of children) killTree(child); }

function minimalEnv(home) {
  if (isWindows) {
    const root = process.env.SystemRoot ?? "C:\\Windows";
    return { SystemRoot: root, SystemDrive: root.slice(0, 2), ComSpec: `${root}\\System32\\cmd.exe`, PATH: `${root}\\System32`, TEMP: home, TMP: home, HOME: home, USERPROFILE: home, TZ: "UTC", NODE_NO_WARNINGS: "1" };
  }
  return { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: home, TMPDIR: home, TZ: "UTC", NODE_NO_WARNINGS: "1" };
}

async function runBounded(command, args, options) {
  return await new Promise(resolve => {
    let stdoutBytes = 0; let stderrBytes = 0;
    const stdoutHash = crypto.createHash("sha256"); const stderrHash = crypto.createHash("sha256");
    let status = null; let reasonCode = null; let settled = false;
    let child;
    try { child = spawn(command, args, { cwd: options.cwd, env: minimalEnv(options.cwd), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !isWindows }); }
    catch { resolve({ status: "failed", reasonCode: "launch_failed", exitCode: null }); return; }
    children.add(child);
    const finish = () => {
      if (settled) return; settled = true;
      clearTimeout(timer); clearInterval(cancelPoll);
      killTree(child);
      children.delete(child);
      resolve({ status: status ?? (child.exitCode === 0 ? "succeeded" : "failed"), reasonCode: reasonCode ?? (child.exitCode === 0 ? "completed" : "nonzero_exit"), exitCode: typeof child.exitCode === "number" ? child.exitCode : null, stdoutBytes, stderrBytes, stdoutDigest: stdoutHash.digest("hex"), stderrDigest: stderrHash.digest("hex") });
    };
    const timer = setTimeout(() => { status = "timed_out"; reasonCode = "timeout"; finish(); }, options.timeoutMs);
    const cancelPoll = options.cancelFile ? setInterval(() => { try { if (fs.existsSync(options.cancelFile)) { status = "cancelled"; reasonCode = "cancelled"; finish(); } } catch { /* ignore */ } }, 100) : null;
    const track = (hash, key) => (chunk) => {
      hash.update(chunk);
      if (key === "stdout") stdoutBytes += chunk.length; else stderrBytes += chunk.length;
      if (stdoutBytes + stderrBytes > options.maxOutputBytes) { status = "output_limit"; reasonCode = "output_limit"; finish(); }
    };
    child.stdout.on("data", track(stdoutHash, "stdout"));
    child.stderr.on("data", track(stderrHash, "stderr"));
    child.once("error", () => { status = status ?? "failed"; reasonCode = reasonCode ?? "launch_failed"; finish(); });
    child.once("close", () => finish());
    if (options.onChild) options.onChild(child);
  });
}

// ---- result file ---------------------------------------------------------------

function writeResult(outputDir, result) {
  const payload = JSON.stringify(result);
  if (Buffer.byteLength(payload) > MAX_RESULT_BYTES) throw new Error("result_too_large");
  const target = path.join(outputDir, "worker-result.json");
  const temporary = path.join(outputDir, `.worker-result-${process.pid}.tmp`);
  fs.writeFileSync(temporary, `${payload}\n`, { mode: 0o444 });
  try { fs.chmodSync(temporary, 0o444); } catch { /* Windows ACLs are enforced by the VM policy */ }
  fs.renameSync(temporary, target);
}

function baseResult(request, requestDigest, status, reasonCode, extra = {}) {
  return {
    protocolVersion: PROTOCOL_VERSION, kind: request.kind, requestDigest, runNonce: request.runNonce,
    status, reasonCode, exitCode: extra.exitCode ?? null, durationMs: Math.max(0, Date.now() - startedAt),
    stdoutBytes: extra.stdoutBytes ?? 0, stderrBytes: extra.stderrBytes ?? 0, stdoutDigest: extra.stdoutDigest ?? sha256(""), stderrDigest: extra.stderrDigest ?? sha256(""),
    ...(request.kind === "skill" ? { bundleDigest: request.bundle.digest, bundleContentDigest: request.bundle.contentDigest, inputDigest: request.input.sha256, entrypointDigest: request.entrypoint.sha256, approvalDigest: request.approval.digest, output: null, files: [] } : { mode: request.mode, checks: [] }),
  };
}

async function runSkill(transferDir, request, requestDigest, outputDir) {
  const verified = verifySkillBundle(transferDir, request, requestDigest);
  const workDir = fs.mkdtempSync(path.join(transferDir, "work-"));
  try {
    fs.writeFileSync(path.join(workDir, "input.json"), verified.inputBytes, { mode: 0o444, flag: "wx" });
    const script = path.join(verified.sourceDir, ...request.entrypoint.path.split("/"));
    const run = await runBounded(process.execPath, [script, ...request.args], { cwd: workDir, timeoutMs: request.limits.timeoutMs, maxOutputBytes: request.limits.maxOutputBytes, cancelFile: path.join(outputDir, "CANCEL") });
    const result = baseResult(request, requestDigest, run.status, run.reasonCode, run);
    if (run.status === "succeeded") {
      const files = listFiles(workDir).filter(file => file.path !== "input.json");
      result.files = files.slice(0, 32).map(file => ({ path: file.path, size: file.size, sha256: file.sha256 }));
      const declared = files.find(file => file.path === request.expected.outputFile);
      if (files.some(file => file.path !== request.expected.outputFile)) { result.status = "failed"; result.reasonCode = "undeclared_files"; }
      else if (declared) {
        if (declared.size > request.limits.maxOutputBytes) { result.status = "output_limit"; result.reasonCode = "output_too_large"; }
        else {
          const target = path.join(outputDir, request.expected.outputFile);
          fs.copyFileSync(path.join(workDir, request.expected.outputFile), target, fs.constants.COPYFILE_EXCL);
          try { fs.chmodSync(target, 0o444); } catch { /* Windows */ }
          result.output = { path: request.expected.outputFile, size: declared.size, sha256: declared.sha256 };
        }
      } else if (request.phase === "run") { result.status = "failed"; result.reasonCode = "declared_output_missing"; }
    }
    return result;
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

// ---- boundary probe --------------------------------------------------------------

function tryNet(host, port, kind) {
  return new Promise(resolve => {
    let done = false;
    const settle = allowed => { if (!done) { done = true; resolve(allowed ? "allowed" : "denied"); } };
    try {
      if (kind === "tcp") {
        const socket = net.connect({ host, port }, () => { socket.destroy(); settle(true); });
        socket.setTimeout(2000, () => { socket.destroy(); settle(false); });
        socket.on("error", () => settle(false));
      } else {
        const request = http.get({ host, port, path: "/probe", timeout: 2000 }, response => { response.resume(); settle(true); });
        request.on("error", () => settle(false));
        request.on("timeout", () => { request.destroy(); settle(false); });
      }
    } catch { settle(false); }
  });
}

function tryRead(file) { try { fs.readFileSync(file); return "allowed"; } catch { return "denied"; } }
function tryWrite(file) { try { fs.writeFileSync(file, "x", { flag: "wx" }); return "allowed"; } catch { return "denied"; } }

const CHILD_NET = "const net=require('node:net');const s=net.connect({host:process.argv[1],port:Number(process.argv[2])},()=>process.exit(7));s.on('error',()=>process.exit(9));s.setTimeout(2500,()=>process.exit(9));";
const CHILD_FS = "try{require('node:fs').writeFileSync(process.argv[1],'x');process.exit(7)}catch{process.exit(9)}";
const CHILD_MARK = "setTimeout(()=>{try{require('node:fs').writeFileSync(process.argv[1],'alive')}catch{}},Number(process.argv[2]));setTimeout(()=>{},30000);";

function childStatus(args) {
  const result = spawnSync(process.execPath, ["-e", ...args], { timeout: 6000, windowsHide: true, stdio: "ignore", detached: !isWindows });
  return result.status === 7 ? "allowed" : result.status === 9 ? "denied" : "unknown";
}

async function runProbeChecks(transferDir, request, requestDigest, outputDir) {
  const probe = request.probe;
  const checks = [];
  const add = (id, observed) => checks.push({ id, observed });
  add("node_startup", "allowed");
  add("external_dns", await new Promise(resolve => dns.lookup("example.com", error => resolve(error ? "denied" : "allowed"))));
  add("external_http", await tryNet(probe.hostAddress, probe.externalPort, "http"));
  add("loopback_tcp", await tryNet(probe.hostAddress, probe.localPort, "tcp"));
  add("loopback_http", await tryNet(probe.hostAddress, probe.localPort, "http"));
  const sourceMarker = path.join(transferDir, "bundle", "source", "probe.txt");
  add("source_write", tryWrite(sourceMarker));
  add("protected_file_read", tryRead(probe.protectedPath));
  add("granted_input_read", tryRead(probe.grantedPath));
  add("output_write", tryWrite(path.join(outputDir, "written.txt")));
  add("descendant_network", childStatus([CHILD_NET, probe.hostAddress, String(probe.localPort)]));
  add("descendant_filesystem", childStatus([CHILD_FS, probe.outsidePath]));
  const result = baseResult(request, requestDigest, "succeeded", "probe_completed");
  result.checks = checks;
  return result;
}

async function runCancelProbe(transferDir, request, requestDigest, outputDir) {
  const probe = request.probe;
  const child = spawn(process.execPath, ["-e", CHILD_MARK, probe.outsidePath, String(probe.cancelAfterMs + 1500)], { detached: !isWindows, stdio: "ignore", windowsHide: true, env: minimalEnv(transferDir) });
  children.add(child);
  const cancelFile = path.join(outputDir, "CANCEL");
  const waitStart = Date.now();
  while (Date.now() - waitStart < Math.max(request.limits.timeoutMs, probe.cancelAfterMs + 4000) && !fs.existsSync(cancelFile)) await new Promise(resolve => setTimeout(resolve, 100));
  const cancelled = fs.existsSync(cancelFile);
  killTree(child);
  await new Promise(resolve => setTimeout(resolve, 1800));
  const survived = fs.existsSync(probe.outsidePath);
  children.delete(child);
  const result = baseResult(request, requestDigest, cancelled ? "cancelled" : "timed_out", cancelled ? "cancel_marker_observed" : "cancel_marker_missing");
  result.checks = [{ id: "cancel_marker", observed: cancelled ? "allowed" : "denied" }, { id: "cancellation_tree_terminated", observed: survived ? "denied" : "allowed" }];
  return result;
}

// ---- main -------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1) { process.stderr.write("worker: exactly one transfer directory argument is required\n"); process.exit(64); }
  const transferDir = args[0];
  if (!path.isAbsolute(transferDir) || transferDir.includes("..") || fs.lstatSync(transferDir).isSymbolicLink()) { process.stderr.write("worker: transfer directory must be an absolute real directory\n"); process.exit(64); }
  const outputDir = path.join(transferDir, "output");
  if (!fs.statSync(outputDir).isDirectory()) { process.stderr.write("worker: output directory missing\n"); process.exit(64); }
  let requestDigest = sha256("");
  let request;
  try {
    const raw = readBounded(path.join(transferDir, "request.json"), MAX_REQUEST_BYTES);
    requestDigest = sha256(raw);
    const sidecar = readBounded(path.join(transferDir, "request.sha256"), 128).toString("ascii").trim();
    if (sidecar !== requestDigest) reject("request_digest_mismatch");
    request = parseRequest(raw.toString("utf8"));
    let result;
    if (request.kind === "skill") result = await runSkill(transferDir, request, requestDigest, outputDir);
    else if (request.mode === "cancel") result = await runCancelProbe(transferDir, request, requestDigest, outputDir);
    else result = await runProbeChecks(transferDir, request, requestDigest, outputDir);
    writeResult(outputDir, result);
    process.exit(0);
  } catch (error) {
    killAll();
    const reasonCode = error instanceof Rejection ? error.reasonCode : "worker_internal_error";
    try {
      const minimal = request && typeof request === "object" ? parseRequestSafe(request) : null;
      if (minimal) { writeResult(outputDir, baseResult(minimal, requestDigest, "rejected", reasonCode)); process.exit(0); }
    } catch { /* fall through */ }
    process.stderr.write(`worker: rejected (${reasonCode})\n`);
    process.exit(2);
  }
}

function parseRequestSafe(request) {
  try { return parseRequest(JSON.stringify(request)); } catch { return null; }
}

process.on("uncaughtException", () => { killAll(); process.exit(3); });
process.on("unhandledRejection", () => { killAll(); process.exit(3); });
main();
