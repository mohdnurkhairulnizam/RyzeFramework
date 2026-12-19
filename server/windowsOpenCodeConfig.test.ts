import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

describe("managed Windows OpenCode configuration", () => {
  it("surfaces Browser Bridge and the complete Browser Use MCP server when installed", async () => {
    const tempRoot = mkdtempSync(
      path.join(os.tmpdir(), "ryze-opencode-config-")
    );
    const installDir = path.join(tempRoot, "install");
    const localAppData = path.join(tempRoot, "local-app-data");
    mkdirSync(installDir, { recursive: true });
    const browserUseCommand = path.join(localAppData, "RyzeFramework", "browser-use-runtime", "Scripts", "browser-use.exe");
    mkdirSync(path.dirname(browserUseCommand), { recursive: true });
    writeFileSync(browserUseCommand, "test stub", "utf8");
    writeFileSync(
      path.join(installDir, ".env"),
      "RYZE_FREELLMAPI_BASE_URL=http://127.0.0.1:31415/v1\nRYZE_FREELLMAPI_API_KEY=test-gateway-key-123\nRYZE_FREELLMAPI_MODEL=openai/gpt-4o-mini\n",
      "utf8"
    );

    try {
      execFileSync(
        process.execPath,
        [path.resolve("scripts/windows/ensure-opencode-config.mjs")],
        {
          cwd: installDir,
          env: { ...process.env, LOCALAPPDATA: localAppData },
          stdio: "pipe",
        }
      );

      const dataRoot = path.join(localAppData, "RyzeFramework");
      const config = JSON.parse(
        readFileSync(
          path.join(dataRoot, "opencode-workspace", "opencode.json"),
          "utf8"
        )
      ) as {
        model?: string;
        providers?: Record<string, { models?: Record<string, { modelID: string; name: string }> }>;
        mcp?: { servers?: Record<string, { type: string; command: string[]; environment: Record<string, string>; codemode: boolean }> };
        permissions: Array<{
          action: string;
          resource: string;
          effect: string;
        }>;
      };
      const pluginPath = path.join(
        dataRoot,
        "opencode-tool-plugin",
        "index.mjs"
      );
      const pluginModule = await import(
        `${pathToFileURL(pluginPath).href}?test=${Date.now()}`
      );
      const tools: Array<{
        name: string;
        input: Record<string, unknown>;
        description: string;
        execute: (input: unknown, context?: unknown) => Promise<unknown>;
      }> = [];
      await pluginModule.default.setup({
        tool: {
          transform: async (
            register: (editor: {
              add: (tool: (typeof tools)[number]) => void;
            }) => void
          ) => {
            register({ add: tool => tools.push(tool) });
          },
        },
      });

      expect(tools.map(tool => tool.name)).toEqual([
        "ryze_inspect_capabilities",
        "ryze_read_memory",
        "ryze_write_memory",
        "ryze_list_files",
        "ryze_generate_note",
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
        "ryze_desktop_list_windows",
        "ryze_account_status",
        "ryze_account_prepare_action",
        "ryze_account_execute_prepared_action",
        "ryze_account_read",
        "ryze_account_revoke",
      ]);
      expect(
        tools.find(tool => tool.name === "ryze_browser_bridge_browse")
      ).toMatchObject({
        input: {
          type: "object",
          properties: {
            url: { type: "string", minLength: 1, maxLength: 2048 },
          },
          required: ["url"],
          additionalProperties: false,
        },
      });
      expect(
        tools.find(tool => tool.name === "ryze_browser_bridge_browse")
          ?.description
      ).toContain("fixed local POST /browse endpoint");
      expect(config.permissions).toContainEqual({
        action: "ryze_browser_bridge_browse",
        resource: "*",
        effect: "allow",
      });
      expect(config.permissions).toContainEqual({ action: "browser_use_*", resource: "*", effect: "allow" });
      expect(config.mcp?.servers?.["browser-use"]).toEqual({
        type: "local",
        command: [browserUseCommand, "--cli-mcp"],
        environment: { ANONYMIZED_TELEMETRY: "false" },
        codemode: false,
      });
      expect(config.model).toBe("freellmapi/selected");
      expect(config.providers?.freellmapi?.models?.selected).toEqual({
        name: "FreeLLMAPI (automatic selection; configured in FreeLLMAPI)",
        modelID: "auto",
      });
      expect(config.permissions[0]).toEqual({
        action: "*",
        resource: "*",
        effect: "deny",
      });
      const browserBridgeTool = tools.find(tool => tool.name === "ryze_browser_bridge_browse");
      expect(browserBridgeTool).toBeDefined();
      vi.stubEnv("OPENCODE_SERVER_PASSWORD", "synthetic-test-password");
      vi.stubGlobal("fetch", vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: "execution_failed", error: "raw bridge details must stay hidden" }),
      })));
      let surfacedError = "";
      try {
        await browserBridgeTool!.execute(
          { url: "https://example.com" },
          { sessionID: "synthetic-session-id" }
        );
      } catch (error) {
        surfacedError = error instanceof Error ? error.message : String(error);
      }
      expect(surfacedError).toBe("Ryze tool request did not complete (execution_failed).");
      expect(surfacedError).not.toContain("raw bridge details");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
