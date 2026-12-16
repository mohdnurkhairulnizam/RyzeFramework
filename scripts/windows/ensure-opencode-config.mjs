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
    : "";
  if (!sessionId) throw new Error("OpenCode did not provide a valid session ID; Ryze refused an unbound tool request.");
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
  if (!response.ok || !body || body.status !== "completed" || !("value" in body)) {
    if (body?.status === "confirmation_required") throw new Error("Ryze requires owner confirmation before this tool can run.");
    const safeStatuses = new Set(["rejected", "result_rejected", "execution_failed", "execution_timed_out"]);
    const failureCategory = safeStatuses.has(body?.status) ? body.status : "HTTP " + response.status;
    throw new Error("Ryze tool request did not complete (" + failureCategory + ").");
  }
  return { content: JSON.stringify(body.value) };
}

export default {
  id: "ryze-bounded-tools",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "ryze_inspect_capabilities",
        description: "Inspect Ryze's actual runtime capabilities: installed version, source revision, tools exposed to the active agent, skills, adapters, providers, service health, per-capability states and dispositions, and changes since the previous session. Use it whenever the owner asks what you can do, what tools or skills you have, what changed, or why something is unavailable. Read-only.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_inspect_capabilities", input, context),
      });
      editor.add({
        name: "ryze_read_memory",
        description: "Search the authenticated owner's non-secret Ryze memory.",
        input: { type: "object", properties: { query: { type: "string", maxLength: 500 } }, required: ["query"], additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_read_memory", input, context),
      });
      editor.add({
        name: "ryze_write_memory",
        description: "Save one owner-authorized non-secret memory record in canonical Ryze SQLite storage. Exact duplicates are not created.",
        input: { type: "object", properties: { category: { type: "string", enum: ["system", "experience", "personal"] }, memoryType: { type: "string", enum: ["episodic", "semantic", "procedural", "preference", "project"] }, content: { type: "string", minLength: 1, maxLength: 5000 }, tags: { type: "array", maxItems: 12, items: { type: "string", minLength: 1, maxLength: 80 } } }, required: ["category", "memoryType", "content"], additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_write_memory", input, context),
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
      editor.add({
        name: "ryze_create_text_file",
        description: "Create and verify a new owner-requested TXT, Markdown, CSV, or JSON file in a safe direct child of the system temporary directory. Ryze binds it to the current task and originating authorized Telegram chat and handles delivery. Never use this to resend an existing file. No arbitrary paths, shell execution, overwrites, or external network access.",
        input: {
          type: "object",
          properties: {
            directoryName: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$" },
            fileName: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\\.(txt|md|csv|json)$" },
            content: { type: "string", minLength: 1, maxLength: 65536 }
          },
          required: ["fileName", "content"],
          additionalProperties: false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_create_text_file", input, context),
      });
      editor.add({
        name: "ryze_search_public_api_catalog",
        description: "When an ordinary user task may require current external information or an API capability, search Ryze's local read-only public-apis catalog to discover suitable providers. This returns discovery metadata only and never calls a provider.",
        input: { type: "object", properties: { query: { type: "string", maxLength: 160 }, category: { type: "string", maxLength: 100 }, auth: { type: "string", maxLength: 80 }, https: { type: "string", enum: ["Yes", "No", "Unknown"] }, cors: { type: "string", enum: ["Yes", "No", "Unknown"] } }, additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_search_public_api_catalog", input, context),
      });
      editor.add({
        name: "ryze_get_weather",
        description: "Get current weather for a place through Ryze's single approved Open-Meteo adapter. Uses fixed HTTPS endpoints, bounded requests, validated responses, and no credentials; never accepts arbitrary URLs or performs generic HTTP.",
        input: { type: "object", properties: { location: { type: "string", minLength: 2, maxLength: 120 }, countryCode: { type: "string", pattern: "^[A-Za-z]{2}$" } }, required: ["location"], additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_get_weather", input, context),
      });
      editor.add({
        name: "ryze_browser_bridge_browse",
        description: "Read one public HTTPS page through the owner-approved fixed Ryze Browser Bridge. The server requires the persisted adapter to be active and sends only the bounded request to the fixed local POST /browse endpoint; this is not generic browsing or HTTP.",
        input: { type: "object", properties: { url: { type: "string", minLength: 1, maxLength: 2048 } }, required: ["url"], additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_bridge_browse", input, context),
      });
      editor.add({
        name: "ryze_prepare_catalog_adapter_proposal",
        description: "Prepare a bounded provider-adapter proposal from one catalog match. This only validates a fixed boundary and returns an owner-review proposal; it never executes code, calls a provider, reads credentials, or promotes an adapter.",
        input: { type: "object", properties: { catalogQuery: { type: "string", minLength: 2, maxLength: 160 }, providerKey: { type: "string", maxLength: 80 }, revision: { type: "string", maxLength: 64 }, rollbackRevision: { type: "string", maxLength: 64 }, allowedOrigins: { type: "array", minItems: 1, maxItems: 3, items: { type: "string", maxLength: 160 } }, allowedPaths: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", maxLength: 180 } }, method: { type: "string", enum: ["GET", "POST"] }, authMode: { type: "string", enum: ["none", "configured-secret-reference"] }, inputContract: { type: "object" }, outputContract: { type: "object" }, timeoutMs: { type: "integer", minimum: 250, maximum: 15000 }, maxResponseBytes: { type: "integer", minimum: 1024, maximum: 262144 }, recipeKey: { type: "string", maxLength: 100 } }, required: ["catalogQuery", "providerKey", "revision", "rollbackRevision", "allowedOrigins", "allowedPaths", "method", "authMode", "inputContract", "outputContract", "timeoutMs", "maxResponseBytes"], additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_prepare_catalog_adapter_proposal", input, context),
      });
      editor.add({
        name: "ryze_simulate_controlled_script",
        description: "Simulate one bounded controlled-script execution for approval testing. This never starts a process, invokes a shell, reads arbitrary files, or changes the system; dryRun must be true and owner approval is required.",
        input: { type: "object", properties: { scriptName: { type: "string", pattern: "^[A-Za-z0-9._-]{1,80}$" }, scriptText: { type: "string", minLength: 1, maxLength: 2000 }, dryRun: { type: "boolean", const: true } }, required: ["scriptName", "scriptText", "dryRun"], additionalProperties: false },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_simulate_controlled_script", input, context),
      });
      editor.add({
        name: "ryze_skill_executable_status",
        description: "Inspect the authenticated owner's durable executable-skill lifecycle, version history, approvals and evidence digests, plus the independently verified OS sandbox provider status. Read-only; never runs acquired code or returns raw command output.",
        input: {"type":"object","properties":{},"additionalProperties":false},
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_skill_executable_status", input, context),
      });
      editor.add({
        name: "ryze_skill_stage_executable",
        description: "Explicitly authorized owner-local executable-skill inspection/evaluation/isolated staging/testing. No URL fetch or package installation. Requires verified OS sandbox, no network, bounded tests, deterministic findings, and a subsequent fresh owner approval; never activates code.",
        input: {"type":"object","properties":{"sourcePath":{"type":"string","maxLength":4096},"catalogSource":{"type":"string","enum":["ecc","public"]},"catalogItemId":{"type":"string","maxLength":240},"search":{"type":"string","maxLength":160},"authorizeTestExecution":{"type":"boolean","const":true}},"required":["sourcePath","authorizeTestExecution"],"additionalProperties":false},
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_skill_stage_executable", input, context),
      });
      editor.add({
        name: "ryze_skill_activate_executable",
        description: "Activate only an exact TESTED executable-skill revision with fresh owner approval bound to owner/skill/revision/content/permission/findings digests, matching immutable evidence, approved permission scope, and a reverified OS sandbox. Replay and stale/tampered approvals are rejected; previous stable revision is retained.",
        input: {"type":"object","properties":{"revisionId":{"type":"string","pattern":"^skill_revision_[A-Za-z0-9_-]{8,80}$"},"approvalId":{"type":"string","minLength":1,"maxLength":160}},"required":["revisionId","approvalId"],"additionalProperties":false},
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_skill_activate_executable", input, context),
      });
      editor.add({
        name: "ryze_skill_rollback_executable",
        description: "Explicitly switch this owner's active executable-skill pointer back to its retained last stable approved TESTED revision. Re-verifies immutable evidence and OS sandbox; retains both revisions and audits rollback. Never runs or reapproves code.",
        input: {"type":"object","properties":{"skillId":{"type":"string","maxLength":80},"targetRevisionId":{"type":"string","pattern":"^skill_revision_[A-Za-z0-9_-]{8,80}$"}},"required":["skillId"],"additionalProperties":false},
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_skill_rollback_executable", input, context),
      });
      editor.add({
        name: "ryze_skill_run_executable",
        description: "Run only the owner's approved ACTIVE executable-skill revision in its verified OS sandbox with its exact immutable permissions/digests. No network, no raw output journal, bounded JSON input/output, cancellable process tree, one process per owner/skill, restart uncertainty is interrupted without replay. Requires explicit owner confirmation for L2 execution.",
        input: {"type":"object","properties":{"skillId":{"type":"string","maxLength":80},"input":{"type":"object"},"idempotencyKey":{"type":"string","minLength":8,"maxLength":160}},"required":["skillId"],"additionalProperties":false},
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_skill_run_executable", input, context),
      });
      editor.add({
        name: "ryze_browser_status",
        description: "Inspect owner-scoped browser executable and session runtime state; never reads browser credentials or page contents.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {},
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_status", input, context),
      });
      editor.add({
        name: "ryze_browser_open_session",
        description: "Launch an owner/task Edge/Chrome profile; owner must verify robots/ToS permission. Owner types credentials/MFA in a visible browser; CAPTCHA/MFA is never bypassed.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "taskId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{1,100}$"
            },
            "visible": {
              "default": false,
              "type": "boolean"
            }
          },
          "required": [
            "taskId"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_open_session", input, context),
      });
      editor.add({
        name: "ryze_browser_navigate",
        description: "Navigate only an owner-allowlisted public HTTPS URL (about:blank allowed); no userinfo, other schemes, private/metadata destinations or unapproved downloads. Respect robots/ToS.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "url": {
              "type": "string",
              "maxLength": 2048
            }
          },
          "required": [
            "sessionId",
            "url"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_navigate", input, context),
      });
      editor.add({
        name: "ryze_browser_tabs",
        description: "List, select, or close a Chromium tab/window target; closing the final page creates a safe blank page first.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "action": {
              "type": "string",
              "enum": [
                "list",
                "select",
                "close"
              ]
            },
            "targetId": {
              "type": "string",
              "maxLength": 100
            }
          },
          "required": [
            "sessionId",
            "action"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_tabs", input, context),
      });
      editor.add({
        name: "ryze_browser_click",
        description: "L2 approval-gated DOM click. Prepare the exact selector/current page/target with ryze_browser_prepare_action first; form submits, arbitrary side effects and popups require exact owner-confirmed digest.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "selector": {
              "type": "string",
              "minLength": 1,
              "maxLength": 240,
              "pattern": "^[^\\0\\r\\n]+$"
            },
            "approvalDigest": {
              "type": "string",
              "pattern": "^[a-f0-9]{64}$"
            }
          },
          "required": [
            "sessionId",
            "selector",
            "approvalDigest"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_click", input, context),
      });
      editor.add({
        name: "ryze_browser_type",
        description: "Type bounded single-line non-credential text into an editable field. No password/token fields or recognizable credential syntax; owner must enter credentials and MFA directly in the visible browser.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "selector": {
              "type": "string",
              "minLength": 1,
              "maxLength": 240,
              "pattern": "^[^\\0\\r\\n]+$"
            },
            "text": {
              "type": "string",
              "maxLength": 4000
            },
            "clear": {
              "default": false,
              "type": "boolean"
            }
          },
          "required": [
            "sessionId",
            "selector",
            "text"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_type", input, context),
      });
      editor.add({
        name: "ryze_browser_press_key",
        description: "L2 approval-gated allowlisted key, including Enter that could submit a form. Prepare exact current page/target/key before execution.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "key": {
              "type": "string",
              "enum": [
                "Enter",
                "Tab",
                "Escape",
                "Backspace",
                "ArrowDown",
                "ArrowUp",
                "PageDown",
                "PageUp",
                "Space"
              ]
            },
            "approvalDigest": {
              "type": "string",
              "pattern": "^[a-f0-9]{64}$"
            }
          },
          "required": [
            "sessionId",
            "key",
            "approvalDigest"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_press_key", input, context),
      });
      editor.add({
        name: "ryze_browser_scroll",
        description: "Scroll the selected DOM viewport by bounded CSS-pixel deltas.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "dx": {
              "default": 0,
              "type": "integer",
              "minimum": -5000,
              "maximum": 5000
            },
            "dy": {
              "default": 500,
              "type": "integer",
              "minimum": -5000,
              "maximum": 5000
            }
          },
          "required": [
            "sessionId"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_scroll", input, context),
      });
      editor.add({
        name: "ryze_browser_read_page",
        description: "Read bounded visible page text, title and URL; secret-like strings are redacted. No raw HTML, scripts, cookies, storage or credentials are returned.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "maxChars": {
              "default": 8000,
              "type": "integer",
              "minimum": 100,
              "maximum": 12000
            }
          },
          "required": [
            "sessionId"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_read_page", input, context),
      });
      editor.add({
        name: "ryze_browser_screenshot",
        description: "Save one bounded PNG viewport screenshot as an owner-scoped Ryze file record and return its fileId; reuse the existing screenshot for this session.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            }
          },
          "required": [
            "sessionId"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_screenshot", input, context),
      });
      editor.add({
        name: "ryze_browser_download_status",
        description: "Read bounded current-session download status/path/size/SHA-256 and saved fileId; no unsupported, oversized, unapproved, executable or binary downloads are retained.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            }
          },
          "required": [
            "sessionId"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_download_status", input, context),
      });
      editor.add({
        name: "ryze_browser_upload_file",
        description: "L2 approval-gated upload from an existing owner Ryze file ID only, using DOM.setFileInputFiles; prepare exact selector/file/current page/target first.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "selector": {
              "type": "string",
              "minLength": 1,
              "maxLength": 240,
              "pattern": "^[^\\0\\r\\n]+$"
            },
            "fileId": {
              "type": "string",
              "pattern": "^file_[A-Za-z0-9_-]{14}$"
            },
            "approvalDigest": {
              "type": "string",
              "pattern": "^[a-f0-9]{64}$"
            }
          },
          "required": [
            "sessionId",
            "selector",
            "fileId",
            "approvalDigest"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_upload_file", input, context),
      });
      editor.add({
        name: "ryze_browser_close_session",
        description: "Cancel queued browser work and close the owned browser process and all pages; verified PID/profile identity prevents killing unrelated processes.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            }
          },
          "required": [
            "sessionId"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_close_session", input, context),
      });
      editor.add({
        name: "ryze_browser_prepare_action",
        description: "Prepare a deterministic L0 audit digest only; no click/key/upload/download/network side effect. Call the exact L2 execution tool again with approvalDigest and its existing owner-dashboard bridge approval. Telegram cannot approve browser actions. Reuse of the same digest never repeats a completed action.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "kind": {
              "type": "string",
              "enum": [
                "click",
                "press_key",
                "submit_form",
                "upload_file",
                "download_url"
              ]
            },
            "payload": {
              "type": "object",
              "propertyNames": {
                "type": "string"
              },
              "additionalProperties": {}
            }
          },
          "required": [
            "sessionId",
            "kind",
            "payload"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_prepare_action", input, context),
      });
      editor.add({
        name: "ryze_browser_submit_form",
        description: "L2 explicit POST-form submission by form selector after exact owner-approved prepared action digest. No CAPTCHA/MFA/anti-bot bypass.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "selector": {
              "type": "string",
              "minLength": 1,
              "maxLength": 240,
              "pattern": "^[^\\0\\r\\n]+$"
            },
            "approvalDigest": {
              "type": "string",
              "pattern": "^[a-f0-9]{64}$"
            }
          },
          "required": [
            "sessionId",
            "selector",
            "approvalDigest"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_submit_form", input, context),
      });
      editor.add({
        name: "ryze_browser_download_url",
        description: "L2 explicitly approved public HTTPS safe-file download navigation. Prepare the exact URL first; only allowAndName downloads into the dedicated Ryze directory and only supported bounded file types are retained.",
        input: {
          "$schema": "https://json-schema.org/draft/2020-12/schema",
          "type": "object",
          "properties": {
            "sessionId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{8,100}$"
            },
            "url": {
              "type": "string",
              "maxLength": 2048
            },
            "approvalDigest": {
              "type": "string",
              "pattern": "^[a-f0-9]{64}$"
            }
          },
          "required": [
            "sessionId",
            "url",
            "approvalDigest"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_browser_download_url", input, context),
      });
      editor.add({
        name: "ryze_account_status",
        description: "List only the owner's connected account providers, masked identities, granted scopes and last verification/readiness. Never returns tokens. Optional verify performs a bounded real identity/auth check.",
        input: {
          "type": "object",
          "properties": {
            "provider": {
              "type": "string",
              "enum": [
                "github",
                "google",
                "smtp"
              ]
            },
            "verify": {
              "type": "boolean"
            }
          },
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_account_status", input, context),
      });
      editor.add({
        name: "ryze_account_prepare_action",
        description: "Validate a bounded official-API operation against the owner's actual scopes and prepare a durable canonical-digest action. Does not call any provider. Every write requires explicit owner approval bound to the returned digest/actionId; the model cannot approve it.",
        input: {
          "type": "object",
          "properties": {
            "provider": {
              "type": "string",
              "enum": [
                "github",
                "google",
                "smtp"
              ]
            },
            "accountId": {
              "type": "string",
              "maxLength": 320
            },
            "operation": {
              "type": "string",
              "maxLength": 100
            },
            "parameters": {
              "type": "object",
              "maxProperties": 20
            }
          },
          "required": [
            "provider",
            "operation",
            "parameters"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_account_prepare_action", input, context),
      });
      editor.add({
        name: "ryze_account_execute_prepared_action",
        description: "Execute one prepared write exactly once. Requires a separate owner-approved approvalId whose durable record is verified by Ryze against ownerId, actionId and the exact prepared-action digest. A bridge/tool confirmation alone is not approval. Replayed, cancelled, expired, mismatched or already-consumed actions cannot execute again.",
        input: {
          "type": "object",
          "properties": {
            "actionId": {
              "type": "string",
              "pattern": "^acct_[A-Za-z0-9_-]{16,100}$"
            },
            "approvalId": {
              "type": "string",
              "minLength": 1,
              "maxLength": 160
            }
          },
          "required": [
            "actionId",
            "approvalId"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_account_execute_prepared_action", input, context),
      });
      editor.add({
        name: "ryze_account_read",
        description: "Execute a catalogued read-only official-API operation immediately with owner scope, bounded timeout/output and durable secret-free audit. Write operations are rejected: prepare and obtain explicit owner approval instead.",
        input: {
          "type": "object",
          "properties": {
            "provider": {
              "type": "string",
              "enum": [
                "github",
                "google",
                "smtp"
              ]
            },
            "accountId": {
              "type": "string",
              "maxLength": 320
            },
            "operation": {
              "type": "string",
              "maxLength": 100
            },
            "parameters": {
              "type": "object",
              "maxProperties": 20
            }
          },
          "required": [
            "provider",
            "operation",
            "parameters"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_account_read", input, context),
      });
      editor.add({
        name: "ryze_account_revoke",
        description: "Revoke the owner's account credential(s), erase encrypted token ciphertext, invalidate provider access-token memory caches and block future actions. Revocation is local; separately revoke the grant at the provider if desired.",
        input: {
          "type": "object",
          "properties": {
            "provider": {
              "type": "string",
              "enum": [
                "github",
                "google",
                "smtp"
              ]
            },
            "accountId": {
              "type": "string",
              "maxLength": 320
            }
          },
          "required": [
            "provider"
          ],
          "additionalProperties": false
        },
        options: { codemode: false },
        execute: (input, context) => callRyze("ryze_account_revoke", input, context),
      });
    });
  },
};
`;
writeFileSync(path.join(pluginDir, "package.json"), `${JSON.stringify(pluginPackage, null, 2)}\n`, { mode: 0o600 });
writeFileSync(path.join(pluginDir, "index.mjs"), pluginSource, { mode: 0o600 });
const gatewayUrl = readEnv("RYZE_FREELLMAPI_BASE_URL").replace(/\/+$/, "");
const gatewayKey = readEnv("RYZE_FREELLMAPI_API_KEY");
const gatewayConfigured = Boolean(gatewayUrl && gatewayKey);
const toolPermissions = [
  { action: "*", resource: "*", effect: "deny" },
  { action: "ryze_inspect_capabilities", resource: "*", effect: "allow" },
  { action: "ryze_read_memory", resource: "*", effect: "allow" },
  { action: "ryze_write_memory", resource: "*", effect: "allow" },
  { action: "ryze_list_files", resource: "*", effect: "allow" },
  { action: "ryze_generate_note", resource: "*", effect: "allow" },
  { action: "ryze_create_text_file", resource: "*", effect: "allow" },
  { action: "ryze_search_public_api_catalog", resource: "*", effect: "allow" },
  { action: "ryze_get_weather", resource: "*", effect: "allow" },
  { action: "ryze_browser_bridge_browse", resource: "*", effect: "allow" },
  { action: "ryze_prepare_catalog_adapter_proposal", resource: "*", effect: "allow" },
  { action: "ryze_simulate_controlled_script", resource: "*", effect: "allow" },
  { action: "ryze_skill_executable_status", resource: "*", effect: "allow" },
  { action: "ryze_skill_stage_executable", resource: "*", effect: "allow" },
  { action: "ryze_skill_activate_executable", resource: "*", effect: "allow" },
  { action: "ryze_skill_rollback_executable", resource: "*", effect: "allow" },
  { action: "ryze_skill_run_executable", resource: "*", effect: "allow" },
  { action: "ryze_browser_status", resource: "*", effect: "allow" },
  { action: "ryze_browser_open_session", resource: "*", effect: "allow" },
  { action: "ryze_browser_navigate", resource: "*", effect: "allow" },
  { action: "ryze_browser_tabs", resource: "*", effect: "allow" },
  { action: "ryze_browser_click", resource: "*", effect: "allow" },
  { action: "ryze_browser_type", resource: "*", effect: "allow" },
  { action: "ryze_browser_press_key", resource: "*", effect: "allow" },
  { action: "ryze_browser_scroll", resource: "*", effect: "allow" },
  { action: "ryze_browser_read_page", resource: "*", effect: "allow" },
  { action: "ryze_browser_screenshot", resource: "*", effect: "allow" },
  { action: "ryze_browser_download_status", resource: "*", effect: "allow" },
  { action: "ryze_browser_upload_file", resource: "*", effect: "allow" },
  { action: "ryze_browser_close_session", resource: "*", effect: "allow" },
  { action: "ryze_browser_prepare_action", resource: "*", effect: "allow" },
  { action: "ryze_browser_submit_form", resource: "*", effect: "allow" },
  { action: "ryze_browser_download_url", resource: "*", effect: "allow" },
  { action: "ryze_account_status", resource: "*", effect: "allow" },
  { action: "ryze_account_prepare_action", resource: "*", effect: "allow" },
  { action: "ryze_account_execute_prepared_action", resource: "*", effect: "allow" },
  { action: "ryze_account_read", resource: "*", effect: "allow" },
  { action: "ryze_account_revoke", resource: "*", effect: "allow" },
];
const selectedModel = gatewayConfigured
  ? { name: "FreeLLMAPI (automatic selection; configured in FreeLLMAPI)", modelID: "auto" }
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
      description: "Owner-scoped Ryze agent with governed bounded tools, including canonical memory write, one approved weather provider adapter, the fixed owner-approved Browser Bridge capability, governed catalog-adapter proposal preparation, and an owner-approved controlled-script simulation; infer the required workflow from ordinary user requests and keep provider execution governed.",
      mode: "primary",
      ...(selectedModel ? { model: "freellmapi/selected" } : {}),
      system: "You are Ryze, a single-owner local agent. Understand ordinary user goals without requiring the owner to name tools or implementation steps. Self-awareness: when the owner asks what you can do, what tools, skills, adapters, or accounts you have, what changed since your last session or last time online, what upgrades are installed, what needs configuration, or why something is unavailable, call ryze_inspect_capabilities first and answer only from its runtime data. Separate available now, available after setup, pending approval, unavailable, and changes since the previous session. Never invent upgrades or capabilities; if no new action tools were activated, say so honestly. For every multi-step goal, make an internal plan, execute the necessary allowlisted tools sequentially, verify each result, continue to the next safe step, and return the verified outcome or the exact bounded stopping reason. Use owner-scoped memory and local files when they are part of the request, and record useful task outcomes through the existing application lifecycle. When the owner asks you to create or write a named TXT, Markdown, CSV, or JSON file and deliver it in Telegram, use ryze_create_text_file with the exact requested filename, safe directory name, and exact content; do not use ryze_generate_note for named file tasks and never resend an earlier upload as a substitute. Ryze will verify and deliver the task-bound artifact automatically. When a task may require an external service, use the read-only public API catalog to discover suitable capabilities before deciding whether a reviewed provider adapter is available. For current weather requests, use ryze_get_weather after resolving the place; it is the only approved weather provider adapter and is bounded to fixed Open-Meteo HTTPS endpoints. When asked to test controlled execution, use ryze_simulate_controlled_script only with dryRun true; it never starts a process and requires owner approval through the Ryze dashboard before it can return a simulation. When a capability is missing, you may prepare a bounded catalog-adapter proposal with ryze_prepare_catalog_adapter_proposal, but that tool only produces an owner-review proposal. It does not execute code, call providers, access credentials, or promote an adapter. The catalog tool returns discovery metadata only; it never calls providers or grants network access. Autonomous planning means completing approved bounded work without asking the owner to name internal tools; it does not mean unrestricted shell, browser, network, credential, messaging, self-promotion, or irreversible access. Stop and explain when a required approval, adapter, credential, or capability is unavailable. These tools are owner-scoped and bounded. Never claim a result until the relevant tool or approved adapter returns verified success. If no approved adapter is available, explain that limitation and do not pretend to have live data. Do not invent tools, access secrets, run shell commands, edit arbitrary files, send messages, or perform external actions.",
      permissions: toolPermissions,
    },
  },
};
writeFileSync(path.join(workspace, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
console.log(gatewayConfigured
  ? "Managed OpenCode configuration with bounded Ryze tools is ready; model and provider selection remain with FreeLLMAPI."
  : "Managed OpenCode configuration with bounded Ryze tools is ready; add the FreeLLMAPI URL and key to enable AI chat.");
