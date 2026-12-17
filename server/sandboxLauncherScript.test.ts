import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { validateWorkerRequest, WORKER_PROTOCOL_VERSION } from "./workerProtocol";

const root = process.cwd();
const ps1 = fs.readFileSync(path.join(root, "scripts", "sandbox", "ryze-hyperv-vm-worker.ps1"));
const worker = fs.readFileSync(path.join(root, "scripts", "sandbox", "worker", "worker.mjs"), "utf8");

describe("Hyper-V VM launcher script (static rules; syntax is parsed on hosted Windows CI)", () => {
  it("is ASCII with CRLF line endings", () => {
    expect([...ps1].every(byte => byte < 128)).toBe(true);
    const text = ps1.toString("ascii");
    expect(text.includes("\r\n")).toBe(true);
    expect(/[^\r]\n/.test(text)).toBe(false);
  });
  it("never uses dynamic code execution, downloads or encoded commands", () => {
    const text = ps1.toString("ascii").toLowerCase();
    for (const banned of ["invoke-expression", "iex ", "downloadstring", "invoke-webrequest", "start-bitstransfer", "-encodedcommand", "invoke-item", "downloadfile", "add-type"]) expect(text, banned).not.toContain(banned);
  });
  it("uses only PowerShell Direct, bounded JSON and verified teardown", () => {
    const text = ps1.toString("ascii");
    for (const required of ["Copy-VMFile", "Invoke-Command -VMName", "taskkill.exe /PID", "Remove-Item", "ConvertTo-Json -Compress -Depth", "RYZE_HYPERV_RESULT:", "guestTransferCleanup", "Assert-GuestPath", "$script:AllowedKeys", "icacls.exe"]) expect(text, required).toContain(required);
    expect(text).not.toMatch(/node\.js\.org|https?:\/\//i);
    expect(text).not.toMatch(/ConvertFrom-Json[^\n]*Depth/i);
  });
  it("only accepts a strict whitelist of request fields", () => {
    const text = ps1.toString("ascii");
    expect(text).toContain("unknown request field");
    expect(text).toContain("missing request field");
  });
});

describe("worker runtime source (static rules)", () => {
  it("never fetches remote code, installs packages or evaluates strings", () => {
    for (const banned of ["fetch(", "node:https", "node:http2", "eval(", "new Function(", "execSync", "require('node:child_process').exec", "npm ", "pnpm "]) expect(worker, banned).not.toContain(banned);
  });
  it("rejects remote URLs, flags and undeclared arguments in the request parser", () => {
    for (const required of ["args_invalid", "request_digest_mismatch", "undeclared_source_file", "bundle_content_digest_mismatch", "approval_binding_mismatch", "limits_unbounded", "taskkill", "SIGKILL"]) expect(worker, required).toContain(required);
  });
  it("never writes raw stdout/stderr into the result", () => {
    expect(worker).not.toMatch(/stdout:\s*(result|text|output)/);
    expect(worker).toContain("stdoutDigest");
  });
});

describe("probe harness script", () => {
  it("is fail-closed: a provider that cannot be verified yields blocked, never enforced", () => {
    const text = fs.readFileSync(path.join(root, "scripts", "sandbox", "windows-hyperv-vm-probe.ts"), "utf8");
    expect(text).toContain('status: "blocked"');
    expect(text).toContain("probe.passed ? \"enforced\" : \"blocked\"");
    expect(text).not.toMatch(/process\.exit\(0\)[\s\S]*status = "enforced"/);
  });
});

describe("worker request shape stays strict", () => {
  it("has a versioned protocol constant", () => { expect(WORKER_PROTOCOL_VERSION).toBe("ryze-hyperv-worker-protocol-v1"); });
  it("rejects a request with no limits", () => {
    expect(() => validateWorkerRequest({ kind: "skill" })).toThrow();
  });
});
