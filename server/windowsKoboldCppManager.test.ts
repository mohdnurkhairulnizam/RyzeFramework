import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { runKoboldCppManager } from "./windowsKoboldCppManager";

const root = mkdtempSync(path.join(os.tmpdir(), "ryze-kobold-manager-bridge-"));
const scriptDir = path.join(root, "scripts", "windows");
mkdirSync(scriptDir, { recursive: true });
writeFileSync(path.join(scriptDir, "Manage-KoboldCpp.ps1"), "# fixture only\n");

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("fixed KoboldCpp Windows manager bridge", () => {
  it("rejects lifecycle use outside Windows", async () => {
    await expect(runKoboldCppManager("Status", undefined, { platform: "linux", cwd: root, executor: vi.fn() })).rejects.toThrow(/only on Windows/);
  });

  it("calls only the checked-in script with fixed PowerShell flags and a validated model identifier", async () => {
    const executor = vi.fn(async () => "activated");
    await expect(runKoboldCppManager("Activate", "qwen3-1.7b_q4", { platform: "win32", cwd: root, executor })).resolves.toBe("activated");
    expect(executor).toHaveBeenCalledTimes(1);
    const [executable, args, timeout] = executor.mock.calls[0];
    expect(executable).toBe("powershell.exe");
    expect(args).toEqual([
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
      path.join(root, "scripts", "windows", "Manage-KoboldCpp.ps1"), "-Action", "Activate", "-ModelName", "qwen3-1.7b_q4",
    ]);
    expect(timeout).toBeGreaterThanOrEqual(120_000);
    expect(timeout).toBe(3_600_000);
    expect(args).not.toContain("-Command");
  });

  it("routes explicit temporary inference verification through the same fixed manager script", async () => {
    const executor = vi.fn(async () => '{"verified":true}');
    await expect(runKoboldCppManager("Verify", "qwen3-1.7b_q4", { platform: "win32", cwd: root, executor })).resolves.toBe('{"verified":true}');
    const [, args] = executor.mock.calls[0];
    expect(args).toContain("Verify");
    expect(args).toContain("qwen3-1.7b_q4");
    expect(executor.mock.calls[0][2]).toBe(1_800_000);
  });

  it("passes only a validated official CPU-only runtime asset and digest to the fixed manager", async () => {
    const executor = vi.fn(async () => "runtime verified");
    const runtimeUri = "https://github.com/LostRuins/koboldcpp/releases/download/v1.127.1/koboldcpp-nocuda.exe";
    const digest = "a".repeat(64);
    await expect(runKoboldCppManager("InstallRuntime", undefined, { platform: "win32", cwd: root, executor, runtimeUri, expectedSha256: digest })).resolves.toBe("runtime verified");
    const [, args, timeout] = executor.mock.calls[0];
    expect(args).toEqual([
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
      path.join(root, "scripts", "windows", "Manage-KoboldCpp.ps1"), "-Action", "InstallRuntime",
      "-RuntimeUri", runtimeUri, "-ExpectedSHA256", digest,
    ]);
    expect(timeout).toBe(1_200_000);
  });

  it("rejects arbitrary runtime URLs, incomplete digests, and runtime arguments for other actions", async () => {
    const executor = vi.fn();
    const digest = "b".repeat(64);
    for (const runtimeUri of [
      "https://example.com/koboldcpp-nocuda.exe",
      "https://github.com/attacker/koboldcpp/releases/download/v1/koboldcpp-nocuda.exe",
      "https://github.com/LostRuins/koboldcpp/releases/download/v1/koboldcpp.exe",
      "https://github.com/LostRuins/koboldcpp/releases/download/v1/koboldcpp-nocuda.exe?redirect=1",
    ]) await expect(runKoboldCppManager("InstallRuntime", undefined, { platform: "win32", cwd: root, executor, runtimeUri, expectedSha256: digest })).rejects.toThrow(/official LostRuins/);
    await expect(runKoboldCppManager("InstallRuntime", undefined, { platform: "win32", cwd: root, executor, runtimeUri: "https://github.com/LostRuins/koboldcpp/releases/download/v1/koboldcpp-nocuda.exe", expectedSha256: "nope" })).rejects.toThrow(/64-character/);
    await expect(runKoboldCppManager("Status", undefined, { platform: "win32", cwd: root, executor, runtimeUri: "https://github.com/LostRuins/koboldcpp/releases/download/v1/koboldcpp-nocuda.exe", expectedSha256: digest })).rejects.toThrow(/only for InstallRuntime/);
    expect(executor).not.toHaveBeenCalled();
  });

  it("rejects path, switch, and command injection in model identifiers before invocation", async () => {
    const executor = vi.fn();
    for (const name of ["../model", "model name", "-Command", "x;Write-Host", ""])
      await expect(runKoboldCppManager("Activate", name, { platform: "win32", cwd: root, executor })).rejects.toThrow(/managed identifier/);
    expect(executor).not.toHaveBeenCalled();
  });

  it("rejects extraneous model names for status and stop actions", async () => {
    const executor = vi.fn();
    await expect(runKoboldCppManager("Status", "model", { platform: "win32", cwd: root, executor })).rejects.toThrow(/accepted only for Activate or Verify/);
    await expect(runKoboldCppManager("Stop", "model", { platform: "win32", cwd: root, executor })).rejects.toThrow(/accepted only for Activate or Verify/);
    expect(executor).not.toHaveBeenCalled();
  });

  it("fails closed if the reviewed manager script is not present", async () => {
    await expect(runKoboldCppManager("Status", undefined, { platform: "win32", cwd: os.tmpdir(), executor: vi.fn() })).rejects.toThrow(/not available/);
  });
});
