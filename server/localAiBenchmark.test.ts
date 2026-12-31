import { describe, expect, it, vi } from "vitest";
import {
  evaluateLocalAiBenchmarkTask,
  LOCAL_AI_BENCHMARK_TASK_IDS,
  LocalAiBenchmarkError,
  readBoundedOpenAiSse,
  runLocalAiBenchmark,
  type LocalAiBenchmarkTaskId,
  type LocalAiHostResourceSample,
} from "./localAiBenchmark";

const baseUrl = "http://127.0.0.1:5001/v1";
const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const textEvent = (text: string, extra: Record<string, unknown> = {}) => event({ choices: [{ delta: { content: text } }], ...extra });

function sseResponse(events: string[], status = 200, contentType = "text/event-stream") {
  const body = `${events.join("")}data: [DONE]\n\n`;
  return new Response(body, { status, headers: { "content-type": contentType } });
}

function chunkedResponse(chunks: string[], contentType = "text/event-stream") {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": contentType } });
}

function usageEvent(completionTokens = 20) {
  return event({ choices: [], usage: { prompt_tokens: 8, completion_tokens: completionTokens, total_tokens: completionTokens + 8 }, model: "runtime-q4", system_fingerprint: "build-abc" });
}

function fixedSampleFactory() {
  let index = 0;
  return (): LocalAiHostResourceSample => {
    index++;
    return { availableMemoryBytes: 5_000 - index * 100, totalMemoryBytes: 10_000, cpuIdleTicks: 500 + index * 5, cpuTotalTicks: 1_000 + index * 10 };
  };
}

function fakeDeps(fetcher: typeof fetch, extra: { now?: () => number; sampleResources?: (() => LocalAiHostResourceSample | null) | null } = {}) {
  return { fetcher, testOnly: true as const, sampleResources: null, ...extra };
}

function passingFetcherForTask(expected: string, options: { usage?: boolean; before?: (init?: RequestInit) => void } = {}) {
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    options.before?.(init);
    const messages = JSON.parse(String(init?.body)).messages as Array<{ role: string; content: string }>;
    expect(messages[1].content).toContain(expected);
    return sseResponse([textEvent(expected), ...(options.usage ? [usageEvent()] : [])]);
  }) as typeof fetch;
}

describe("local AI benchmark SSE reader", () => {
  it("parses split UTF-8/SSE boundaries, CRLF, multiple data lines, usage, and metadata", async () => {
    const full = `data: {"choices":[{"delta":{"content":"héllo"}}],\r\n` + `data: "model":"kobold-q4"}\r\n\r\n` +
      `data: ${JSON.stringify({ choices: [], usage: { completion_tokens: 4, prompt_tokens: 6, total_tokens: 10 } })}\n\n`;
    const bytes = new TextEncoder().encode(full);
    const chunks = Array.from(bytes, byte => String.fromCharCode(byte));
    const response = new Response(new ReadableStream<Uint8Array>({
      start(controller) { for (const char of chunks) controller.enqueue(Uint8Array.of(char.charCodeAt(0))); controller.close(); },
    }), { headers: { "content-type": "text/event-stream" } });
    const result = await readBoundedOpenAiSse(response);
    expect(result.output).toBe("héllo");
    expect(result.usage).toEqual({ promptTokens: 6, completionTokens: 4, totalTokens: 10 });
    expect(result.modelId).toBe("kobold-q4");
  });

  it("rejects malformed JSON, invalid UTF-8, missing bodies, and oversized declared or streamed responses", async () => {
    await expect(readBoundedOpenAiSse(new Response("data: {bad}\n\n", { headers: { "content-type": "text/event-stream" } })))
      .rejects.toMatchObject({ failureClass: "invalid_response" });
    const invalidUtf8 = new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(Uint8Array.of(0xff)); controller.close(); } }), { headers: { "content-type": "text/event-stream" } });
    await expect(readBoundedOpenAiSse(invalidUtf8)).rejects.toMatchObject({ failureClass: "invalid_response" });
    await expect(readBoundedOpenAiSse(new Response(null))).rejects.toMatchObject({ failureClass: "invalid_response" });
    await expect(readBoundedOpenAiSse(new Response("x", { headers: { "content-length": "100" } }), { maxResponseBytes: 20 }))
      .rejects.toMatchObject({ failureClass: "response_too_large" });
    const overStreamCap = chunkedResponse([textEvent("x")]);
    await expect(readBoundedOpenAiSse(overStreamCap, { maxResponseBytes: 5 })).rejects.toMatchObject({ failureClass: "response_too_large" });
  });

  it("caps individual SSE lines/events and generated characters", async () => {
    await expect(readBoundedOpenAiSse(chunkedResponse([`data: ${"x".repeat(40)}\n\n`]), { maxEventChars: 24 }))
      .rejects.toMatchObject({ failureClass: "response_too_large" });
    await expect(readBoundedOpenAiSse(sseResponse([textEvent("long output")]), { maxOutputChars: 4 }))
      .rejects.toMatchObject({ failureClass: "output_limit" });
    await expect(readBoundedOpenAiSse(sseResponse([event({ choices: [{ delta: { role: "assistant" } }] })])))
      .rejects.toMatchObject({ failureClass: "empty_output" });
  });

  it("rejects non-integer or negative usage rather than inventing counts", async () => {
    const response = sseResponse([textEvent("hi"), event({ choices: [], usage: { prompt_tokens: 1.2, completion_tokens: -2, total_tokens: "3" } })]);
    const parsed = await readBoundedOpenAiSse(response);
    expect(parsed.usage).toEqual({ promptTokens: null, completionTokens: null, totalTokens: null });
  });
});

describe("fixed deterministic local-AI rubric", () => {
  it("covers the ten named categories with objective exact or element checks", () => {
    expect(LOCAL_AI_BENCHMARK_TASK_IDS).toHaveLength(10);
    expect(evaluateLocalAiBenchmarkTask("instruction_following", ["BLUE-ORBIT-17"]).passedCheckIds).toEqual(["exact_required_code"]);
    expect(evaluateLocalAiBenchmarkTask("instruction_following", ["```\nBLUE-ORBIT-17\n```"]).passedCheckIds).toEqual(["exact_required_code"]);
    expect(evaluateLocalAiBenchmarkTask("instruction_following", ["<think>Plan the answer.</think>\nBLUE-ORBIT-17"]).passedCheckIds).toEqual(["exact_required_code"]);
    expect(evaluateLocalAiBenchmarkTask("english_comprehension", ["Three"]).passedCheckIds).toEqual(["expected_answer_three"]);
    expect(evaluateLocalAiBenchmarkTask("malay_comprehension", ["dua"]).passedCheckIds).toEqual(["expected_answer_dua"]);
    expect(evaluateLocalAiBenchmarkTask("summarisation", ["The garden has bees and students water flowers."]).passedCheckIds).toHaveLength(3);
    expect(evaluateLocalAiBenchmarkTask("json", ['{"ok":true,"count":3}']).passedCheckIds).toHaveLength(3);
    expect(evaluateLocalAiBenchmarkTask("basic_reasoning", ["15"]).passedCheckIds).toEqual(["expected_sum_15"]);
    expect(evaluateLocalAiBenchmarkTask("coding_assistance", ["def square(n):\\n    return n * n"]).passedCheckIds).toHaveLength(2);
    expect(evaluateLocalAiBenchmarkTask("error_explanation", ["The value is None, so accessing its name attribute fails because no object was initialized."]).passedCheckIds).toHaveLength(2);
    expect(evaluateLocalAiBenchmarkTask("response_consistency", ["CONSISTENT-LIME-29", "CONSISTENT-LIME-29"]).passedCheckIds).toHaveLength(2);
    expect(evaluateLocalAiBenchmarkTask("context_retention", ["silver canoe, number 12"]).passedCheckIds).toHaveLength(2);
  });

  it("does not accept prose, unparseable/extra-key JSON, or inconsistent repeat outputs", () => {
    expect(evaluateLocalAiBenchmarkTask("instruction_following", ["The answer is BLUE-ORBIT-17."]).passedCheckIds).toEqual([]);
    expect(evaluateLocalAiBenchmarkTask("instruction_following", ["<think>Plan.</think> The answer is BLUE-ORBIT-17."]).passedCheckIds).toEqual([]);
    expect(evaluateLocalAiBenchmarkTask("json", ["```json\\n{\\\"ok\\\":true,\\\"count\\\":3}\\n```"]).passedCheckIds).toEqual([]);
    expect(evaluateLocalAiBenchmarkTask("json", ['{"ok":true,"count":3,"extra":0}']).passedCheckIds).toEqual([]);
    expect(evaluateLocalAiBenchmarkTask("response_consistency", ["CONSISTENT-LIME-29", "CONSISTENT-LIME-28"]).passedCheckIds).toEqual([]);
  });
});

describe("bounded loopback KoboldCpp benchmark", () => {
  it("uses only the normalized loopback OpenAI-compatible path and sends no credentials or model-switch command", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("http://localhost:5001/v1/chat/completions");
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
      expect(init?.redirect).toBe("error");
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ model: "koboldcpp", stream: true, temperature: 0, max_tokens: 64, chat_template_kwargs: { enable_thinking: false } });
      expect(body.messages[1].content).toBeTruthy();
      expect(body.messages[1].content).toContain("literal text");
      expect(body.messages[1].content).toContain("Do not write Python");
      return sseResponse([textEvent("BLUE-ORBIT-17", { model: "observed-runtime" }), usageEvent(12)]);
    }) as typeof fetch;
    const result = await runLocalAiBenchmark({ baseUrl: "http://localhost:5001/", taskIds: ["instruction_following"], configuredModelId: "informational-model", dependencies: fakeDeps(fetcher) });
    expect(result.status).toBe("completed");
    expect(result.measurementSource).toBe("test_only_injected_transport");
    expect(result.runtime.runtimeModelId).toBe("runtime-q4");
    expect(result.configuration.configuredModelId).toBe("informational-model");
    expect(result.verified).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects external URLs, credentials, non-http, query/path injection, and invalid bounds before fetch", async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    for (const url of ["https://localhost:5001", "http://192.168.1.3:5001", "http://user:pass@localhost:5001", "http://localhost:5001/v1?x=1", "http://localhost:5001/api"]) {
      const result = await runLocalAiBenchmark({ baseUrl: url, taskIds: ["instruction_following"], dependencies: fakeDeps(fetcher) });
      expect(result.status).toBe("invalid_configuration");
    }
    const invalidBounds = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], maxOutputTokensPerRequest: 999, dependencies: fakeDeps(fetcher) });
    expect(invalidBounds.status).toBe("invalid_configuration");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [401, "unauthorized"], [403, "unauthorized"], [429, "rate_limited"], [400, "invalid_request"], [500, "server_error"],
  ] as const)("classifies HTTP %i explicitly", async (status, failureClass) => {
    const fetcher = (async () => new Response("private server body", { status })) as typeof fetch;
    const result = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps(fetcher) });
    expect(result.status).toBe("failed");
    expect(result.runtime.httpStatus).toBe(status);
    expect(result.tasks[0].failureClass).toBe(failureClass);
    expect(JSON.stringify(result)).not.toContain("private server body");
  });

  it("distinguishes unavailable network failures from malformed runtime streams", async () => {
    const unavailable = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps((async () => { throw new Error("secret URL"); }) as typeof fetch) });
    expect(unavailable.tasks[0].failureClass).toBe("unavailable");
    const malformed = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps((async () => new Response("data: nope\n\n", { headers: { "content-type": "text/event-stream" } })) as typeof fetch) });
    expect(malformed.tasks[0].failureClass).toBe("invalid_response");
    expect(JSON.stringify(unavailable)).not.toContain("secret URL");
  });

  it("stops on strict request timeout and caller abort, returning explicit evidence", async () => {
    const pendingFetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    })) as typeof fetch;
    const timedOut = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], perRequestTimeoutMs: 10, totalTimeoutMs: 30, dependencies: fakeDeps(pendingFetcher) });
    expect(timedOut.status).toBe("timed_out");
    expect(timedOut.tasks[0].failureClass).toBe("timeout");

    const controller = new AbortController();
    const abortPromise = runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], signal: controller.signal, perRequestTimeoutMs: 1_000, dependencies: fakeDeps(pendingFetcher) });
    setTimeout(() => controller.abort(), 5);
    const aborted = await abortPromise;
    expect(aborted.status).toBe("aborted");
    expect(aborted.tasks[0].failureClass).toBe("aborted");
  });

  it("measures streamed first content, actual wall time, valid usage tokens, and separate character rate", async () => {
    let time = 0;
    const fetcher = (async () => {
      time += 70;
      const encoder = new TextEncoder();
      const chunks = [textEvent("3"), usageEvent(20), "data: [DONE]\n\n"].map(value => encoder.encode(value));
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) { controller.enqueue(chunks[0]); await new Promise(resolve => setTimeout(resolve, 15)); time += 15; controller.enqueue(chunks[1]); controller.enqueue(chunks[2]); controller.close(); },
      }), { headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    const result = await runLocalAiBenchmark({ baseUrl, taskIds: ["english_comprehension"], dependencies: fakeDeps(fetcher, { now: () => time }) });
    expect(result.metrics.firstNonEmptyStreamedContentLatencyMs).toBeGreaterThanOrEqual(70);
    expect(result.metrics.firstNonEmptyStreamedContentLatencyMs).toBeLessThan(result.metrics.totalWallClockMs + 1);
    expect(result.runtime.usage.completionTokens).toBe(20);
    expect(result.metrics.completionTokensPerSecond).toBeCloseTo(20 / (result.metrics.totalWallClockMs / 1_000));
    expect(result.metrics.charsPerSecond).toBeCloseTo(1 / (result.metrics.totalWallClockMs / 1_000));
  });

  it("keeps token count and token throughput null if runtime usage is absent or invalid", async () => {
    const absent = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps(passingFetcherForTask("BLUE-ORBIT-17")) });
    expect(absent.runtime.usage.completionTokens).toBeNull();
    expect(absent.metrics.completionTokensPerSecond).toBeNull();
    expect(absent.metrics.charsPerSecond).toBeGreaterThan(0);
    const invalidUsageFetcher = (async () => sseResponse([textEvent("BLUE-ORBIT-17"), event({ choices: [], usage: { completion_tokens: 2.2, total_tokens: 4 } })])) as typeof fetch;
    const invalid = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps(invalidUsageFetcher) });
    expect(invalid.runtime.usage.completionTokens).toBeNull();
    expect(invalid.metrics.completionTokensPerSecond).toBeNull();
  });

  it("aggregates supplied usage across planned requests and nulls an incomplete repeated-request count", async () => {
    const withUsage = await runLocalAiBenchmark({ baseUrl, taskIds: ["response_consistency"], dependencies: fakeDeps((async () => sseResponse([textEvent("CONSISTENT-LIME-29"), usageEvent(7)])) as typeof fetch) });
    expect(withUsage.runtime.usage.completionTokens).toBe(14);
    expect(withUsage.runtime.usage.promptTokens).toBe(16);
    expect(withUsage.runtime.usage.totalTokens).toBe(30);
    let callIndex = 0;
    const withoutSecondUsage = await runLocalAiBenchmark({ baseUrl, taskIds: ["response_consistency"], dependencies: fakeDeps((async () => {
      const currentCall = callIndex++;
      return sseResponse([textEvent("CONSISTENT-LIME-29"), ...(currentCall === 0 ? [usageEvent(7)] : [])]);
    }) as typeof fetch) });
    expect(withoutSecondUsage.runtime.usage.completionTokens).toBeNull();
    expect(withoutSecondUsage.metrics.completionTokensPerSecond).toBeNull();
  });

  it("scores only deterministic checks, retains digests but never raw outputs, and flags rubric limits", async () => {
    const result = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following", "basic_reasoning"], dependencies: fakeDeps((async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      return sseResponse([textEvent(body.messages[1].content.includes("BLUE-ORBIT-17") ? "BLUE-ORBIT-17" : "14")]);
    }) as typeof fetch) });
    expect(result.status).toBe("completed");
    expect(result.metrics.qualityScore).toBe(50);
    expect(result.measurementSource).toBe("test_only_injected_transport");
    expect(result.tasks.map(task => task.status)).toEqual(["passed", "failed"]);
    expect(result.tasks[0].rawOutputSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result)).not.toContain("BLUE-ORBIT-17");
    expect(result.rubricLimitations.length).toBe(10);
    expect(result.limitations.join(" ")).toMatch(/not an independent quality certification/);
    expect(result.verified).toBe(false);
  });

  it("labels host resource sampling scope/source and leaves unsupported metrics null", async () => {
    const noSamples = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps(passingFetcherForTask("BLUE-ORBIT-17"), { sampleResources: null }) });
    expect(noSamples.resources).toMatchObject({ scope: "host_not_koboldcpp_process", samplingSource: "unavailable", idle: { availableMemoryBytes: null }, during: { minimumAvailableMemoryBytes: null, hostCpuUtilizationPercent: null } });
    expect(noSamples.resources.limitations.join(" ")).toMatch(/cannot attribute memory or CPU/);

    const samples = fixedSampleFactory();
    const measured = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps(passingFetcherForTask("BLUE-ORBIT-17"), { sampleResources: samples }) });
    expect(measured.resources.samplingSource).toBe("injected sampler (test only)");
    expect(measured.resources.scope).toBe("host_not_koboldcpp_process");
    expect(measured.resources.idle.availableMemoryBytes).toBe(4_900);
    expect(measured.resources.during.minimumAvailableMemoryBytes).not.toBeNull();
    expect(measured.resources.during.hostCpuUtilizationPercent).toBeCloseTo(50);
    expect(measured.resources.limitations.join(" ")).toMatch(/all host processes/);
  });

  it("allows only one in-flight run and reports a competing attempt as busy", async () => {
    let enterFetch!: () => void;
    let releaseFetch!: () => void;
    const entered = new Promise<void>(resolve => { enterFetch = resolve; });
    const gate = new Promise<void>(resolve => { releaseFetch = resolve; });
    const fetcher = vi.fn(async () => { enterFetch(); await gate; return sseResponse([textEvent("BLUE-ORBIT-17")]); }) as unknown as typeof fetch;
    const firstPromise = runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps(fetcher) });
    await entered;
    const second = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following"], dependencies: fakeDeps(fetcher) });
    expect(second.status).toBe("busy");
    expect(fetcher).toHaveBeenCalledTimes(1);
    releaseFetch();
    expect((await firstPromise).status).toBe("completed");
  });

  it("includes skipped tasks in the deterministic score denominator after cancellation", async () => {
    const controller = new AbortController();
    let calls = 0;
    const fetcher = (async () => {
      calls++;
      if (calls === 1) {
        const response = sseResponse([textEvent("BLUE-ORBIT-17")]);
        controller.abort();
        return response;
      }
      return sseResponse([textEvent("3")]);
    }) as typeof fetch;
    const result = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following", "english_comprehension", "basic_reasoning"], signal: controller.signal, dependencies: fakeDeps(fetcher) });
    expect(result.status).toBe("aborted");
    expect(result.tasks.map(task => task.requestStatus)).toEqual(["completed", "failed", "skipped"]);
    expect(result.metrics.checksTotal).toBe(3);
    expect(result.metrics.qualityScore).toBeCloseTo(100 / 3);
  });

  it("bounds task selection and makes the repeat-probe request count explicit", async () => {
    const fetcher = vi.fn(async () => sseResponse([textEvent("CONSISTENT-LIME-29")])) as unknown as typeof fetch;
    const repeated = await runLocalAiBenchmark({ baseUrl, taskIds: ["response_consistency"], dependencies: fakeDeps(fetcher) });
    expect(repeated.configuration.requestCount).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const duplicate = await runLocalAiBenchmark({ baseUrl, taskIds: ["instruction_following", "instruction_following"] as LocalAiBenchmarkTaskId[], dependencies: fakeDeps(fetcher) });
    expect(duplicate.status).toBe("invalid_configuration");
  });
});

describe("failed-task diagnostics", () => {
  const run = (taskId: LocalAiBenchmarkTaskId, reply: string, finish = "stop") => runLocalAiBenchmark({
    baseUrl, taskIds: [taskId],
    dependencies: fakeDeps((async () => sseResponse([
      event({ choices: [{ delta: { role: "assistant" }, finish_reason: null }] }),
      ...Array.from(reply, char => textEvent(char)),
      event({ choices: [{ delta: {}, finish_reason: finish }] }),
      usageEvent(),
    ])) as typeof fetch),
  }).then(result => result.tasks[0]);

  it.each([
    ["The code is BLUE-ORBIT-17.", "stop", "expected_text_with_extra_content"],
    ["blue orbit 17", "stop", "expected_text_altered"],
    ["I cannot do that.", "stop", "expected_text_absent"],
    ["Sure, here is", "length", "token_limit_reached"],
  ])("classifies %s without passing it", async (reply, finish, classification) => {
    const task = await run("instruction_following", reply, finish);
    expect(task.status).toBe("failed");
    expect(task.diagnostic).toMatchObject({ classification, preview: reply, finishReason: finish });
  });

  it("keeps no preview for a passing task", async () => {
    const task = await run("instruction_following", "BLUE-ORBIT-17");
    expect(task.status).toBe("passed");
    expect(task.diagnostic).toBeNull();
  });

  it("keeps no preview when a repeated request fails after an earlier reply", async () => {
    let calls = 0;
    const result = await runLocalAiBenchmark({
      baseUrl, taskIds: ["response_consistency"],
      dependencies: fakeDeps((async () => {
        calls++;
        if (calls === 1) return sseResponse([textEvent("CONSISTENT-LIME-29"), usageEvent()]);
        throw new Error("simulated second request failure");
      }) as typeof fetch),
    });
    expect(result.tasks[0].requestStatus).toBe("failed");
    expect(result.tasks[0].diagnostic).toBeNull();
  });

  it("bounds and escapes the preview", async () => {
    const task = await run("summarisation", `a\n${"x".repeat(400)}`);
    expect(task.diagnostic?.previewTruncated).toBe(true);
    expect(task.diagnostic?.preview).toBe(`a\\n${"x".repeat(198)}`);
  });
});
