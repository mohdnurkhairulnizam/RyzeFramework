import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const installDir = process.cwd();
const envPath = path.join(installDir, ".env");
if (!existsSync(envPath)) {
  console.error("Ryze is not installed: the local .env file is missing.");
  process.exit(2);
}

function readEnv(name) {
  const line = readFileSync(envPath, "utf8").split(/\r?\n/).find((entry) => entry.startsWith(`${name}=`));
  if (!line) return "";
  const raw = line.slice(name.length + 1);
  if (raw.startsWith('"')) {
    try { return JSON.parse(raw); } catch { return raw.slice(1, -1); }
  }
  return raw;
}

if (!/^RYZE_OPENCODE_SERVER_PASSWORD=.+$/m.test(readFileSync(envPath, "utf8"))) {
  const separator = readFileSync(envPath, "utf8").endsWith("\n") ? "" : "\n";
  writeFileSync(envPath, `${readFileSync(envPath, "utf8")}${separator}RYZE_OPENCODE_SERVER_PASSWORD=${randomBytes(32).toString("hex")}\n`);
}

const dataRoot = path.resolve(process.env.LOCALAPPDATA || os.homedir(), "RyzeFramework");
const workspace = path.join(dataRoot, "opencode-workspace");
const pluginDir = path.join(dataRoot, "opencode-tool-plugin");
mkdirSync(workspace, { recursive: true });
mkdirSync(pluginDir, { recursive: true });
const pluginPackage = {
  name: "ryze-opencode-tool-plugin",
  private: true,
  type: "module",
  exports: { ".": "./index.mjs" },
};
const pluginSource = `const bridgeUrl = "http://127.0.0.1:3777/api/opencode/v1/tools/execute";
const username = "opencode";

async function callRyze(toolName, input, context) {
  const password = process.env.OPENCODE_SERVER_PASSWORD;
  if (!password) throw new Error("Ryze OpenCode bridge credential is unavailable.");
  const sessionId = typeof context?.sessionID === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(context.sessionID)
    ? context.sessionID
    : "opencode-live";
  const response = await fetch(bridgeUrl, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(username + ":" + password, "utf8").toString("base64"),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sessionId, toolName, input }),
    signal: context?.signal,
  });
  let body;
  try { body = await response.json(); } catch { throw new Error("Ryze returned an unreadable tool response."); }
  if (!response.ok || body.status !== "completed") {
    throw new Error(body.status === "confirmation_required" ? "Ryze requires owner confirmation before this tool can run." : "Ryze rejected the tool request.");
  }
  return { content: JSON.stringify(body.value) };
}

export default {
  id: "ryze-bounded-tools",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "ryze_read_memory",
        description: "Search the authenticated owner's non-secret Ryze memory.",
        input: { type: "object", properties: { query: { type: "string", maxLength: 500 } }, required: ["query"], additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_read_memory", input, context),
      });
      editor.add({
        name: "ryze_list_files",
        description: "List metadata for the authenticated owner's retained Ryze files without reading file contents.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_list_files", input, context),
      });
      editor.add({
        name: "ryze_generate_note",
        description: "Generate one bounded Markdown note in the authenticated owner's local Ryze file store.",
        input: { type: "object", properties: { prompt: { type: "string", minLength: 2, maxLength: 2000 } }, required: ["prompt"], additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_generate_note", input, context),
      });
    });
  },
};
`;
writeFileSync(path.join(pluginDir, "package.json"), `${JSON.stringify(pluginPackage, null, 2)}\n`, { mode: 0o600 });
writeFileSync(path.join(pluginDir, "index.mjs"), pluginSource, { mode: 0o600 });
const gatewayUrl = readEnv("RYZE_FREELLMAPI_BASE_URL").replace(/\/+$/, "");
const gatewayKey = readEnv("RYZE_FREELLMAPI_API_KEY");
const gatewayModel = readEnv("RYZE_FREELLMAPI_MODEL").trim();
const gatewayConfigured = Boolean(gatewayUrl && gatewayKey);
const toolPermissions = [
  { action: "*", resource: "*", effect: "deny" },
  { action: "ryze_read_memory", resource: "*", effect: "allow" },
  { action: "ryze_list_files", resource: "*", effect: "allow" },
  { action: "ryze_generate_note", resource: "*", effect: "allow" },
];
const selectedModel = gatewayConfigured
  ? { name: gatewayModel ? `FreeLLMAPI (${gatewayModel})` : "FreeLLMAPI (automatic model selection)", modelID: gatewayModel || "auto" }
  : null;
const config = {
  $schema: "https://opencode.ai/config.json",
  default_agent: "ryze-agent",
  permissions: toolPermissions,
  plugins: [pluginDir],
  ...(selectedModel ? { model: "freellmapi/selected" } : {}),
  providers: gatewayConfigured ? {
    freellmapi: {
      name: "FreeLLMAPI",
      env: ["RYZE_FREELLMAPI_API_KEY"],
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: gatewayUrl },
      ...(selectedModel ? { models: { selected: selectedModel } } : {}),
    },
  } : {},
  agents: {
    "ryze-agent": {
      description: "Owner-scoped Ryze agent with three bounded local tools; all other OpenCode actions are denied.",
      mode: "primary",
      ...(selectedModel ? { model: "freellmapi/selected" } : {}),
      system: "You are Ryze, a single-owner local agent. Use only the ryze_* tools when the user's request requires an authorized local operation. These tools are owner-scoped and bounded. Never claim a result until the tool returns success. Do not invent tools, access secrets, run shell commands, edit arbitrary files, send messages, or perform external actions.",
      permissions: toolPermissions,
    },
  },
};
writeFileSync(path.join(workspace, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
console.log(gatewayConfigured
  ? `Managed OpenCode configuration with bounded Ryze tools is ready${gatewayModel ? "." : " with automatic model selection."}`
  : "Managed OpenCode configuration with bounded Ryze tools is ready; add the FreeLLMAPI URL and key to enable AI chat. The model ID is optional and may be left blank for automatic selection.");
