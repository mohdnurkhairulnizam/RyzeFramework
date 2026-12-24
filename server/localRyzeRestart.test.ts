import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { requestLocalRyzeRestart } from "./localRyzeRestart";

afterEach(() => vi.useRealTimers());

describe("local Ryze restart scheduling", () => {
  it("schedules only the fixed PID-validating helper after the request-response delay", () => {
    vi.useFakeTimers();
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const launch = vi.fn(() => child) as unknown as typeof spawn;
    const result = requestLocalRyzeRestart({
      localMode: true,
      platform: "win32",
      rootDir: "C:\\RyzeFramework",
      exists: () => true,
      launch,
    });

    expect(result).toEqual({ accepted: true, delayMs: 2_500 });
    expect(launch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_500);
    expect(launch).toHaveBeenCalledWith("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
      expect.stringMatching(/Restart-Ryze-ForWatchdog\.ps1$/),
    ], { detached: true, stdio: "ignore", windowsHide: true });
    expect(child.unref).toHaveBeenCalledOnce();
  });

  it("refuses non-Windows, non-local, or missing-helper restart requests without launching a process", () => {
    const launch = vi.fn() as unknown as typeof spawn;
    expect(() => requestLocalRyzeRestart({ localMode: true, platform: "linux", launch })).toThrow(/local Windows mode/);
    expect(() => requestLocalRyzeRestart({ localMode: false, platform: "win32", launch })).toThrow(/local Windows mode/);
    expect(() => requestLocalRyzeRestart({ localMode: true, platform: "win32", rootDir: "/tmp/no-helper", exists: () => false, launch })).toThrow(/helper is missing/);
    expect(launch).not.toHaveBeenCalled();
  });
});
