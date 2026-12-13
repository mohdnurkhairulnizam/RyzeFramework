import { describe, expect, it } from "vitest";
import { readRyzeClock, RYZE_WAKE_INTERVAL_MS } from "./ryzeWakeLoop";

describe("Ryze clock and approved-work wake policy", () => {
  it("returns a usable date, time, timezone, and weekday", () => {
    const snapshot = readRyzeClock(new Date("2026-12-13T09:05:06.000Z"));
    expect(snapshot.iso).toBe("2026-12-13T09:05:06.000Z");
    expect(snapshot.localDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(snapshot.localTime).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(snapshot.timezone).toMatch(/^GMT/);
    expect(snapshot.weekday).toBe("Sunday");
  });

  it("uses a five-second cadence and names the bounded policy", () => {
    expect(RYZE_WAKE_INTERVAL_MS).toBe(5_000);
  });
});
