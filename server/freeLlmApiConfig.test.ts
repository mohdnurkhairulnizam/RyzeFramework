import { describe, expect, it } from "vitest";
import { managedOpenCodeToolPermissions, normalizeFreeLlmApiModel } from "./freeLlmApiConfig";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";

describe("FreeLLMAPI bridge selection", () => {
  it("always uses the gateway automatic selector, ignoring legacy Ryze overrides", () => {
    expect(normalizeFreeLlmApiModel("")).toBe("auto");
    expect(normalizeFreeLlmApiModel("   ")).toBe("auto");
    expect(normalizeFreeLlmApiModel("openai/gpt-4o-mini")).toBe("auto");
  });

  it("does not allowlist the retired Browser Bridge tool and keeps deny-by-default", () => {
    expect(managedOpenCodeToolPermissions[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
    expect(managedOpenCodeToolPermissions.some(permission => permission.action === "ryze_browser_bridge_browse" || permission.action.startsWith("ryze_browser_"))).toBe(false);
    const registered = createOpenCodeLiveToolRegistry().list().slice(0, 40).map(tool => tool.name);
    expect(managedOpenCodeToolPermissions.slice(1).map(permission => permission.action)).toEqual(registered);
    for (const tool of ["ryze_account_status", "ryze_account_read", "ryze_account_prepare_action", "ryze_account_execute_prepared_action"]) {
      expect(managedOpenCodeToolPermissions.some(permission => permission.action === tool)).toBe(true);
    }
  });
});
