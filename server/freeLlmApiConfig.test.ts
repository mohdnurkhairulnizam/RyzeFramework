import { describe, expect, it } from "vitest";
import { managedOpenCodeToolPermissions, normalizeFreeLlmApiModel } from "./freeLlmApiConfig";

describe("FreeLLMAPI bridge selection", () => {
  it("always uses the gateway automatic selector, ignoring legacy Ryze overrides", () => {
    expect(normalizeFreeLlmApiModel("")).toBe("auto");
    expect(normalizeFreeLlmApiModel("   ")).toBe("auto");
    expect(normalizeFreeLlmApiModel("openai/gpt-4o-mini")).toBe("auto");
  });

  it("does not allowlist the retired Browser Bridge tool and keeps deny-by-default", () => {
    expect(managedOpenCodeToolPermissions[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
    expect(managedOpenCodeToolPermissions.some(permission => permission.action === "ryze_browser_bridge_browse" || permission.action.startsWith("ryze_browser_"))).toBe(false);
  });
});
