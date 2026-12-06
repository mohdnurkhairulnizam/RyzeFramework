import { describe, expect, it } from "vitest";
import { managedOpenCodeToolPermissions, normalizeFreeLlmApiModel } from "./freeLlmApiConfig";

describe("FreeLLMAPI model selection", () => {
  it("uses the gateway virtual auto model when the optional model is blank", () => {
    expect(normalizeFreeLlmApiModel("")).toBe("auto");
    expect(normalizeFreeLlmApiModel("   ")).toBe("auto");
  });

  it("preserves an explicitly configured model", () => {
    expect(normalizeFreeLlmApiModel("openai/gpt-4o-mini")).toBe("openai/gpt-4o-mini");
  });

  it("allowlists the fixed Browser Bridge tool without weakening deny-by-default", () => {
    expect(managedOpenCodeToolPermissions[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
    expect(managedOpenCodeToolPermissions).toContainEqual({ action: "ryze_browser_bridge_browse", resource: "*", effect: "allow" });
  });
});
