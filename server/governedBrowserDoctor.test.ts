import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BROWSER_DOCTOR_VERSION, formatBrowserConfigurationReport, inspectBrowserConfiguration } from "./governedBrowserDoctor";
import { DESKTOP_MAX_WINDOWS, DesktopInspectionUnavailableError, desktopInspectionStatus, listDesktopWindows, parseDesktopWindowList, sanitizeDesktopTitle } from "./governedDesktopInspection";
import { handleGovernedBrowserTelegramCommand, parseGovernedBrowserTelegramCommand } from "./governedBrowserTools";

const clean = (env: Record<string, string | undefined> = {}) => ({ PATH: "/nonexistent", HOME: os.tmpdir(), ...env } as NodeJS.ProcessEnv);

describe("browser configuration doctor (advisory, bounded, fail-closed navigation unchanged)", () => {
  const previous = process.env.RYZE_BROWSER_ALLOWED_ORIGINS;
  afterEach(() => { if (previous === undefined) delete process.env.RYZE_BROWSER_ALLOWED_ORIGINS; else process.env.RYZE_BROWSER_ALLOWED_ORIGINS = previous; });

  it("reports needs_setup without an allowlist or executable and never throws", async () => {
    const report = await inspectBrowserConfiguration(clean(), { platform: "linux" });
    expect(report.version).toBe(BROWSER_DOCTOR_VERSION);
    expect(report.status).toBe("needs_setup");
    expect(report.originAllowlist.configured).toBe(false);
    expect(report.executable.found).toBe(false);
    expect(report.guidance.length).toBeGreaterThan(0);
    expect(report.guidance.length).toBeLessThanOrEqual(8);
  });
  it("accepts exact HTTPS origins and flags paths, wildcards, http and duplicates by index only", async () => {
    const report = await inspectBrowserConfiguration(clean({ RYZE_BROWSER_ALLOWED_ORIGINS: "https://example.com,https://example.com/path,https://*.example.org,http://example.net,https://example.com" }), { platform: "linux" });
    expect(report.originAllowlist.valid).toEqual(["https://example.com"]);
    expect(report.originAllowlist.issues).toEqual([{ index: 1, code: "not_exact_origin" }, { index: 2, code: "wildcard" }, { index: 3, code: "not_https" }, { index: 4, code: "duplicate" }]);
    expect(report.status).toBe("invalid_configuration");
    const text = formatBrowserConfigurationReport(report);
    expect(text).toContain("#3:not_https");
    expect(text).not.toContain("example.net");
    expect(text.length).toBeLessThanOrEqual(3500);
  });
  it("flags more than 16 origins as too_many", async () => {
    const many = Array.from({ length: 18 }, (_, index) => `https://site${index}.example`).join(",");
    const report = await inspectBrowserConfiguration(clean({ RYZE_BROWSER_ALLOWED_ORIGINS: many }), { platform: "linux" });
    expect(report.originAllowlist.issues.map(issue => issue.code)).toEqual(["too_many", "too_many"]);
  });
  it("requires an absolute RYZE_BROWSER_BINARY override and reports readiness only with allowlist + executable", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-doctor-")); const binary = path.join(dir, "chromium"); fs.writeFileSync(binary, "#!/bin/sh\n"); fs.chmodSync(binary, 0o755);
    const relative = await inspectBrowserConfiguration(clean({ RYZE_BROWSER_BINARY: "chromium", RYZE_BROWSER_ALLOWED_ORIGINS: "https://example.com" }), { platform: "linux" });
    expect(relative.executable.configuredOverrideAbsolute).toBe(false);
    expect(relative.executable.found).toBe(false);
    const ready = await inspectBrowserConfiguration(clean({ RYZE_BROWSER_BINARY: binary, RYZE_BROWSER_ALLOWED_ORIGINS: "https://example.com" }), { platform: "linux" });
    expect(ready.status).toBe("ready");
    expect(ready.executable.source).toBe("RYZE_BROWSER_BINARY");
    expect(ready.executable.configuredOverrideAbsolute).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("uses Windows Edge/Chrome locations for discovery candidates", async () => {
    const report = await inspectBrowserConfiguration({ ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\Owner\\AppData\\Local", PATH: "" } as NodeJS.ProcessEnv, { platform: "win32" });
    expect(report.executable.candidatesChecked).toBeGreaterThanOrEqual(4);
    expect(report.executable.candidatesChecked).toBeLessThanOrEqual(8);
    expect(report.profileRoot.toLowerCase()).toContain("browser");
  });
  it("/browser doctor is owner-private, read-only and needs no store", async () => {
    process.env.RYZE_BROWSER_ALLOWED_ORIGINS = "https://example.com";
    expect(parseGovernedBrowserTelegramCommand("/browser doctor")).toEqual({ action: "doctor" });
    const reply = await handleGovernedBrowserTelegramCommand({ userId: 1, ownerScope: "owner:1", text: "/browser doctor", isPrivate: true, chatId: "1", senderId: "1" });
    expect(reply.status).toBe("handled");
    expect(reply.reply).toContain("Browser doctor");
    const group = await handleGovernedBrowserTelegramCommand({ userId: 1, ownerScope: "owner:1", text: "/browser doctor", isPrivate: false });
    expect(group.status).toBe("rejected");
    await expect(handleGovernedBrowserTelegramCommand({ userId: 1, ownerScope: "owner:2", text: "/browser doctor", isPrivate: true })).rejects.toThrow();
  });
});

describe("governed desktop inspection (read-only window metadata)", () => {
  it("is disabled by default, Windows-only, and available only with explicit opt-in", () => {
    expect(desktopInspectionStatus({}, "linux").available).toBe(false);
    expect(desktopInspectionStatus({ RYZE_DESKTOP_INSPECTION_ENABLED: "1" }, "linux")).toMatchObject({ enabled: true, platformSupported: false, available: false });
    expect(desktopInspectionStatus({}, "win32").available).toBe(false);
    expect(desktopInspectionStatus({ RYZE_DESKTOP_INSPECTION_ENABLED: "true" }, "win32").available).toBe(false);
    expect(desktopInspectionStatus({ RYZE_DESKTOP_INSPECTION_ENABLED: "1" }, "win32").available).toBe(true);
  });
  it("fails closed off Windows even when enabled", async () => {
    await expect(listDesktopWindows({ env: { RYZE_DESKTOP_INSPECTION_ENABLED: "1" }, platform: "linux" })).rejects.toBeInstanceOf(DesktopInspectionUnavailableError);
  });
  it("parses, sanitizes, deduplicates and bounds window metadata", () => {
    const rows = Array.from({ length: DESKTOP_MAX_WINDOWS + 10 }, (_, index) => ({ Id: index + 10, ProcessName: "app.exe", MainWindowTitle: `Window\u0000 ${index}   title` }));
    rows.push({ Id: 999, ProcessName: "x", MainWindowTitle: "   " }, { Id: -1, ProcessName: "y", MainWindowTitle: "bad" });
    const parsed = parseDesktopWindowList(JSON.stringify(rows));
    expect(parsed).toHaveLength(DESKTOP_MAX_WINDOWS);
    expect(parsed[0]).toEqual({ pid: 10, processName: "app.exe", title: "Window 0 title" });
    expect(parseDesktopWindowList("")).toEqual([]);
    expect(parseDesktopWindowList(JSON.stringify({ Id: 5, ProcessName: "../evil", MainWindowTitle: "t" }))).toEqual([{ pid: 5, processName: "..evil", title: "t" }]);
    expect(() => parseDesktopWindowList("{not json")).toThrow(DesktopInspectionUnavailableError);
    expect(sanitizeDesktopTitle("a\nb".repeat(200)).length).toBeLessThanOrEqual(120);
  });
  it("runs only the fixed bounded PowerShell query, never shell strings from input", async () => {
    const calls: Array<{ command: string; args: string[]; timeout: number }> = [];
    const windows = await listDesktopWindows({ env: { RYZE_DESKTOP_INSPECTION_ENABLED: "1" }, platform: "win32", run: async (command, args, opts) => { calls.push({ command, args, timeout: opts.timeout }); return { stdout: JSON.stringify([{ Id: 42, ProcessName: "notepad.exe", MainWindowTitle: "Untitled" }]) }; } });
    expect(windows).toEqual([{ pid: 42, processName: "notepad.exe", title: "Untitled" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe("powershell.exe");
    expect(calls[0].args.slice(0, 3)).toEqual(["-NoProfile", "-NonInteractive", "-Command"]);
    expect(calls[0].args[3]).toContain("Get-Process");
    expect(calls[0].args[3]).not.toMatch(/Invoke-|iex|Add-Type|SendInput|keybd_event|BitBlt/i);
    expect(calls[0].timeout).toBe(4000);
  });
  it("surfaces timeouts and failures as unavailable", async () => {
    await expect(listDesktopWindows({ env: { RYZE_DESKTOP_INSPECTION_ENABLED: "1" }, platform: "win32", run: async () => { throw new Error("timeout"); } })).rejects.toThrow("failed or timed out");
  });
  it("source never contains input-injection or capture APIs", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "server", "governedDesktopInspection.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter(line => !/^\s*\*|^\s*\/\//.test(line)).join("\n");
    for (const banned of ["SendInput", "keybd_event", "mouse_event", "SetCursorPos", "SetForegroundWindow", "ShowWindow", "BitBlt", "Add-Type", "Invoke-Expression"]) expect(source).not.toContain(banned);
  });
});
