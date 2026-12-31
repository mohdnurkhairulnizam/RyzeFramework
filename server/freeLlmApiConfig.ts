import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ENV } from "./_core/env";
import { normalizeFreeLlmApiBaseUrl } from "./freeLlmApiUrl";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";
import { RYZE_OPENCODE_BROWSER_TRUTH_GUIDANCE, RYZE_OPENCODE_SYSTEM_PROMPT } from "./openCodeGeneratedProfile";

export type FreeLlmApiInput = {
  baseUrl: string;
  apiKey: string;
  /** Accepted only for compatibility with old clients; FreeLLMAPI owns model selection. */
  model?: string;
};

export function normalizeFreeLlmApiModel(_model?: string) {
  return "auto";
}

function validateInput(input: FreeLlmApiInput) {
  const apiKey = input.apiKey.trim();
  const model = normalizeFreeLlmApiModel(input.model);
  const baseUrl = input.baseUrl.trim();
  if (apiKey.length < 8 || apiKey.length > 512 || !/^[A-Za-z0-9._~+/=-]+$/.test(apiKey)) {
    throw new Error("The FreeLLMAPI key format was not accepted.");
  }
  return { apiKey, model, baseUrl: normalizeFreeLlmApiBaseUrl(baseUrl) };
}

function replaceEnvValue(contents: string, name: string, value: string) {
  const entry = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  return pattern.test(contents)
    ? contents.replace(pattern, entry)
    : `${contents}${contents.endsWith("\n") ? "" : "\n"}${entry}\n`;
}

export const managedOpenCodeToolPermissions = [
  { action: "*", resource: "*", effect: "deny" },
  ...createOpenCodeLiveToolRegistry().list().slice(0, 40).map(tool => ({ action: tool.name, resource: "*", effect: "allow" })),
];

function writeManagedOpenCodeConfig(baseUrl: string) {
  const workspace = path.join(ENV.localDataDir, "opencode-workspace");
  mkdirSync(workspace, { recursive: true });
  const pluginDir = path.join(ENV.localDataDir, "opencode-tool-plugin");
  const browserUseCommand = path.join(ENV.localDataDir, "browser-use-runtime", "Scripts", "browser-use.exe");
  const browserUseInstalled = existsSync(browserUseCommand);
  const toolPermissions = browserUseInstalled
    ? [...managedOpenCodeToolPermissions, { action: "browser_use_*", resource: "*", effect: "allow" }]
    : managedOpenCodeToolPermissions;
  const model = "auto";
  const config = {
    $schema: "https://opencode.ai/config.json",
    default_agent: "ryze-agent",
    permissions: toolPermissions,
    plugins: [pluginDir],
    ...(browserUseInstalled ? { mcp: { servers: { browser_use: {
      type: "local",
      command: [browserUseCommand, "--cli-mcp"],
      environment: { ANONYMIZED_TELEMETRY: "false" },
      codemode: false,
    } } } } : {}),
    ...(model ? { model: "freellmapi/selected" } : {}),
    providers: {
      freellmapi: {
        name: "FreeLLMAPI",
        env: ["RYZE_FREELLMAPI_API_KEY"],
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: baseUrl },
        ...(model ? { models: { selected: { name: `FreeLLMAPI (${model})`, modelID: model } } } : {}),
      },
    },
    agents: {
      "ryze-agent": {
        description: "Owner-scoped Ryze agent that uses connected Ryze tools and configured MCP integrations for explicitly requested tasks, subject to each tool's scope and approval rules.",
        mode: "primary",
        ...(model ? { model: "freellmapi/selected" } : {}),
        system: RYZE_OPENCODE_SYSTEM_PROMPT,
        permissions: toolPermissions,
      },
    },
  };
  if (browserUseInstalled) {
    const agent = config.agents["ryze-agent"];
    agent.system = `${agent.system}\n\n${RYZE_OPENCODE_BROWSER_TRUTH_GUIDANCE}`;
  }
  writeFileSync(path.join(workspace, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

export function configureFreeLlmApi(input: FreeLlmApiInput) {
  if (!ENV.localMode) throw new Error("FreeLLMAPI configuration is available only in the local Windows build.");
  const values = validateInput(input);
  const envPath = path.resolve(process.cwd(), ".env");
  let contents: string;
  try {
    contents = readFileSync(envPath, "utf8");
    contents = replaceEnvValue(contents, "RYZE_FREELLMAPI_BASE_URL", JSON.stringify(values.baseUrl));
    contents = replaceEnvValue(contents, "RYZE_FREELLMAPI_API_KEY", values.apiKey);
    contents = replaceEnvValue(contents, "RYZE_FREELLMAPI_MODEL", "");
    writeFileSync(envPath, contents, { mode: 0o600 });
  } catch {
    throw new Error("The protected local configuration could not be updated. Stop Ryze and check the installation ACLs.");
  }

  process.env.RYZE_FREELLMAPI_BASE_URL = values.baseUrl;
  process.env.RYZE_FREELLMAPI_API_KEY = values.apiKey;
  process.env.RYZE_FREELLMAPI_MODEL = "auto";
  ENV.freeLlmApiBaseUrl = values.baseUrl;
  ENV.freeLlmApiKey = values.apiKey;
  ENV.freeLlmApiModel = "auto";
  writeManagedOpenCodeConfig(values.baseUrl);
  return {
    configured: true,
    restartRequired: true,
    message: "FreeLLMAPI connection saved; model and provider selection remain under the FreeLLMAPI dashboard. The API key was not returned. Restart Ryze to reload OpenCode with the new connection.",
  };
}
