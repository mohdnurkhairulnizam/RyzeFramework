import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanSelfCapabilities } from "./selfCapabilityScan";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("WP-6 self-capability inspection", () => {
  it("reports registered tools, known service surfaces, and allowlisted folder metadata", () => {
    const root = mkRoot();
    mkdirSync(path.join(root, "server", "nested"), { recursive: true });
    mkdirSync(path.join(root, "server", "_core"), { recursive: true });
    mkdirSync(path.join(root, "client", "src"), { recursive: true });
    mkdirSync(path.join(root, "scripts", "windows"), { recursive: true });
    mkdirSync(path.join(root, "watchdog"), { recursive: true });
    mkdirSync(path.join(root, "worker"), { recursive: true });
    writeFileSync(path.join(root, "server", "_core", "index.ts"), "safe metadata fixture");
    writeFileSync(path.join(root, "server", "nested", "adapter.ts"), "safe metadata fixture");
    writeFileSync(path.join(root, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "safe metadata fixture");
    writeFileSync(path.join(root, "watchdog", "ryze_watchdog.py"), "safe metadata fixture");

    const report = scanSelfCapabilities(root, {
      now: () => "2026-12-12T00:00:00.000Z",
      listTools: () => [
        { name: "ryze_get_weather", description: "Read weather", risk: "L0_READ" },
        { name: "ryze_simulate_controlled_script", description: "Dry run only", risk: "L2_CONTROLLED_EXECUTION" },
      ],
    });

    expect(report).toMatchObject({ scanVersion: "wp6-self-capability-v1", scannedAt: "2026-12-12T00:00:00.000Z", readOnly: true, root: "ryze-app", health: "not_checked" });
    expect(report.tools).toEqual([
      { name: "ryze_get_weather", description: "Read weather", risk: "L0_READ", state: "registered" },
      { name: "ryze_simulate_controlled_script", description: "Dry run only", risk: "L2_CONTROLLED_EXECUTION", state: "registered" },
    ]);
    expect(report.serviceSurfaces.filter(surface => surface.state === "present").map(surface => surface.id)).toEqual(["dashboard", "watchdog", "freellmapi"]);
    expect(report.structure.find(summary => summary.path === "server")).toMatchObject({ present: true, files: 2, directories: 2 });
    expect(report.limitations.join(" ")).toMatch(/No arbitrary shell/);
  });

  it("skips secret-like names, does not read contents, and leaves the tree unchanged", () => {
    const root = mkRoot();
    mkdirSync(path.join(root, "server"), { recursive: true });
    writeFileSync(path.join(root, "server", ".env"), "SHOULD_NOT_BE_READ");
    writeFileSync(path.join(root, "server", "provider-key.db"), "SHOULD_NOT_BE_READ");
    writeFileSync(path.join(root, "server", "safe.ts"), "safe metadata fixture");
    const before = readFileSync(path.join(root, "server", ".env"), "utf8");
    const report = scanSelfCapabilities(root, { listTools: () => [], now: () => "fixed" });
    const server = report.structure.find(summary => summary.path === "server");

    expect(server).toMatchObject({ present: true, files: 1, skippedSensitiveEntries: 2 });
    expect(JSON.stringify(report)).not.toContain("SHOULD_NOT_BE_READ");
    expect(readFileSync(path.join(root, "server", ".env"), "utf8")).toBe(before);
    expect(report.tools).toEqual([]);
  });

  it("does not claim that registered tools or folders prove service health", () => {
    const root = mkRoot();
    const report = scanSelfCapabilities(root, { listTools: () => [{ name: "ryze_get_weather", description: "Read weather", risk: "L0_READ" }] });
    expect(report.health).toBe("not_checked");
    expect(report.notes.join(" ")).toMatch(/Health checks/);
    expect(report.serviceSurfaces.find(surface => surface.id === "dashboard")?.state).toBe("missing");
  });

  it("shows configured Browser Use MCP names without claiming they are Ryze-registered or live-verified", () => {
    const root = mkRoot();
    const names = [
      "browser_use_browser_exec",
      "browser_use_browser_screenshot",
      "browser_use_browser_login",
      "browser_use_browser_feedback",
    ];
    const report = scanSelfCapabilities(root, {
      listTools: () => names.map(name => ({ name, description: "Browser Use MCP tool", risk: "L4_CRITICAL" as const, state: "configured_unverified" as const })),
    });
    expect(report.tools.map(tool => tool.name)).toEqual(names);
    expect(report.tools.every(tool => tool.state === "configured_unverified")).toBe(true);
    expect(report.limitations.join(" ")).toMatch(/live connected status comes from OpenCode's active MCP registry and still does not prove a browser action succeeded/);
  });
});

function mkRoot() {
  const root = os.tmpdir() + `/ryze-self-scan-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  roots.push(root);
  mkdirSync(root, { recursive: true });
  return root;
}
