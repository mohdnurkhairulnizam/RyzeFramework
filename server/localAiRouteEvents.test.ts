import { readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { HybridInferenceRoutingError } from "./hybridInferenceRouter";
import { LocalAiRouteEventStore, LOCAL_AI_ROUTE_HISTORY_LIMIT } from "./localAiRouteEvents";
import { ModelProviderError } from "./modelProvider";

function makeStore() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, openId TEXT NOT NULL UNIQUE);");
  sqlite.prepare("INSERT INTO users(id, openId) VALUES (1, 'one'), (2, 'two')").run();
  const sql = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0035_local_ai_registry_and_benchmarks.sql"), "utf8").replace(/^--> statement-breakpoint\s*$/gm, "");
  sqlite.exec(sql);
  return { sqlite, store: new LocalAiRouteEventStore(sqlite) };
}

describe("owner-scoped hybrid provider route events", () => {
  it("records successful online use and online-to-local fallback without storing raw text", () => {
    const { sqlite, store } = makeStore();
    try {
      const online = store.recordSuccess(1, "sensitive request text", { providerId: "freellmapi", fallbackFrom: null, fallbackReason: null, text: "sensitive response text" });
      const fallback = store.recordSuccess(1, "offline request", { providerId: "koboldcpp", fallbackFrom: "freellmapi", fallbackReason: "primary_unavailable", text: "local answer" });
      expect(online).toMatchObject({ primaryProvider: "freellmapi", actualProvider: "freellmapi", fallbackReason: null, outcome: "SUCCESS" });
      expect(fallback).toMatchObject({ primaryProvider: "freellmapi", actualProvider: "koboldcpp", fallbackReason: "primary_unavailable", outcome: "SUCCESS" });
      expect(JSON.stringify(store.list(1))).not.toContain("sensitive request text");
      expect(JSON.stringify(store.list(1))).not.toContain("sensitive response text");
      expect(store.list(2)).toEqual([]);
      expect(sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_local_ai_route_events WHERE ownerId = 1").get()).toMatchObject({ count: 2 });
    } finally { sqlite.close(); }
  });

  it("records accurate failure category without claiming a provider completed", () => {
    const { sqlite, store } = makeStore();
    try {
      const event = store.recordFailure(1, "request", new ModelProviderError("freellmapi", "unauthorized"));
      expect(event).toMatchObject({ actualProvider: null, fallbackReason: null, outcome: "FAILED", failureCategory: "unauthorized" });
      const routing = store.recordFailure(1, "request2", new HybridInferenceRoutingError("koboldcpp", "unavailable"));
      expect(routing.failureCategory).toBe("unavailable");
    } finally { sqlite.close(); }
  });

  it("rejects inconsistent provider attribution and bounds each owner's history", () => {
    const { sqlite, store } = makeStore();
    try {
      expect(() => store.recordSuccess(1, "request", { providerId: "koboldcpp", fallbackFrom: null, fallbackReason: null, text: "answer" })).toThrow(/disagree/);
      for (let i = 0; i < LOCAL_AI_ROUTE_HISTORY_LIMIT + 3; i++) {
        store.recordSuccess(1, `request-${i}`, { providerId: "freellmapi", fallbackFrom: null, fallbackReason: null, text: "answer" });
      }
      for (let i = 0; i < 2; i++) store.recordFailure(2, `owner-two-${i}`, new Error("failure"));
      expect(store.list(1, 500)).toHaveLength(LOCAL_AI_ROUTE_HISTORY_LIMIT);
      expect(store.list(2)).toHaveLength(2);
      expect(() => store.list(0)).toThrow(/Owner ID/);
    } finally { sqlite.close(); }
  });
});
