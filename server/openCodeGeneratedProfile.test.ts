import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { createOpenCodeGeneratedProfile, RYZE_OPENCODE_SYSTEM_PROMPT } from "./openCodeGeneratedProfile";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";

describe("generated OpenCode profile parity", () => {
  it("derives every tool name, schema, and explicit permission from the live registry", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ryze-opencode-profile-parity-"));
    try {
      const registry = createOpenCodeLiveToolRegistry();
      const profile = createOpenCodeGeneratedProfile({ workspaceDir: root, pluginDir: path.join(root, "plugin"), gatewayUrl: "http://127.0.0.1:40123" });
      profile.write();
      const config = profile.config as {
        default_agent: string;
        permissions: Array<{ action: string; resource: string; effect: string }>;
        agents: Record<string, { permissions: typeof config.permissions; system: string; model: string }>;
        plugins: string[];
        providers: Record<string, { env: string[]; settings: { baseURL: string }; package: string }>;
      };
      expect(config.default_agent).toBe("ryze-agent");
      expect(config.agents["ryze-agent"].system).toBe(RYZE_OPENCODE_SYSTEM_PROMPT);
      expect(config.agents["ryze-agent"].model).toBe("freellmapi/selected");
      expect(config.plugins).toEqual([path.join(root, "plugin")]);
      expect(config.providers.freellmapi.settings.baseURL).toBe("http://127.0.0.1:40123");
      expect(config.providers.freellmapi.env).toEqual(["RYZE_FREELLMAPI_API_KEY"]);
      expect(config.providers.freellmapi.package).toBe("@opencode/ai/providers/openai-compatible");
      expect(config.agents["ryze-agent"].system).toContain("The authenticated owner's explicit current request defines the goal");
      expect(config.agents["ryze-agent"].system).toContain("Do not refuse solely because an explicitly requested task involves a website, account, email");
      expect(config.agents["ryze-agent"].system).toContain("Google/Gmail, GitHub, SMTP");
      expect(config.agents["ryze-agent"].system).toContain("follow their own scopes, permissions, and approval requirements");
      expect(config.agents["ryze-agent"].system).not.toContain("Do not invent tools, access secrets, run shell commands, edit arbitrary files, send messages, or perform external actions.");
      for (const permissions of [config.permissions, config.agents["ryze-agent"].permissions]) {
        expect(permissions[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
        expect(permissions.slice(1)).toEqual(registry.list().map(tool => ({ action: tool.name, resource: "*", effect: "allow" })));
      }
      for (const tool of registry.list()) {
        const escaped = JSON.stringify(tool.name);
        const declaration = profile.pluginSource.slice(profile.pluginSource.indexOf(`"name": ${escaped}`));
        const match = /^"name":\s*"([a-z_]+)",\n\s+"description":\s*("(?:[^"\\]|\\.)*"),\n\s+"input":\s*([\s\S]*?),\n\s+"options":/.exec(declaration);
        expect(match, tool.name).not.toBeNull();
        expect(match![1]).toBe(tool.name);
        expect(JSON.parse(match![2])).toBe(tool.description);
        expect(JSON.parse(match![3])).toEqual(tool.inputSchema);
        expect(profile.pluginSource).toContain(`callRyze(${escaped}, input, context)`);
      }
      const output = execFileSync(process.execPath, ["--check", profile.pluginPath], { encoding: "utf8", timeout: 10_000 });
      expect(output).toBe("");
      expect(JSON.parse(readFileSync(path.join(root, "plugin", "package.json"), "utf8"))).toMatchObject({ type: "module", exports: { ".": "./index.mjs" } });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("does not serialize gateway credentials or a password into generated files", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ryze-opencode-profile-secret-"));
    try {
      const marker = "DO_NOT_SERIALIZE_ACCEPTANCE_CREDENTIAL";
      const previous = process.env.RYZE_FREELLMAPI_API_KEY;
      process.env.RYZE_FREELLMAPI_API_KEY = marker;
      const profile = createOpenCodeGeneratedProfile({ workspaceDir: root, pluginDir: path.join(root, "plugin"), gatewayUrl: "http://127.0.0.1:40123" });
      profile.write();
      for (const file of [profile.configPath, profile.pluginPath]) {
        expect(readFileSync(file, "utf8")).not.toContain(marker);
      }
      if (previous === undefined) delete process.env.RYZE_FREELLMAPI_API_KEY;
      else process.env.RYZE_FREELLMAPI_API_KEY = previous;
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("keeps the production disabled-provider shape without inventing a model", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ryze-opencode-profile-disabled-"));
    try {
      const profile = createOpenCodeGeneratedProfile({ workspaceDir: root, pluginDir: path.join(root, "plugin"), gatewayConfigured: false });
      const config = profile.config as Record<string, unknown>;
      expect(config.providers).toEqual({});
      expect(config.model).toBeUndefined();
      expect((config.agents as Record<string, { model?: string }>)["ryze-agent"].model).toBeUndefined();
      expect(profile.permissionNames).toContain("ryze_write_memory");
      expect(profile.permissionNames).toContain("ryze_read_memory");
      expect(() => createOpenCodeGeneratedProfile({ workspaceDir: root, pluginDir: path.join(root, "plugin"), gatewayConfigured: true })).toThrow("requires a provider URL");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("exposes Browser Use's native MCP server and full tool namespace when configured", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ryze-opencode-browser-use-"));
    try {
      const command = "C:\\Users\\owner\\AppData\\Local\\RyzeFramework\\browser-use-runtime\\Scripts\\browser-use.exe";
      const profile = createOpenCodeGeneratedProfile({ workspaceDir: root, pluginDir: path.join(root, "plugin"), gatewayConfigured: false, browserUseCommand: command });
      const config = profile.config as {
        mcp: { servers: Record<string, { type: string; command: string[]; environment: Record<string, string>; codemode: boolean }> };
        permissions: Array<{ action: string; resource: string; effect: string }>;
        agents: Record<string, { system: string; permissions: Array<{ action: string; resource: string; effect: string }> }>;
      };
      expect(config.mcp.servers.browser_use).toEqual({
        type: "local",
        command: [command, "--cli-mcp"],
        environment: { ANONYMIZED_TELEMETRY: "false" },
        codemode: false,
      });
      expect(config.permissions).toContainEqual({ action: "browser_use_*", resource: "*", effect: "allow" });
      expect(config.permissions.some(permission => permission.action === "ryze_browser_bridge_browse" || permission.action.startsWith("ryze_browser_"))).toBe(false);
      expect(profile.pluginSource).not.toMatch(/ryze_browser_bridge_browse|ryze_browser_[a-z_]+/);
      expect(config.agents["ryze-agent"].permissions).toContainEqual({ action: "browser_use_*", resource: "*", effect: "allow" });
      expect(config.agents["ryze-agent"].system).toContain("complete native tool set");
      expect(config.agents["ryze-agent"].system).not.toContain("unrestricted shell, browser");
      expect(config.agents["ryze-agent"].system).toContain("never assume it is the owner's visible Edge profile");
      expect(config.agents["ryze-agent"].system).toContain("fresh screenshot or page-state observation from that same session");
      expect(config.agents["ryze-agent"].system).toContain("without bypass or evasion");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
