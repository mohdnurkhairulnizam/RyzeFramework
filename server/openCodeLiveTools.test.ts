import { describe, expect, it } from "vitest";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";

describe("live OpenCode Ryze tool registry", () => {
  it("registers only the bounded owner-scoped tools", () => {
    const definitions = createOpenCodeLiveToolRegistry().list();
    expect(definitions.map(definition => definition.name)).toEqual([
      "ryze_inspect_capabilities",
      "ryze_read_memory",
      "ryze_write_memory",
      "ryze_list_files",
      "ryze_generate_note",
      "ryze_create_text_file",
      "ryze_search_public_api_catalog",
      "ryze_get_weather",
      "ryze_browser_bridge_browse",
      "ryze_prepare_catalog_adapter_proposal",
      "ryze_simulate_controlled_script",
      "ryze_skill_executable_status",
      "ryze_skill_stage_executable",
      "ryze_skill_activate_executable",
      "ryze_skill_rollback_executable",
      "ryze_skill_run_executable",
      "ryze_browser_status",
      "ryze_browser_open_session",
      "ryze_browser_navigate",
      "ryze_browser_tabs",
      "ryze_browser_click",
      "ryze_browser_type",
      "ryze_browser_press_key",
      "ryze_browser_scroll",
      "ryze_browser_read_page",
      "ryze_browser_screenshot",
      "ryze_browser_download_status",
      "ryze_browser_upload_file",
      "ryze_browser_close_session",
      "ryze_browser_prepare_action",
      "ryze_browser_submit_form",
      "ryze_browser_download_url",
      "ryze_account_status",
      "ryze_account_prepare_action",
      "ryze_account_execute_prepared_action",
      "ryze_account_read",
      "ryze_account_revoke",
    ]);
    expect(definitions.map(definition => definition.risk)).toEqual([
      "L0_READ",
      "L0_READ",
      "L1_LOCAL_WRITE",
      "L0_READ",
      "L1_LOCAL_WRITE",
      "L1_LOCAL_WRITE",
      "L0_READ",
      "L0_READ",
      "L0_READ",
      "L0_READ",
      "L2_CONTROLLED_EXECUTION",
      "L0_READ",
      "L2_CONTROLLED_EXECUTION",
      "L2_CONTROLLED_EXECUTION",
      "L2_CONTROLLED_EXECUTION",
      "L2_CONTROLLED_EXECUTION",
      "L0_READ",
      "L1_LOCAL_WRITE",
      "L1_LOCAL_WRITE",
      "L0_READ",
      "L2_CONTROLLED_EXECUTION",
      "L1_LOCAL_WRITE",
      "L2_CONTROLLED_EXECUTION",
      "L1_LOCAL_WRITE",
      "L0_READ",
      "L1_LOCAL_WRITE",
      "L0_READ",
      "L2_CONTROLLED_EXECUTION",
      "L1_LOCAL_WRITE",
      "L0_READ",
      "L2_CONTROLLED_EXECUTION",
      "L2_CONTROLLED_EXECUTION",
      "L0_READ",
      "L1_LOCAL_WRITE",
      "L2_CONTROLLED_EXECUTION",
      "L0_READ",
      "L1_LOCAL_WRITE",
    ]);
  });

  it("validates the result contracts before a live result can be returned", () => {
    const registry = createOpenCodeLiveToolRegistry();
    const capability = registry.get("ryze_inspect_capabilities");
    const memory = registry.get("ryze_read_memory");
    const memoryWrite = registry.get("ryze_write_memory");
    const note = registry.get("ryze_generate_note");
    const createTextFile = registry.get("ryze_create_text_file");
    const catalog = registry.get("ryze_search_public_api_catalog");
    const weather = registry.get("ryze_get_weather");
    const browserBridge = registry.get("ryze_browser_bridge_browse");
    const proposal = registry.get("ryze_prepare_catalog_adapter_proposal");
    const simulation = registry.get("ryze_simulate_controlled_script");
    expect(memory).toBeDefined();
    expect(memoryWrite).toBeDefined();
    expect(capability).toBeDefined();
    expect(note).toBeDefined();
    expect(createTextFile).toBeDefined();
    expect(createTextFile!.validateInput({ fileName: "ryze-live-test-002.txt", directoryName: "Ryze-Test-002", content: "RYZE LIVE SMOKE TEST 002" })).toMatchObject({ fileName: "ryze-live-test-002.txt" });
    expect(() => createTextFile!.validateInput({ fileName: "..\\outside.txt", content: "no" })).toThrow();
    expect(createTextFile!.validateResult({ localPath: "C:\\\\Temp\\\\Ryze-Test-002\\\\ryze-live-test-002.txt", fileId: "file_12345678901234", originalName: "ryze-live-test-002.txt", byteSize: 10, sha256: "a".repeat(64), verified: true })).toMatchObject({ verified: true });
    expect(catalog).toBeDefined();
    expect(weather).toBeDefined();
    expect(browserBridge).toBeDefined();
    expect(proposal).toBeDefined();
    expect(simulation).toBeDefined();
    expect(memory!.validateResult({ entries: [] })).toEqual({ entries: [] });
    expect(capability!.validateInput({})).toEqual({});
    expect(() => capability!.validateInput({ query: "not allowed" })).toThrow();
    expect(() => memory!.validateResult({ entries: [{ id: "mem_1", content: 42 }] })).toThrow();
    expect(memoryWrite!.validateInput({ category: "personal", memoryType: "preference", content: "Use concise reports", tags: ["style"] })).toMatchObject({ content: "Use concise reports" });
    expect(note!.validateResult({ fileId: "file_12345678901234", originalName: "ryze-note-task.md", byteSize: 10 })).toEqual({
      fileId: "file_12345678901234",
      originalName: "ryze-note-task.md",
      byteSize: 10,
    });
    expect(() => note!.validateResult({ fileId: "file_123", originalName: "secret.txt", byteSize: 10 })).toThrow();
    expect(catalog!.validateResult({ entries: [], note: "Catalog metadata only." })).toEqual({ entries: [], note: "Catalog metadata only." });
    expect(() => catalog!.validateResult({ entries: [{ name: "Example" }], note: "Catalog metadata only." })).toThrow();
    expect(weather!.validateInput({ location: "London", countryCode: "GB" })).toEqual({ location: "London", countryCode: "GB" });
    expect(() => weather!.validateInput({ location: "https://internal.example" })).toThrow();
    expect(browserBridge!.validateInput({ url: "https://example.com" })).toEqual({ url: "https://example.com/" });
    expect(() => browserBridge!.validateInput({ url: "http://example.com" })).toThrow();
    expect(weather!.validateResult({
      provider: "open-meteo",
      location: { name: "London", latitude: 51.5, longitude: -0.1, timezone: "Europe/London" },
      current: { time: "2026-12-03T14:00", temperature: 8, temperatureUnit: "°C", apparentTemperature: 7, relativeHumidity: 80, precipitation: 0, weatherCode: 2, weatherDescription: "partly cloudy", windSpeed: 12, windSpeedUnit: "km/h", isDay: true },
      source: "open-meteo",
      note: "Current conditions from the approved Open-Meteo adapter; no credentials were used or retained.",
    })).toMatchObject({ provider: "open-meteo" });
    expect(browserBridge!.validateResult({ success: true, url: "https://example.com/", markdown: "Example Domain", error: "" })).toMatchObject({ success: true });
    expect(proposal!.validateResult({
      allowed: true,
      issues: [],
      requiresOwnerApproval: true,
      proposalHash: "a".repeat(64),
      status: "proposed",
      catalog: { name: "Example", description: "Example", auth: "No", https: "Yes", documentationUrl: "https://example.test/docs", category: "Testing" },
      boundary: { providerKey: "example-weather", documentationUrl: "https://example.test/docs", allowedOrigins: ["https://api.example.test"], allowedPaths: ["/v1/current"], method: "GET", authMode: "none", inputContract: { location: "string" }, outputContract: { temperature: "number" }, timeoutMs: 5000, maxResponseBytes: 32000 },
      note: "Proposal only.",
    })).toMatchObject({ status: "proposed", requiresOwnerApproval: true });
    expect(simulation!.risk).toBe("L2_CONTROLLED_EXECUTION");
    expect(simulation!.validateInput({ scriptName: "approval-test.ps1", scriptText: "Write-Output test", dryRun: true })).toEqual({ scriptName: "approval-test.ps1", scriptText: "Write-Output test", dryRun: true });
    expect(() => simulation!.validateInput({ scriptName: "approval-test.ps1", scriptText: "Write-Output test", dryRun: false })).toThrow();
  });

  it("executes capability inspection as a bounded read-only owner tool", async () => {
    const capability = createOpenCodeLiveToolRegistry().get("ryze_inspect_capabilities");
    expect(capability).toBeDefined();
    const result = await capability!.execute({}, {
      ownerId: 42,
      origin: { kind: "dashboard", ownerId: 42 },
      requestedBy: "owner",
      ownerConfirmed: false,
      runtime: "enabled",
      maximumRisk: "L0_READ",
    });
    expect(result).toMatchObject({ readOnly: true, health: expect.objectContaining({ state: expect.any(String) }) });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_CONFIGURATION_ERROR|manifestSha256|C:\\private|\/private\\/);
  }, 15_000);
});
