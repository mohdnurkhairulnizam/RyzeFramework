import { describe, expect, it } from "vitest";
import { activeMemoryProvider, getMemoryProviderRuntimeHealth, initializeMemoryProviderRuntime } from "./memoryProviderRuntime";
import { sqliteMemoryProvider } from "./sqliteMemoryProvider";

describe("memory provider runtime selector", () => {
  it("keeps the default runtime disabled and SQLite-backed", async () => {
    expect(activeMemoryProvider).toBe(sqliteMemoryProvider);
    await expect(getMemoryProviderRuntimeHealth()).resolves.toMatchObject({
      mode: "disabled",
      enabled: false,
      searchable: false,
      canonicalSqliteAvailable: true,
    });
  });

  it("does not recover or replay a projection when the safe default is disabled", async () => {
    await expect(initializeMemoryProviderRuntime()).resolves.toEqual({
      recovered: false,
      replay: { attempted: 0, applied: 0, failed: 0 },
    });
  });
});
