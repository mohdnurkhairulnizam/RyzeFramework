import fs from "node:fs";
import path from "node:path";

/**
 * Generates the per-run OpenCode profile used by a governed research process.
 *
 * The research agent has NO OpenCode native tools (read, grep, glob, bash,
 * webfetch, edit, write, task, ...): every permission defaults to deny and only
 * the ryze_research_* tools are allowed. Those tools are executed by the Ryze
 * bridge inside the verified OS sandbox, so the model process can reason but
 * cannot itself read arbitrary files or reach the network.
 */

export const RESEARCH_TOOL_NAMES = ["ryze_research_read_file", "ryze_research_list_files", "ryze_research_search", "ryze_research_fetch"] as const;

const toolSpecs = [
  { name: "ryze_research_read_file", description: "Read one bounded UTF-8 text file from the immutable research snapshot (executed in the verified OS sandbox).", properties: { path: { type: "string", maxLength: 300 }, maxBytes: { type: "integer", minimum: 256, maximum: 65536 } }, required: ["path"] },
  { name: "ryze_research_list_files", description: "List one bounded directory of the immutable research snapshot (executed in the verified OS sandbox).", properties: { path: { type: "string", maxLength: 300 } }, required: [] as string[] },
  { name: "ryze_research_search", description: "Search text in the research snapshot (literal by default, optional regex). Bounded files/bytes/results; executed in the verified OS sandbox.", properties: { pattern: { type: "string", minLength: 1, maxLength: 200 }, path: { type: "string", maxLength: 300 }, regex: { type: "boolean" }, maxResults: { type: "integer", minimum: 1, maximum: 100 } }, required: ["pattern"] },
  { name: "ryze_research_fetch", description: "Read one HTTPS URL through the Ryze egress broker (only owner-allowlisted origins). The sandboxed researcher has no direct network access.", properties: { url: { type: "string", format: "uri", maxLength: 2048 } }, required: ["url"] },
] as const;

export const RESEARCH_AGENT_SYSTEM_PROMPT = [
  "You are the Ryze research specialist. Perform only bounded, read-only research on the supplied immutable source snapshot.",
  "Use ryze_research_list_files, ryze_research_read_file, ryze_research_search and (only when explicitly permitted) ryze_research_fetch. You have no other tools.",
  "Do not attempt to modify files, run commands, install packages, access credentials, change permissions, approve or promote anything. You cannot reach the network directly.",
  "Verify claims against the actual snapshot content and cite file paths with line numbers.",
  "Return a concise evidence-based summary, then on the final line output exactly one JSON object with this shape:",
  '{"researchFindings":{"findings":["..."],"sourceReferences":["path:line"],"identifiedIssues":["..."],"uncertainties":["..."],"recommendations":["..."]}}',
].join("\n");

function buildPluginSource(bridgeUrl: string) {
  const tools = toolSpecs.map(spec => `      editor.add({
        name: ${JSON.stringify(spec.name)},
        description: ${JSON.stringify(spec.description)},
        input: { type: "object", properties: ${JSON.stringify(spec.properties)}, ${spec.required.length ? `required: ${JSON.stringify(spec.required)}, ` : ""}additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze(${JSON.stringify(spec.name)}, input, context),
      });`).join("\n");
  return `const bridgeUrl = ${JSON.stringify(bridgeUrl)};

async function callRyze(toolName, input, context) {
  const password = process.env.OPENCODE_SERVER_PASSWORD;
  const runToken = process.env.RYZE_RESEARCH_RUN_TOKEN;
  if (!password || !runToken) throw new Error("Ryze research bridge credential is unavailable.");
  const sessionId = typeof context?.sessionID === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(context.sessionID) ? context.sessionID : "";
  if (!sessionId) throw new Error("OpenCode did not provide a valid session ID; Ryze refused an unbound research tool request.");
  const response = await fetch(bridgeUrl, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from("opencode:" + password, "utf8").toString("base64"),
      "x-ryze-research-run-token": runToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sessionId, toolName, input }),
    signal: context?.signal,
  });
  let body;
  try { body = await response.json(); } catch { throw new Error("Ryze returned an unreadable research tool response."); }
  if (!response.ok || !body || body.status !== "completed" || !("value" in body)) {
    const safe = new Set(["rejected", "result_rejected", "execution_failed", "execution_timed_out"]);
    throw new Error("Ryze research tool request did not complete (" + (safe.has(body?.status) ? body.status : "HTTP " + response.status) + ").");
  }
  return { content: JSON.stringify(body.value) };
}

export default {
  id: "ryze-research-tools",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
${tools}
    });
  },
};
`;
}

export function writeResearchOpenCodeProfile(input: { directory: string; gatewayBaseUrl: string; model: string; bridgeUrl: string; runToken: string }) {
  const directory = path.resolve(input.directory);
  const pluginDir = path.join(directory, "plugin");
  const home = path.join(directory, "home");
  for (const dir of [pluginDir, home, path.join(home, ".config"), path.join(home, ".local", "share"), path.join(home, ".local", "state"), path.join(home, ".cache"), path.join(directory, "tmp")]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  fs.writeFileSync(path.join(pluginDir, "package.json"), JSON.stringify({ name: "ryze-research-tool-plugin", private: true, type: "module", exports: { ".": "./index.mjs" } }, null, 2) + "\n", { mode: 0o600 });
  fs.writeFileSync(path.join(pluginDir, "index.mjs"), buildPluginSource(input.bridgeUrl), { mode: 0o600 });
  const permissions = [
    { action: "*", resource: "*", effect: "deny" },
    ...RESEARCH_TOOL_NAMES.map(name => ({ action: name, resource: "*", effect: "allow" })),
  ];
  const config = {
    $schema: "https://opencode.ai/config.json",
    default_agent: "ryze-research",
    permissions,
    plugins: [pluginDir],
    model: "freellmapi/selected",
    providers: {
      freellmapi: {
        name: "FreeLLMAPI",
        env: ["RYZE_FREELLMAPI_API_KEY"],
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: input.gatewayBaseUrl },
        models: { selected: { name: "FreeLLMAPI (research)", modelID: input.model } },
      },
    },
    agents: {
      "ryze-research": {
        description: "Bounded read-only Ryze research specialist. Only ryze_research_* tools are permitted; all of them execute inside the verified Ryze OS sandbox.",
        mode: "primary",
        model: "freellmapi/selected",
        system: RESEARCH_AGENT_SYSTEM_PROMPT,
        permissions,
      },
    },
  };
  const configPath = path.join(directory, "opencode.json");
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  const env: Record<string, string> = {
    OPENCODE_CONFIG: configPath,
    RYZE_RESEARCH_RUN_TOKEN: input.runToken,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    TMPDIR: path.join(directory, "tmp"),
    TMP: path.join(directory, "tmp"),
    TEMP: path.join(directory, "tmp"),
  };
  return { configPath, env };
}
