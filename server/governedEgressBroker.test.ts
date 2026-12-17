import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createResearchEgressBroker,
  egressPolicyDigest,
  isPublicEgressAddress,
  resolvePinnedEgressAddress,
  selectPinnedEgressAddress,
  type EgressBrokerPolicy,
} from "./governedEgressBroker";

const roots: string[] = [];

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-egress-test-"));
  roots.push(root);
  return root;
}

function makePolicy(overrides: Partial<EgressBrokerPolicy> = {}): EgressBrokerPolicy {
  return {
    allowlist: ["https://allowed.example"],
    maxRequests: 8,
    maxResponseBytes: 64,
    maxTotalBytes: 256,
    timeoutMs: 2_000,
    maxConcurrent: 2,
    ...overrides,
  };
}

function writeRequest(root: string, requestId: string, url = "https://allowed.example/research") {
  fs.writeFileSync(
    path.join(root, "requests", requestId + ".json"),
    JSON.stringify({ requestId, method: "GET", url }),
    { flag: "wx" },
  );
}

async function waitFor(check: () => boolean, timeoutMs = 3_000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("Timed out waiting for egress broker.");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

function readResponse(root: string, requestId: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(root, "responses", requestId + ".json"), "utf8"));
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("research egress destination policy", () => {
  it("accepts public addresses and rejects private, local, link-local and reserved ranges", () => {
    for (const address of ["8.8.8.8", "1.1.1.1", "203.0.114.1", "2001:4860:4860::8888"]) {
      expect(isPublicEgressAddress(address), address).toBe(true);
    }
    for (const address of [
      "0.1.2.3", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254",
      "172.16.0.1", "192.0.2.1", "192.168.1.1", "198.18.0.1", "198.51.100.2",
      "203.0.113.5", "224.0.0.1", "255.255.255.255",
      "::1", "fe80::1", "fc00::1", "ff02::1", "2001:db8::1", "::ffff:127.0.0.1",
      "0:0:0:0:0:ffff:0808:0808", "2001:0:1::1", "2002:0808:0808::1", "3fff::1",
    ]) {
      expect(isPublicEgressAddress(address), address).toBe(false);
    }
  });

  it("rejects mixed public/private DNS answers instead of selecting the public record", () => {
    expect(() => selectPinnedEgressAddress([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ])).toThrow("destination-ip-not-public");
    expect(selectPinnedEgressAddress([{ address: "1.1.1.1", family: 4 }])).toEqual({ address: "1.1.1.1", family: 4 });
  });

  it("resolves and pins only a public address from the supplied DNS resolver", async () => {
    const lookup = vi.fn(async () => [
      { address: "1.1.1.1", family: 4 as const },
      { address: "8.8.8.8", family: 4 as const },
    ]);
    await expect(resolvePinnedEgressAddress("allowed.example", lookup as never)).resolves.toEqual({ address: "1.1.1.1", family: 4 });
    const privateLookup = vi.fn(async () => [{ address: "10.0.0.8", family: 4 as const }]);
    await expect(resolvePinnedEgressAddress("private.example", privateLookup as never)).rejects.toThrow("destination-ip-not-public");
    await expect(resolvePinnedEgressAddress("127.0.0.1")).rejects.toThrow("destination-ip-not-public");
  });

  it("includes every security-relevant budget in the policy digest", () => {
    const base = makePolicy();
    expect(egressPolicyDigest(base)).toBe(egressPolicyDigest({ ...base, allowlist: [...base.allowlist].reverse() }));
    expect(egressPolicyDigest(base)).not.toBe(egressPolicyDigest({ ...base, maxConcurrent: 1 }));
    expect(egressPolicyDigest(base)).not.toBe(egressPolicyDigest({ ...base, testOnlyInsecureLoopback: true }));
  });
});

describe("research egress broker", () => {
  it("rejects invalid policy limits before starting its polling loop", () => {
    expect(() => createResearchEgressBroker({
      directory: makeRoot(),
      policy: makePolicy({ maxConcurrent: 0 }),
      fetchImpl: fetch,
    })).toThrow("invalid-egress-policy-limits");
    expect(() => createResearchEgressBroker({
      directory: makeRoot(),
      policy: makePolicy({ allowlist: ["https://allowed.example/path"] }),
      fetchImpl: fetch,
    })).toThrow("invalid-egress-allowlist");
  });

  it("serves only allowlisted HTTPS GET requests and returns a bounded, digest-protected response", async () => {
    const root = makeRoot();
    let receivedInit: RequestInit | undefined;
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      receivedInit = init;
      return new Response("0123456789", { status: 200, headers: { "content-type": "text/plain" } });
    }) as typeof fetch;
    const broker = createResearchEgressBroker({
      directory: root,
      policy: makePolicy({ maxResponseBytes: 5, maxTotalBytes: 10 }),
      fetchImpl,
      pollMs: 5,
    });
    writeRequest(root, "a".repeat(16));
    await waitFor(() => fs.existsSync(path.join(root, "responses", "a".repeat(16) + ".json")));
    const response = readResponse(root, "a".repeat(16));
    expect(receivedInit?.method).toBe("GET");
    expect(receivedInit?.redirect).toBe("manual");
    expect(response).toMatchObject({ status: "ok", httpStatus: 200, truncated: true });
    expect(Buffer.from(String(response.bodyBase64), "base64").toString("utf8")).toBe("01234");
    const { digest, ...payload } = response;
    expect(digest).toBe(crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex"));
    expect((await broker.stop()).totalBytes).toBe(5);
  });

  it("cancels a streaming response as soon as the configured byte cap is reached", async () => {
    const root = makeRoot();
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array([65]));
      },
      cancel() { cancelled = true; },
    });
    const fetchImpl = (async () => new Response(body, {
      status: 200,
      headers: { "content-type": "text/plain" },
    })) as typeof fetch;
    const broker = createResearchEgressBroker({
      directory: root,
      policy: makePolicy({ maxResponseBytes: 3, maxTotalBytes: 3 }),
      fetchImpl,
      pollMs: 5,
    });
    const id = "6".repeat(16);
    writeRequest(root, id);
    await waitFor(() => fs.existsSync(path.join(root, "responses", id + ".json")));
    expect(Buffer.from(String(readResponse(root, id).bodyBase64), "base64").toString("utf8")).toBe("AAA");
    expect(readResponse(root, id)).toMatchObject({ truncated: true });
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(10);
    await broker.stop();
  });

  it("denies unallowlisted origins, non-HTTPS URLs, credentials, fragments and non-GET methods", async () => {
    const root = makeRoot();
    const fetchImpl = vi.fn(async () => new Response("must-not-fetch")) as unknown as typeof fetch;
    const broker = createResearchEgressBroker({ directory: root, policy: makePolicy(), fetchImpl, pollMs: 5 });
    const requests = [
      { id: "b".repeat(16), method: "GET", url: "https://other.example/" },
      { id: "c".repeat(16), method: "GET", url: "http://allowed.example/" },
      { id: "d".repeat(16), method: "GET", url: "https://user:pass@allowed.example/" },
      { id: "e".repeat(16), method: "GET", url: "https://allowed.example/#fragment" },
      { id: "f".repeat(16), method: "POST", url: "https://allowed.example/" },
    ];
    for (const request of requests) {
      fs.writeFileSync(path.join(root, "requests", request.id + ".json"), JSON.stringify({ requestId: request.id, method: request.method, url: request.url }));
    }
    await waitFor(() => requests.every(request => fs.existsSync(path.join(root, "responses", request.id + ".json"))));
    const results = requests.map(request => readResponse(root, request.id));
    expect(results.every(result => result.status === "denied")).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
    await broker.stop();
  });

  it("never follows a redirect, even when a custom transport returns one", async () => {
    const root = makeRoot();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } })) as unknown as typeof fetch;
    const broker = createResearchEgressBroker({ directory: root, policy: makePolicy(), fetchImpl, pollMs: 5 });
    const id = "1".repeat(16);
    writeRequest(root, id);
    await waitFor(() => fs.existsSync(path.join(root, "responses", id + ".json")));
    expect(readResponse(root, id)).toMatchObject({ status: "denied", error: "redirect-not-followed" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await broker.stop();
  });

  it("reserves aggregate response bytes before concurrent fetches", async () => {
    const root = makeRoot();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const fetchImpl = (async () => {
      await gate;
      return new Response("abcdefgh", { headers: { "content-type": "text/plain" } });
    }) as typeof fetch;
    const broker = createResearchEgressBroker({
      directory: root,
      policy: makePolicy({ maxResponseBytes: 8, maxTotalBytes: 10, maxConcurrent: 2 }),
      fetchImpl,
      pollMs: 5,
    });
    const ids = ["2".repeat(16), "3".repeat(16)];
    ids.forEach(id => writeRequest(root, id));
    await waitFor(() => broker.summary().requestsSeen === 2);
    release();
    await waitFor(() => ids.every(id => fs.existsSync(path.join(root, "responses", id + ".json"))));
    const lengths = ids.map(id => Buffer.from(String(readResponse(root, id).bodyBase64), "base64").length);
    expect(lengths.reduce((sum, value) => sum + value, 0)).toBe(10);
    expect((await broker.stop()).totalBytes).toBe(10);
  });

  it("drains already-queued requests when stopped before the polling interval fires", async () => {
    const root = makeRoot();
    const fetchImpl = vi.fn(async () => new Response("drained", { headers: { "content-type": "text/plain" } })) as unknown as typeof fetch;
    const broker = createResearchEgressBroker({ directory: root, policy: makePolicy(), fetchImpl, pollMs: 60_000 });
    const id = "4".repeat(16);
    writeRequest(root, id);
    const summary = await broker.stop();
    expect(readResponse(root, id)).toMatchObject({ status: "ok", httpStatus: 200 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(summary.served).toBe(1);
    expect(summary.stoppedAt).toBeTruthy();
  });

  it("does not repeat a request when the same immutable request file is observed again", async () => {
    const root = makeRoot();
    const fetchImpl = vi.fn(async () => new Response("once")) as unknown as typeof fetch;
    const broker = createResearchEgressBroker({ directory: root, policy: makePolicy(), fetchImpl, pollMs: 5 });
    const id = "5".repeat(16);
    writeRequest(root, id);
    await waitFor(() => fs.existsSync(path.join(root, "responses", id + ".json")));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await broker.stop();
  });
});
