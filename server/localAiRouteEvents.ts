import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { getSqliteDatabase } from "./db";
import type { HybridInferenceResult } from "./hybridInferenceRouter";
import { HybridInferenceRoutingError } from "./hybridInferenceRouter";
import { ModelProviderError, type ModelProviderHealth } from "./modelProvider";

export const LOCAL_AI_ROUTE_HISTORY_LIMIT = 100;
export type LocalAiRouteFailureCategory = "unauthorized" | "not_configured" | "invalid_response" | "unavailable" | "invalid_prompt" | "unknown";
export interface LocalAiRouteEvent {
  eventId: string;
  ownerId: number;
  primaryProvider: "freellmapi";
  actualProvider: "freellmapi" | "koboldcpp" | null;
  fallbackReason: "primary_unavailable" | null;
  outcome: "SUCCESS" | "FAILED";
  failureCategory: LocalAiRouteFailureCategory | null;
  requestSha256: string;
  responseSha256: string | null;
  createdAt: number;
}

function ownerId(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Owner ID must be a positive safe integer.");
  return value;
}

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function mapRow(row: Record<string, unknown>): LocalAiRouteEvent {
  return {
    eventId: String(row.eventId), ownerId: Number(row.ownerId), primaryProvider: "freellmapi",
    actualProvider: row.actualProvider === null ? null : row.actualProvider as "freellmapi" | "koboldcpp",
    fallbackReason: row.fallbackReason === null ? null : "primary_unavailable",
    outcome: row.outcome as "SUCCESS" | "FAILED",
    failureCategory: row.failureCategory === null ? null : row.failureCategory as LocalAiRouteFailureCategory,
    requestSha256: String(row.requestSha256), responseSha256: row.responseSha256 === null ? null : String(row.responseSha256),
    createdAt: Number(row.createdAt),
  };
}

export class LocalAiRouteEventStore {
  constructor(private readonly sqlite: Database.Database) {}

  recordSuccess(ownerIdInput: number, request: string, result: HybridInferenceResult): LocalAiRouteEvent {
    const owner = ownerId(ownerIdInput);
    if (result.providerId !== "freellmapi" && result.providerId !== "koboldcpp") throw new Error("Unsupported actual inference provider.");
    if (result.fallbackFrom !== null && result.fallbackFrom !== "freellmapi") throw new Error("Unsupported fallback source.");
    if (result.fallbackReason !== null && result.fallbackReason !== "primary_unavailable") throw new Error("Unsupported fallback reason.");
    if ((result.providerId === "freellmapi") !== (result.fallbackFrom === null)) throw new Error("Provider attribution and fallback source disagree.");
    if (typeof request !== "string" || typeof result.text !== "string") throw new Error("Route event content is invalid.");
    return this.insert({ ownerId: owner, requestSha256: digest(request), responseSha256: digest(result.text), actualProvider: result.providerId, fallbackReason: result.fallbackReason, outcome: "SUCCESS", failureCategory: null });
  }

  recordFailure(ownerIdInput: number, request: string, error: unknown): LocalAiRouteEvent {
    const owner = ownerId(ownerIdInput);
    const category = categorizeFailure(error);
    if (typeof request !== "string") throw new Error("Route event request is invalid.");
    return this.insert({ ownerId: owner, requestSha256: digest(request), responseSha256: null, actualProvider: null, fallbackReason: null, outcome: "FAILED", failureCategory: category });
  }

  list(ownerIdInput: number, limit = 20): LocalAiRouteEvent[] {
    const owner = ownerId(ownerIdInput);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Route history limit must be a positive safe integer.");
    const bounded = Math.min(limit, LOCAL_AI_ROUTE_HISTORY_LIMIT);
    const rows = this.sqlite.prepare("SELECT * FROM ryze_local_ai_route_events WHERE ownerId = ? ORDER BY createdAt DESC, eventId ASC LIMIT ?").all(owner, bounded) as Record<string, unknown>[];
    return rows.map(mapRow);
  }

  private insert(input: Omit<LocalAiRouteEvent, "eventId" | "primaryProvider" | "createdAt">): LocalAiRouteEvent {
    const eventId = `localroute_${randomUUID().replaceAll("-", "")}`;
    const createdAt = Date.now();
    this.sqlite.transaction(() => {
      this.sqlite.prepare(`INSERT INTO ryze_local_ai_route_events (eventId, ownerId, primaryProvider, actualProvider, fallbackReason, outcome, failureCategory, requestSha256, responseSha256, createdAt)
        VALUES (?, ?, 'freellmapi', ?, ?, ?, ?, ?, ?, ?)`)
        .run(eventId, input.ownerId, input.actualProvider, input.fallbackReason, input.outcome, input.failureCategory, input.requestSha256, input.responseSha256, createdAt);
      this.sqlite.prepare(`DELETE FROM ryze_local_ai_route_events WHERE ownerId = ? AND eventId IN (
        SELECT eventId FROM ryze_local_ai_route_events WHERE ownerId = ? ORDER BY createdAt DESC, eventId ASC LIMIT -1 OFFSET ?
      )`).run(input.ownerId, input.ownerId, LOCAL_AI_ROUTE_HISTORY_LIMIT);
    })();
    const row = this.sqlite.prepare("SELECT * FROM ryze_local_ai_route_events WHERE ownerId = ? AND eventId = ?").get(input.ownerId, eventId) as Record<string, unknown> | undefined;
    if (!row) throw new Error("Route event was not retained after bounded history pruning.");
    return mapRow(row);
  }
}

function categorizeFailure(error: unknown): LocalAiRouteFailureCategory {
  if (error instanceof ModelProviderError) return error.category;
  if (error instanceof HybridInferenceRoutingError) {
    if (error.health === "unauthorized" || error.health === "not_configured" || error.health === "invalid_response" || error.health === "unavailable") return error.health;
  }
  return "unknown";
}

export async function createLocalAiRouteEventStore(): Promise<LocalAiRouteEventStore> {
  return new LocalAiRouteEventStore(await getSqliteDatabase());
}
