import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./_core/env", () => ({
  ENV: {
    localMode: true,
    openCodeBaseUrl: "http://127.0.0.1:4096",
    openCodeServerUsername: "opencode",
    openCodeServerPassword: "test-password",
    freeLlmApiBaseUrl: "https://gateway.example/v1",
    freeLlmApiKey: "gateway-test-key",
    freeLlmApiModel: "test-model",
  },
}));

import { createOpenCodeConversation, getBrowserUseMcpStatus, getIntegrationStatus, interruptOpenCodeSession, OPEN_CODE_NO_PROGRESS_TIMEOUT_MS, OpenCodeCancellationError, OpenCodeError, OpenCodeModelError, OpenCodeNoProgressError, parseBrowserUseMcpStatus, sendOpenCodePrompt, sendOpenCodePromptDetailed } from "./openCode";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

function advanceClockOnPoll(incrementMs: number) {
  let now = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => {
    now += incrementMs;
    callback();
    return 0;
  }) as typeof setTimeout);
  return () => now;
}

describe("Browser Use MCP status", () => {
  it.each(["connected", "pending", "disabled", "failed", "needs_auth"] as const)("parses the active %s state", status => {
    expect(parseBrowserUseMcpStatus({ data: { browser_use: { status } } })).toBe(status);
  });

  it("does not infer a connection when OpenCode does not report the server", () => {
    expect(parseBrowserUseMcpStatus({})).toBe("not_reported");
    expect(parseBrowserUseMcpStatus({ data: [{ name: "other-server", status: "connected" }] })).toBe("not_reported");
  });

  it("queries OpenCode's authenticated MCP registry and returns only the fixed status", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe("http://127.0.0.1:4096/api/mcp");
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Basic ${Buffer.from("opencode:test-password").toString("base64")}`);
      return jsonResponse({ data: { browser_use: { status: "connected", error: "private executable path" } } });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(getBrowserUseMcpStatus()).resolves.toBe("connected");
  });
});

describe("OpenCode chat adapter", () => {
  it("probes the local OpenCode service and the configured gateway without returning credentials", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/api/info")) return jsonResponse({ version: "test" });
      if (url.endsWith("/models")) return jsonResponse({ data: [{ id: "auto" }] });
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const status = await getIntegrationStatus();
    expect(status).toEqual({ localMode: true, openCode: "connected", freeLlmApi: "connected", chatReady: true });
    const gatewayRequest = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/models"))?.[1];
    expect(new Headers(gatewayRequest?.headers).get("Authorization")).toBe("Bearer gateway-test-key");
    expect(JSON.stringify(status)).not.toContain("gateway-test-key");
  });

  it("creates a Ryze session with the OpenCode API's providerID/id model reference", async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        agent: "ryze-agent",
        model: { providerID: "freellmapi", id: "selected" },
      });
      return jsonResponse({ data: { id: "ses_1234567890" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(createOpenCodeConversation("A test session")).resolves.toBe("ses_1234567890");
  });

  it("sends prompt text and extracts only assistant text content from the OpenCode message list", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => {
      callback();
      return 0;
    }) as typeof setTimeout);
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/prompt")) {
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toMatchObject({ text: "Hello Ryze", resume: true });
        return jsonResponse({ data: { id: "message-user" } });
      }
      if (url.includes("/message?")) {
        return jsonResponse({ data: [{
          id: "message-assistant",
          type: "assistant",
          time: { created: Date.now(), completed: Date.now() },
          finish: "stop",
          content: [
            { type: "reasoning", text: "private reasoning is not shown" },
            { type: "text", text: "Hello from FreeLLMAPI." },
          ],
        }], cursor: { previous: null, next: null } });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendOpenCodePrompt("ses_1234567890", "Hello Ryze")).resolves.toBe("Hello from FreeLLMAPI.");
  });

  it("accepts a reply arriving after two minutes when the model has not stalled", async () => {
    const currentTime = advanceClockOnPoll(60_000);
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        polls += 1;
        if (polls < 4) return jsonResponse({ data: [] });
        return jsonResponse({ data: [{ id: "message-late", type: "assistant", time: { created: currentTime(), completed: currentTime() }, finish: "stop", content: [{ type: "text", text: "The delayed reply arrived." }] }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));

    await expect(sendOpenCodePrompt("ses_1234567890", "slow but valid request")).resolves.toBe("The delayed reply arrived.");
    expect(polls).toBe(4);
    expect(currentTime() - 1_800_000_000_000).toBeGreaterThan(120_000);
  });

  it("keeps waiting beyond ten minutes when assistant progress continues", async () => {
    const currentTime = advanceClockOnPoll(6 * 60_000);
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        polls += 1;
        const created = 1_800_000_000_000;
        if (polls < 3) return jsonResponse({ data: [{ id: "message-progress", type: "assistant", time: { created }, content: [{ type: "reasoning", text: `Working through step ${polls}.` }] }] });
        return jsonResponse({ data: [{ id: "message-progress", type: "assistant", time: { created, completed: currentTime() }, finish: "stop", content: [{ type: "text", text: "Completed after sustained progress." }] }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));

    await expect(sendOpenCodePrompt("ses_1234567890", "long request with progress")).resolves.toBe("Completed after sustained progress.");
    expect(currentTime() - 1_800_000_000_000).toBeGreaterThan(OPEN_CODE_NO_PROGRESS_TIMEOUT_MS);
    expect(polls).toBe(3);
  });

  it("treats changing top-level tool output as progress during a long request", async () => {
    const currentTime = advanceClockOnPoll(6 * 60_000);
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        polls += 1;
        if (polls < 3) return jsonResponse({ data: [{ id: "tool-progress", type: "tool", time: { created: 1_800_000_000_000 }, tool: "slow_tool", callID: "call-slow-1", state: { status: "running", output: { completedItems: polls } } }] });
        return jsonResponse({ data: [{ id: "message-final", type: "assistant", time: { created: 1_800_000_000_000, completed: currentTime() }, finish: "stop", content: [{ type: "text", text: "Tool work completed." }] }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));

    await expect(sendOpenCodePrompt("ses_1234567890", "long tool task")).resolves.toBe("Tool work completed.");
    expect(currentTime() - 1_800_000_000_000).toBeGreaterThan(OPEN_CODE_NO_PROGRESS_TIMEOUT_MS);
    expect(polls).toBe(3);
  });

  it("reports a possible stall only after ten minutes without assistant or tool progress", async () => {
    const currentTime = advanceClockOnPoll(2 * 60_000);
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        polls += 1;
        return jsonResponse({ data: [] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));

    const response = sendOpenCodePrompt("ses_1234567890", "stalled request");
    await expect(response).rejects.toBeInstanceOf(OpenCodeNoProgressError);
    await expect(response).rejects.toThrow(/no assistant or tool-message progress for 10 minutes.*may be stalled.*not confirmed stopped.*Inspect it before retrying/i);
    expect(currentTime() - 1_800_000_000_000).toBeGreaterThanOrEqual(OPEN_CODE_NO_PROGRESS_TIMEOUT_MS);
    expect(polls).toBeGreaterThanOrEqual(5);
  });

  it("accepts the current OpenCode nested info/parts message shape", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => {
      callback();
      return 0;
    }) as typeof setTimeout);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        const now = Date.now();
        return jsonResponse({ data: [{
          info: {
            id: "message-assistant",
            role: "assistant",
            time: { created: now, completed: now },
            finish: "stop",
          },
          parts: [
            { type: "reasoning", text: "private reasoning is not shown" },
            { type: "text", text: "Nested OpenCode reply." },
          ],
        }], cursor: { previous: null, next: null } });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendOpenCodePrompt("ses_1234567890", "Nested shape test")).resolves.toBe("Nested OpenCode reply.");
  });

  it("does not return the preamble from an intermediate tool-call turn", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    let polls = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        polls += 1;
        const now = Date.now();
        if (polls === 1) return jsonResponse({ data: [{
          info: { id: "message-intermediate", role: "assistant", time: { created: now, completed: now }, finish: "tool-calls" },
          parts: [
            { type: "text", text: "Let me check what I actually have access to." },
            { type: "tool-call", name: "ryze_inspect_capabilities", callID: "call-capability-1", input: {} },
          ],
        }] });
        return jsonResponse({ data: [{
          info: { id: "message-final", role: "assistant", time: { created: now, completed: now }, finish: "stop" },
          parts: [{ type: "text", text: "Here is the verified capability report." }],
        }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendOpenCodePrompt("ses_1234567890", "What can you do?")).resolves.toBe("Here is the verified capability report.");
    expect(polls).toBe(2);
  });

  it("extracts bounded call and verified result evidence from nested tool parts", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        const now = Date.now();
        return jsonResponse({ data: [{
          info: { id: "message-assistant", role: "assistant", time: { created: now, completed: now }, finish: "stop" },
          parts: [
            { type: "tool-call", name: "ryze_get_weather", callID: "call-weather-1", input: { city: "Kuala Lumpur", units: "metric" } },
            { type: "tool", tool: "ryze_get_weather", callID: "call-weather-1", state: { status: "completed", output: { temperature: 31, source: "open-meteo", api_key: "owner-private-token" } } },
            { type: "text", text: "The weather is 31°C." },
          ],
        }], cursor: { previous: null, next: null } });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendOpenCodePromptDetailed("ses_1234567890", "weather evidence test");
    expect(result).toMatchObject({
      text: "The weather is 31°C.",
      toolEvidence: [
        { kind: "call", callId: "call-weather-1", name: "ryze_get_weather", verifiedResult: false, inputKeys: ["city", "units"] },
        { kind: "result", callId: "call-weather-1", name: "ryze_get_weather", status: "completed", verifiedResult: true, resultKeys: ["api_key", "source", "temperature"], resultPreview: expect.stringContaining("[redacted]") },
    ],
    });
    expect(JSON.stringify(result.toolEvidence)).not.toContain("owner-private-token");
  });

  it("preserves complete validated contracts above the legacy prompt limit and fails closed above 32,000 characters", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    let dispatchedText = "";
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/prompt")) {
        dispatchedText = JSON.parse(String(init?.body)).text;
        return jsonResponse({ data: { id: "message-user" } });
      }
      if (url.includes("/message?")) return jsonResponse({ data: [{ type: "assistant", time: { created: Date.now(), completed: Date.now() }, finish: "stop", content: [{ type: "text", text: "accepted" }] }] });
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const prompt = `contract:${"x".repeat(5_990)}`;
    await expect(sendOpenCodePromptDetailed("ses_1234567890", prompt)).resolves.toMatchObject({ text: "accepted" });
    expect(dispatchedText).toBe(prompt);
    const priorCalls = fetchMock.mock.calls.length;
    await expect(sendOpenCodePromptDetailed("ses_1234567890", "x".repeat(32_001))).rejects.toThrow("no request was dispatched");
    expect(fetchMock).toHaveBeenCalledTimes(priorCalls);
  });

  it("captures a tool result returned as a separate message entry", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        const now = Date.now();
        return jsonResponse({ data: [
          { type: "tool", time: { created: now }, tool: "ryze_read_memory", callID: "call-memory-1", state: { status: "completed", output: { entries: [] } } },
          { type: "assistant", time: { created: now, completed: now }, finish: "stop", content: [{ type: "text", text: "Memory was checked." }] },
        ] });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendOpenCodePromptDetailed("ses_1234567890", "separate result test")).resolves.toMatchObject({
      text: "Memory was checked.",
      toolEvidence: [{ name: "ryze_read_memory", callId: "call-memory-1", kind: "result", verifiedResult: true }],
    });
    expect(String(fetchMock.mock.calls.find(([input]) => String(input).includes("/message?"))?.[0])).not.toContain("type=assistant");
  });

  it("does not mark a completed tool state without output as verified", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        const now = Date.now();
        return jsonResponse({ data: [{ type: "assistant", time: { created: now, completed: now }, finish: "stop", content: [
          { type: "tool", name: "ryze_read_memory", callID: "call-empty-1", state: { status: "completed" } },
          { type: "text", text: "The tool returned no verifiable payload." },
        ] }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));
    await expect(sendOpenCodePromptDetailed("ses_1234567890", "empty result test")).resolves.toMatchObject({
      toolEvidence: [{ kind: "result", verifiedResult: false }],
    });
  });

  it("keeps partial tool evidence and redacts raw provider details on model failure", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        const now = Date.now();
        return jsonResponse({ data: [
          { type: "assistant", time: { created: now }, content: [{ type: "tool-call", name: "ryze_write_memory", callID: "call-memory-before-error", input: { text: "private note" } }] },
          { type: "tool", time: { created: now }, tool: "ryze_write_memory", callID: "call-memory-before-error", state: { status: "completed", output: { saved: true } } },
          { type: "assistant", time: { created: now, completed: now }, finish: "error", error: { message: "Invalid API key DO_NOT_LEAK_PROVIDER_DETAIL" } },
        ] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));

    let captured: unknown;
    try { await sendOpenCodePromptDetailed("ses_1234567890", "provider failure after action"); }
    catch (error) { captured = error; }
    expect(captured).toBeInstanceOf(OpenCodeModelError);
    expect(captured).toMatchObject({
      failureCategory: "provider_authentication",
      toolEvidence: [
        { kind: "call", name: "ryze_write_memory", callId: "call-memory-before-error" },
        { kind: "result", name: "ryze_write_memory", callId: "call-memory-before-error", verifiedResult: true },
      ],
    });
    expect((captured as Error).message).toContain("provider authentication failure");
    expect((captured as Error).message).not.toContain("DO_NOT_LEAK_PROVIDER_DETAIL");
  });

  it("does not misattribute prior-session tool history to a new provider failure", async () => {
    const now = advanceClockOnPoll(0);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user-current" } });
      if (url.includes("/message?")) {
        return jsonResponse({ data: [
          { type: "tool", time: { created: now() - 60_000 }, tool: "ryze_account_status", callID: "old-call-1", state: { status: "completed", output: { connected: true } } },
          { type: "assistant", time: { created: now(), completed: now() }, finish: "error", error: { message: "gateway model failure" } },
        ] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));

    await expect(sendOpenCodePromptDetailed("ses_1234567890", "morning ryze")).rejects.toMatchObject({
      failureCategory: "provider_error",
      toolEvidence: [],
    });
  });

  it.each([
    ["completed", true],
    ["success", true],
    ["running", false],
    ["cancelled", false],
    ["blocked", false],
    ["denied", false],
    ["error", false],
    [undefined, false],
  ] as const)("accepts only explicit terminal-success tool status %s", async (status, verifiedResult) => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        const now = Date.now();
        return jsonResponse({ data: [{ type: "assistant", time: { created: now, completed: now }, finish: "stop", content: [
          { type: "tool", name: "ryze_read_memory", callID: "call-status-1", state: { ...(status ? { status } : {}), output: { entries: [] } } },
          { type: "text", text: "The tool status was inspected." },
        ] }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }));
    await expect(sendOpenCodePromptDetailed("ses_1234567890", "tool status test")).resolves.toMatchObject({
      toolEvidence: [{ kind: "result", status: status ?? null, verifiedResult }],
    });
  });

  it("recovers from a transient polling failure and accepts second-based timestamps", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    let polls = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) {
        polls += 1;
        if (polls === 1) throw new Error("temporary local socket reset");
        const now = Math.floor(Date.now() / 1000);
        return jsonResponse([{ info: { role: "assistant", time: { created: now, completed: now }, finish: "stop" }, parts: [{ type: "text", text: "Recovered reply." }] }]);
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendOpenCodePrompt("ses_1234567890", "transient poll test")).resolves.toBe("Recovered reply.");
    expect(polls).toBe(2);
  });

  it("does not expose gateway or OpenCode secrets in a failed prompt error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "private upstream error" }, 500)));
    await expect(sendOpenCodePrompt("ses_1234567890", "Hello Ryze")).rejects.toMatchObject({
      name: "OpenCodeError",
      message: expect.not.stringContaining("private upstream error"),
    } satisfies Partial<OpenCodeError>);
  });

  it("converts a provider timeout into a sanitized OpenCode error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("UND_ERR_CONNECT_TIMEOUT private-key"); }));
    await expect(sendOpenCodePrompt("ses_1234567890", "timeout test")).rejects.toMatchObject({
      name: "OpenCodeError",
      message: expect.not.stringContaining("private-key"),
    });
  });

  it("does not retry or expose a provider rate-limit response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { message: "private quota details" } }, 429)));
    await expect(sendOpenCodePrompt("ses_1234567890", "rate limit test")).rejects.toMatchObject({
      name: "OpenCodeError",
      message: expect.not.stringContaining("private quota details"),
    });
  });

  it("rejects a model refusal or failed outcome without returning hidden details", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) return jsonResponse({ data: [{ type: "assistant", time: { created: Date.now(), completed: Date.now() }, outcome: "failed", error: { message: "private refusal" } }] });
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendOpenCodePrompt("ses_1234567890", "refuse test")).rejects.toBeInstanceOf(OpenCodeModelError);
    await expect(sendOpenCodePrompt("ses_1234567890", "refuse test")).rejects.toThrow("model/provider error");
  });

  it("rejects malformed provider message data", async () => {
    vi.stubGlobal("setTimeout", ((callback: (...args: unknown[]) => void) => { callback(); return 0; }) as typeof setTimeout);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/prompt")) return jsonResponse({ data: { id: "message-user" } });
      if (url.includes("/message?")) return jsonResponse({ data: [{ type: "assistant", time: { created: Date.now(), completed: Date.now() }, finish: "stop", content: [{ type: "image", text: "not a user-visible answer" }] }] });
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendOpenCodePrompt("ses_1234567890", "malformed test")).rejects.toThrow("without a text reply");
  });

  it("interrupts only the selected OpenCode V2 session and reports the server acknowledgement", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe("http://127.0.0.1:4096/api/session/ses_1234567890/interrupt");
      expect(init?.method).toBe("POST");
      expect(init?.body).toBeUndefined();
      return jsonResponse({ data: { interrupted: true } });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(interruptOpenCodeSession("ses_1234567890")).resolves.toEqual({ interrupted: true });
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(`Basic ${Buffer.from("opencode:test-password").toString("base64")}`);
  });

  it("cancels an in-flight poll delay promptly and does not poll or emit a model answer", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => jsonResponse({ data: { id: "message-user" } }));
    vi.stubGlobal("fetch", fetchMock);
    const abortTimer = setTimeout(() => controller.abort(), 20);

    try {
      await expect(sendOpenCodePromptDetailed("ses_1234567890", "cancel while polling", { signal: controller.signal }))
        .rejects.toBeInstanceOf(OpenCodeCancellationError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      clearTimeout(abortTimer);
    }
  });
});
