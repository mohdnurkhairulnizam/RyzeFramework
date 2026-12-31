import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

describe("managed Windows OpenCode configuration", () => {
  it("exposes Browser Use MCP and desktop metadata without Ryze-owned browser tools", async () => {
    const tempRoot = mkdtempSync(
      path.join(process.cwd(), "ryze-opencode-config-")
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
        agents?: Record<string, { system?: string }>;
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
        "ryze_create_text_file",
        "ryze_search_public_api_catalog",
        "ryze_get_weather",
        "ryze_prepare_catalog_adapter_proposal",
        "ryze_simulate_controlled_script",
        "ryze_skill_executable_status",
        "ryze_skill_stage_executable",
        "ryze_skill_acquire_github_revision",
        "ryze_skill_test_github_revision",
        "ryze_skill_activate_executable",
        "ryze_skill_rollback_executable",
        "ryze_skill_disable_executable",
        "ryze_skill_run_executable",
        "ryze_desktop_list_windows",
        "ryze_account_status",
        "ryze_account_prepare_action",
        "ryze_account_execute_prepared_action",
        "ryze_account_read",
        "ryze_account_revoke",
        "ryze_schedule_automation",
        "ryze_list_automations",
        "ryze_set_automation_status",
        "ryze_spawn_subagent",
        "ryze_subagent_status",
      ]);
      expect(tools.some(tool => tool.name === "ryze_browser_bridge_browse" || tool.name.startsWith("ryze_browser_"))).toBe(false);
      expect(tools.some(tool => tool.name === "ryze_desktop_list_windows")).toBe(true);
      expect(config.permissions.some(permission => permission.action === "ryze_browser_bridge_browse" || permission.action.startsWith("ryze_browser_"))).toBe(false);
      expect(config.permissions).toContainEqual({ action: "browser_use_*", resource: "*", effect: "allow" });
      expect(config.permissions).toContainEqual({ action: "ryze_create_text_file", resource: "*", effect: "allow" });
      expect(config.mcp?.servers?.browser_use).toEqual({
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
      const agentSystem = config.agents?.["ryze-agent"]?.system ?? "";
      expect(agentSystem).toContain("Do not refuse solely because an explicitly requested task involves shell commands, credentials, email, Telegram, publishing, or another external action.");
      expect(agentSystem).toContain("Use only the tools actually available and honor their permissions");
      expect(agentSystem).toContain("Protect credential values");
      expect(agentSystem).toContain("never assume it is the owner's visible Edge profile");
      expect(agentSystem).toContain("fresh screenshot or page-state observation from that same session");
      expect(agentSystem).toContain("without bypass or evasion");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
