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
  it("defaults Telegram off and persists only its owner start/stop choice", async () => {
    const { file, store } = await temporaryStore();
    expect(await store.read()).toMatchObject({ schemaVersion: 1, telegramWorker: false });
    await store.set("telegramWorker", true);
    await store.set("telegramWorker", false);
    expect(await store.read()).toMatchObject({ telegramWorker: false });
    const onDisk = JSON.parse(await readFile(file, "utf8"));
    expect(onDisk).toMatchObject({ schemaVersion: 1, telegramWorker: false });
  });

  it("drops unknown settings when the preference object is rewritten", async () => {
    const { file, store } = await temporaryStore();
    await import("node:fs/promises").then(({ writeFile }) => writeFile(file, JSON.stringify({ schemaVersion: 1, telegramWorker: true, obsolete: true, updatedAt: "now" })));
    expect(await store.read()).toMatchObject({ telegramWorker: true });
    await store.set("telegramWorker", false);
    const persisted = JSON.parse(await readFile(file, "utf8"));
    expect(persisted).toMatchObject({ schemaVersion: 1, telegramWorker: false });
    expect(persisted).not.toHaveProperty("obsolete");
  });

  it("fails closed for malformed or unknown-version state", async () => {
    const { file, store } = await temporaryStore();
    await import("node:fs/promises").then(({ writeFile }) => writeFile(file, JSON.stringify({ schemaVersion: 9, telegramWorker: true })));
    expect(await store.read()).toMatchObject({ telegramWorker: false });
  });

  it("does not claim a preference was saved when the durable write fails", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "ryze-service-pref-fail-"));
    directories.push(directory);
    const blockedTarget = path.join(directory, "is-a-directory");
    await import("node:fs/promises").then(({ mkdir }) => mkdir(blockedTarget));
    const store = createRuntimeServicePreferences(blockedTarget);
    await expect(store.set("telegramWorker", true)).rejects.toBeTruthy();
    expect(await store.read()).toMatchObject({ telegramWorker: false });
  });

  it("restores Telegram only after Ryze is listening and the worker is configured", async () => {
    const order: string[] = [];
    const telegramStatus = vi.fn(async () => { order.push("telegram-status"); return { configured: true } as never; });
    const telegramStart = vi.fn(async () => { order.push("telegram-start"); return {} as never; });
    const report = vi.fn();
    const restore = createRuntimeServiceRestorer({
      readPreferences: async () => ({ schemaVersion: 1, telegramWorker: true, updatedAt: "now" }),
      telegramStatus, telegramStart, report,
    });
    await restore();
    expect(order).toEqual(["telegram-status", "telegram-start"]);
    expect(report).toHaveBeenCalledWith("telegramWorker", "restored");
  });

  it("does not start Telegram automatically when saved intent is on but not configured", async () => {
    const telegramStart = vi.fn(async () => ({} as never));
    const report = vi.fn();
    const restore = createRuntimeServiceRestorer({
      readPreferences: async () => ({ schemaVersion: 1, telegramWorker: true, updatedAt: "now" }),
      telegramStatus: vi.fn(async () => ({ configured: false } as never)), telegramStart, report,
    });
    await restore();
    expect(telegramStart).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith("telegramWorker", "not-configured");
  });
});
