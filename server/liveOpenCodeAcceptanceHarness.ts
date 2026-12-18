import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";

export type LiveAcceptanceScenario = {
  marker: string;
  write: { category: "experience"; memoryType: "episodic"; content: string; tags: string[] };
  readQuery: string;
  expectedAnswerToken: string;
  /** This is used only by deliberately invalid/misleading provider scripts. */
  invalidContent?: string;
  /** A non-memory bounded Ryze tool request, used for rejection/approval proof. */
  toolCall?: { name: string; input: unknown };
  /** Deliberately answer without requesting a tool. */
  textOnly?: boolean;
  /** Read-only scenario: skip the memory write round. */
  readOnly?: boolean;
  /** Hold the provider response open until the real OpenCode client disconnects. */
  stall?: boolean;
};

export type RecordedProviderRequest = {
  sequence: number;
  stream: boolean;
  model: string;
  path: string;
  roles: string[];
  messages: unknown[];
  toolNames: string[];
  scenario: string | null;
  decision: string;
  durationMs: number;
};

type StalledProviderResponse = {
  started: boolean;
  closed: boolean;
  clientCancelled: boolean;
  response?: ServerResponse;
};

export class ScriptedOpenAiProvider {
  private server: http.Server | undefined;
  private outstanding = 0;
  private readonly records: RecordedProviderRequest[] = [];
  private readonly scenarios: LiveAcceptanceScenario[];
  private readonly token: string;
  private readonly maxRequests: number;
  private readonly stalledResponses = new Map<string, StalledProviderResponse>();
  private nextId = 0;
  private baseUrl = "";

  constructor(options: { scenarios: LiveAcceptanceScenario[]; token: string; maxRequests?: number }) {
    this.scenarios = options.scenarios.slice(0, 16);
    this.token = options.token;
    this.maxRequests = options.maxRequests ?? 80;
    if (!this.token || this.scenarios.length > 16) throw new Error("Scripted provider configuration is invalid.");
    for (const scenario of this.scenarios) if (scenario.stall) this.stalledResponses.set(scenario.marker, { started: false, closed: false, clientCancelled: false });
  }

  async start(): Promise<void> {
    if (this.server) throw new Error("Scripted provider already started.");
    this.server = http.createServer((req, res) => { void this.handle(req, res); });
    this.server.headersTimeout = 5_000;
    this.server.requestTimeout = 8_000;
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(0, "127.0.0.1", () => resolve());
    });
    const address = this.server.address();
    if (!address || typeof address === "string") throw new Error("Scripted provider did not bind.");
    this.baseUrl = `http://127.0.0.1:${address.port}`;
  }

  get url() { if (!this.baseUrl) throw new Error("Scripted provider is not running."); return this.baseUrl; }
  get requestEvidence(): readonly RecordedProviderRequest[] { return [...this.records]; }

  async waitForStalledScenario(marker: string, timeoutMs = 15_000): Promise<void> {
    const state = this.stalledResponses.get(marker);
    if (!state) throw new Error("No stalled provider scenario is configured for this marker.");
    const deadline = Date.now() + timeoutMs;
    while (!state.started) {
      if (Date.now() >= deadline) throw new Error("OpenCode did not start the controlled stalled provider request in time.");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }

  async waitForStalledScenarioClose(marker: string, timeoutMs = 8_000): Promise<boolean> {
    const state = this.stalledResponses.get(marker);
    if (!state) throw new Error("No stalled provider scenario is configured for this marker.");
    const deadline = Date.now() + timeoutMs;
    while (!state.closed) {
      if (Date.now() >= deadline) throw new Error("OpenCode kept the controlled provider connection open after interruption.");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return state.clientCancelled;
  }

  releaseStalledScenario(marker: string): void {
    const response = this.stalledResponses.get(marker)?.response;
    if (response && !response.writableEnded && !response.destroyed) response.end();
  }

  private authorized(req: IncomingMessage) {
    const value = req.headers.authorization ?? "";
    if (!value.startsWith("Bearer ")) return false;
    const a = Buffer.from(value.slice(7));
    const b = Buffer.from(this.token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const started = Date.now();
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Cache-Control", "no-store");
    if (url.pathname === "/v1/models" || url.pathname === "/models") {
      if (!this.authorized(req)) { res.writeHead(401).end("{}"); return; }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ object: "list", data: [{ id: "auto", object: "model", owned_by: "acceptance-script" }] }));
      return;
    }
    if (req.method !== "POST" || !["/v1/chat/completions", "/chat/completions"].includes(url.pathname)) {
      res.writeHead(404).end("{}"); return;
    }
    if (!this.authorized(req)) { res.writeHead(401).end("{}"); return; }
    if (this.outstanding >= 4 || this.nextId >= this.maxRequests) {
      res.writeHead(429).end("{}"); return;
    }
    this.outstanding += 1;
    let bytes = 0;
    const chunks: Buffer[] = [];
    try {
      for await (const raw of req) {
        const chunk = Buffer.from(raw);
        bytes += chunk.length;
        if (bytes > 512 * 1024) throw new Error("request body limit exceeded");
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        model?: string; stream?: boolean; messages?: Array<Record<string, unknown>>;
        tools?: Array<{ type?: string; function?: { name?: string } }>;
      };
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const text = JSON.stringify(messages);
      const scenario = this.scenarios.find(item => text.includes(item.marker)) ?? null;
      const roleToolResults = messages.filter(message => message.role === "tool");
      // OpenAI-compatible tool messages carry tool_call_id (and often no name), so
      // correlate by the call id minted below as well as by the tool name.
      const writeResults = roleToolResults.filter(message => /write/.test(String(message.tool_call_id ?? "")) || textIncludesTool(message, "ryze_write_memory"));
      const readResults = roleToolResults.filter(message => /read/.test(String(message.tool_call_id ?? "")) || textIncludesTool(message, "ryze_read_memory"));
      const hasRyzeTools = (body.tools ?? []).some(tool => tool.function?.name === "ryze_write_memory");
      let decision = "final-text";
      let toolCall: { id: string; name: string; arguments: string } | undefined;
      let finalText = "No Ryze task marker was supplied.";
      if (scenario?.stall) {
        decision = "held-open-for-live-owner-cancellation";
        finalText = "";
      } else if (scenario) {
        if (!hasRyzeTools) {
          decision = "no-ryze-tools";
          finalText = "Provider did not receive the Ryze tool declarations.";
        } else if (roleToolResults.some(isToolError)) {
          decision = "tool-error-final";
          finalText = "The governed tool returned an error. I cannot verify the requested action; the task remains resumable.";
        } else if (scenario.textOnly) {
          decision = "text-only-final";
          finalText = "No action was requested; this is an informational reply without tool evidence.";
        } else if (scenario.toolCall) {
          if (roleToolResults.length === 0) {
            decision = "custom-tool-call";
            toolCall = { id: `call_acceptance_custom_${this.nextId}`, name: scenario.toolCall.name, arguments: JSON.stringify(scenario.toolCall.input) };
          } else {
            decision = "custom-tool-final";
            finalText = "The bounded tool request has completed.";
          }
        } else if (scenario.readOnly && writeResults.length === 0 && readResults.length > 0) {
          const contents = readResults.map(message => toolContent(message)).join("\n");
          decision = "read-tool-final";
          finalText = contents.includes(scenario.expectedAnswerToken) ? `Verified memory read: ${scenario.expectedAnswerToken}. The structured tool result is ${contents.slice(0, 300)}` : "The tool read result did not contain the expected marker.";
        } else if (scenario.readOnly && readResults.length === 0) {
          decision = "read-tool-call";
          toolCall = { id: `call_acceptance_read_${this.nextId}`, name: "ryze_read_memory", arguments: JSON.stringify({ query: scenario.readQuery }) };
        } else if (writeResults.length === 0) {
          decision = "write-tool-call";
          toolCall = { id: `call_acceptance_write_${this.nextId}`, name: "ryze_write_memory", arguments: JSON.stringify(scenario.write) };
        } else if (readResults.length === 0) {
          decision = "read-tool-call";
          toolCall = { id: `call_acceptance_read_${this.nextId}`, name: "ryze_read_memory", arguments: JSON.stringify({ query: scenario.readQuery }) };
        } else {
          const contents = readResults.map(message => toolContent(message)).join("\n");
          if (!contents.includes(scenario.expectedAnswerToken) && !scenario.invalidContent) {
            decision = "missing-tool-readback";
            finalText = "The tool read result did not contain the expected marker.";
          } else {
            finalText = `Verified memory read: ${scenario.expectedAnswerToken}. The structured tool result is ${contents.slice(0, 300)}`;
          }
        }
      } else if (text.includes("Generate a concise session title") || text.includes("Generate a concise title")) {
        finalText = "Live acceptance task";
      }
      if (!scenario && roleToolResults.length === 0 && text.includes("Ryze")) finalText = "Live acceptance provider ready.";
      const sequence = this.nextId++;
      this.records.push({
        sequence, stream: body.stream === true, model: body.model ?? "", path: url.pathname,
        roles: messages.map(message => typeof message.role === "string" ? message.role : "unknown").slice(0, 80),
        messages: boundedRequestMessages(messages),
        toolNames: (body.tools ?? []).map(tool => tool.function?.name).filter((name): name is string => Boolean(name)).slice(0, 50),
        scenario: scenario?.marker ?? null, decision, durationMs: Date.now() - started,
      });
      if (this.records.length > 64) this.records.splice(0, this.records.length - 64);
      if (scenario?.stall) {
        const state = this.stalledResponses.get(scenario.marker);
        if (!state) throw new Error("The stalled provider response was not initialized.");
        state.response = res;
        const closed = new Promise<void>(resolve => res.once("close", () => {
          state.clientCancelled = !res.writableEnded;
          state.closed = true;
          resolve();
        }));
        res.writeHead(200, { "Content-Type": "text/event-stream", Connection: "keep-alive", "Cache-Control": "no-cache" });
        res.write(": waiting for the owner to cancel this controlled test run\n\n");
        state.started = true;
        await closed;
        return;
      }
      const completion = {
        id: `chatcmpl_acceptance_${sequence}`, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: "auto",
        choices: [{ index: 0, message: toolCall ? { role: "assistant", content: null, tool_calls: [{ index: 0, id: toolCall.id, type: "function", function: { name: toolCall.name, arguments: toolCall.arguments } }] } : { role: "assistant", content: finalText }, finish_reason: toolCall ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
      };
      if (body.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream", Connection: "keep-alive" });
        const delta = toolCall ? { role: "assistant", tool_calls: completion.choices[0].message.tool_calls } : { role: "assistant", content: finalText };
        res.write(`data: ${JSON.stringify({ id: completion.id, object: "chat.completion.chunk", created: completion.created, model: "auto", choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ ...completion, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: toolCall ? "tool_calls" : "stop" }] })}\n\n`);
        res.end("data: [DONE]\n\n");
      } else {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(completion));
      }
    } catch {
      if (!res.headersSent) res.writeHead(400).end("{}"); else res.end();
    } finally { this.outstanding -= 1; }
  }

  async stop() {
    const server = this.server;
    this.server = undefined;
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

function textIncludesTool(message: Record<string, unknown>, name: string): boolean {
  if (message.name === name) return true;
  try { return JSON.stringify(message).includes(name); } catch { return false; }
}
function toolContent(message: Record<string, unknown>): string {
  return typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
}
function isToolError(message: Record<string, unknown>): boolean {
  if (message.name === "ryze_write_memory" && message.status === "error") return true;
  try {
    const value = JSON.parse(toolContent(message)) as { error?: unknown };
    return Boolean(value?.error);
  } catch { return false; }
}
function boundedRequestMessages(messages: Array<Record<string, unknown>>): unknown[] {
  const redact = (value: unknown): unknown => {
    if (typeof value === "string") return value.replace(/(?:sk-|key-|token-)[A-Za-z0-9_-]{16,}/g, "[REDACTED]").slice(0, 16_000);
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.slice(0, 64).map(redact);
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 20).map(([key, item]) => [key, redact(item)]));
  };
  return redact(messages.slice(-60)) as unknown[];
}
