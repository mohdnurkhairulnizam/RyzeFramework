import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRuntimeServicePreferences } from "./runtimeServicePreferences";
import { createRuntimeServiceRestorer } from "./restoreRuntimeServices";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

async function temporaryStore() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ryze-service-pref-"));
  directories.push(directory);
  const file = path.join(directory, "preferences.json");
  return { file, store: createRuntimeServicePreferences(file) };
}

describe("runtime service preferences", () => {
  it("defaults both services off and persists owner start/stop choices", async () => {
    const { file, store } = await temporaryStore();
    expect(await store.read()).toMatchObject({ schemaVersion: 1, telegramWorker: false, browserBridge: false });
    await store.set("browserBridge", true);
    await store.set("telegramWorker", true);
    await store.set("telegramWorker", false);
    expect(await store.read()).toMatchObject({ browserBridge: true, telegramWorker: false });
    const onDisk = JSON.parse(await readFile(file, "utf8"));
    expect(onDisk).toMatchObject({ browserBridge: true, telegramWorker: false });
  });

  it("fails closed to both off for malformed or unknown-version state", async () => {
    const { file, store } = await temporaryStore();
    await import("node:fs/promises").then(({ writeFile }) => writeFile(file, JSON.stringify({ schemaVersion: 9, telegramWorker: true, browserBridge: true })));
    expect(await store.read()).toMatchObject({ telegramWorker: false, browserBridge: false });
  });

  it("does not claim a preference was saved when the durable write fails", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "ryze-service-pref-fail-"));
    directories.push(directory);
    const blockedTarget = path.join(directory, "is-a-directory");
    await import("node:fs/promises").then(({ mkdir }) => mkdir(blockedTarget));
    const store = createRuntimeServicePreferences(blockedTarget);
    await expect(store.set("browserBridge", true)).rejects.toBeTruthy();
    expect(await store.read()).toMatchObject({ telegramWorker: false, browserBridge: false });
  });

  it("restores only services whose saved owner preference is on", async () => {
    const browserStart = vi.fn(async () => ({ running: true, started: true, origin: "http://127.0.0.1:8000", health: "healthy" as const }));
    const telegramStatus = vi.fn(async () => ({ configured: true } as never));
    const telegramStart = vi.fn(async () => ({} as never));
    const report = vi.fn();
    const restore = createRuntimeServiceRestorer({
      readPreferences: async () => ({ schemaVersion: 1, telegramWorker: false, browserBridge: true, updatedAt: "now" }),
      browserBridgeStart: browserStart,
      telegramStatus,
      telegramStart,
      report,
    });
    await restore();
    expect(browserStart).toHaveBeenCalledOnce();
    expect(telegramStatus).not.toHaveBeenCalled();
    expect(telegramStart).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith("browserBridge", "restored");
  });

  it("restores Telegram only after Ryze is listening and the worker is configured", async () => {
    const order: string[] = [];
    const browserStart = vi.fn(async () => ({ running: false, started: false, origin: "http://127.0.0.1:8000", health: "unreachable" as const }));
    browserStart.mockImplementation(async () => { order.push("browser"); return { running: false, started: false, origin: "http://127.0.0.1:8000", health: "unreachable" as const }; });
    const telegramStatus = vi.fn(async () => { order.push("telegram-status"); return { configured: true } as never; });
    const telegramStart = vi.fn(async () => { order.push("telegram-start"); return {} as never; });
    const report = vi.fn();
    const restore = createRuntimeServiceRestorer({
      readPreferences: async () => ({ schemaVersion: 1, telegramWorker: true, browserBridge: false, updatedAt: "now" }),
      browserBridgeStart: browserStart,
      telegramStatus,
      telegramStart,
      report,
    });
    await restore();
    expect(browserStart).not.toHaveBeenCalled();
    expect(telegramStart).toHaveBeenCalledOnce();
    expect(order).toEqual(["telegram-status", "telegram-start"]);
    expect(report).toHaveBeenCalledWith("telegramWorker", "restored");
  });

  it("restores Browser Bridge before Telegram receiving", async () => {
    const order: string[] = [];
    const restore = createRuntimeServiceRestorer({
      readPreferences: async () => ({ schemaVersion: 1, telegramWorker: true, browserBridge: true, updatedAt: "now" }),
      browserBridgeStart: vi.fn(async () => { order.push("browser"); return { running: true, started: true, origin: "http://127.0.0.1:8000", health: "healthy" as const }; }),
      telegramStatus: vi.fn(async () => { order.push("telegram-status"); return { configured: true } as never; }),
      telegramStart: vi.fn(async () => { order.push("telegram-start"); return {} as never; }),
      report: vi.fn(),
    });
    await restore();
    expect(order).toEqual(["browser", "telegram-status", "telegram-start"]);
  });

  it("preserves enabled Browser Bridge intent when automatic restoration fails", async () => {
    const browserStart = vi.fn(async () => ({ running: false, started: false, origin: "http://127.0.0.1:8000", health: "unreachable" as const }));
    const report = vi.fn();
    const restore = createRuntimeServiceRestorer({
      readPreferences: async () => ({ schemaVersion: 1, telegramWorker: false, browserBridge: true, updatedAt: "now" }),
      browserBridgeStart: browserStart,
      telegramStatus: vi.fn(async () => ({ configured: false } as never)),
      telegramStart: vi.fn(async () => ({} as never)),
      report,
    });
    await restore();
    expect(browserStart).toHaveBeenCalledWith({ preserveIntentOnFailure: true });
    expect(report).toHaveBeenCalledWith("browserBridge", "failed");
  });

  it("does not start Telegram automatically when saved intent is on but not configured", async () => {
    const telegramStart = vi.fn(async () => ({} as never));
    const report = vi.fn();
    const restore = createRuntimeServiceRestorer({
      readPreferences: async () => ({ schemaVersion: 1, telegramWorker: true, browserBridge: false, updatedAt: "now" }),
      browserBridgeStart: vi.fn(async () => ({ running: false, started: false, origin: "http://127.0.0.1:8000", health: "unreachable" as const })),
      telegramStatus: vi.fn(async () => ({ configured: false } as never)),
      telegramStart,
      report,
    });
    await restore();
    expect(telegramStart).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith("telegramWorker", "not-configured");
  });
});
