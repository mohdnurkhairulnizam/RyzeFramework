import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { addMemory, getDb } from "./db";
import { ryzeMemory } from "../drizzle/schema";
import { assertNonSecretContent } from "./nonSecretContent";

export const WP7_LOOP_VERSION = "wp7-bounded-task-v1" as const;
export const WP7_DEFAULT_MAX_ATTEMPTS = 3;
export const WP7_DEFAULT_MAX_DURATION_MS = 30_000;
const SECRET_REJECTED_REASON = "Attempt outcome withheld because it failed the credential safety check.";
const INTERRUPTED_REASON = "Execution was interrupted; outcome is uncertain and no fallback was started.";

export type BoundedTaskMethod<TResult = unknown> = {
  id: string;
  label: string;
  execute: (input?: { signal: AbortSignal }) => Promise<TResult>;
  verify: (value: TResult, input?: { signal: AbortSignal }) => Promise<{ ok: boolean; reason: string }> | { ok: boolean; reason: string };
};
export type BoundedTaskAttempt = { attempt: number; methodId: string; methodLabel: string; outcome: "success" | "failed" | "skipped"; verification: "passed" | "failed" | "not_run"; reason: string };
export type BoundedTaskCompletionResult<TResult> = {
  version: typeof WP7_LOOP_VERSION; status: "completed" | "stopped"; value?: TResult; attempts: BoundedTaskAttempt[];
  stopReason: "success" | "all_methods_failed" | "attempt_limit" | "time_limit" | "unsafe_or_unauthorized" | "interrupted";
  replayedPriorFailures: string[];
};
export type BoundedTaskCompletionDependencies = {
  findPriorAttempts?: (ownerId: number, query: string) => Promise<Array<{ content: string; outcome: string | null }>>;
  recordAttempt?: (ownerId: number, input: { taskId: string; goal: string; attempt: BoundedTaskAttempt }) => Promise<void>;
  now?: () => number;
};
function boundedText(value: string, max = 220) {
  let safe = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || "unspecified";
  try { assertNonSecretContent(safe); } catch { safe = SECRET_REJECTED_REASON; }
  return safe;
}
const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
function parseAttempt(content: string): { goalDigest: string; methodDigest: string } | null {
  try {
    const match = content.match(/(?:^|\s)attempt=(\{[^\n]*\})$/);
    if (match) {
      const value = JSON.parse(match[1]!) as Record<string, unknown>;
      if (value.version === 2 && typeof value.goalDigest === "string" && typeof value.methodDigest === "string") return { goalDigest: value.goalDigest, methodDigest: value.methodDigest };
    }
    // Read-only compatibility for the original text format. Parse complete fields
    // and require exact normalized goal/method identity; never substring-match.
    const legacy = content.match(/(?:^|\s)goal=(.*?) method=([^\s]+) outcome=failed(?:\s|$)/);
    if (legacy) return { goalDigest: digest(boundedText(legacy[1]!, 500)), methodDigest: digest(legacy[2]!) };
  } catch { /* malformed legacy record is ignored, read-only */ }
  return null;
}
async function defaultPriorAttempts(ownerId: number, goalDigest: string) {
  const db = await getDb();
  // Fetch this owner's WP-7 attempt history without the general memory search's 8-row cap.
  const rows = await db.select({ content: ryzeMemory.content, outcome: ryzeMemory.outcome })
    .from(ryzeMemory).where(and(eq(ryzeMemory.userId, ownerId), eq(ryzeMemory.kind, "wp7_method_attempt"), eq(ryzeMemory.scope, "evolving")));
  return rows.filter(row => parseAttempt(row.content)?.goalDigest === goalDigest);
}
function hasPriorFailure(records: Array<{ content: string; outcome: string | null }>, goalDigest: string, methodDigest: string) {
  return records.some(record => record.outcome === "FAIL" && parseAttempt(record.content)?.goalDigest === goalDigest && parseAttempt(record.content)?.methodDigest === methodDigest);
}
function safeLimits(maxAttempts: number, maxDurationMs: number) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) throw new Error("WP-7 maxAttempts must be an integer from 1 to 5.");
  if (!Number.isInteger(maxDurationMs) || maxDurationMs < 100 || maxDurationMs > 120_000) throw new Error("WP-7 maxDurationMs must be between 100 and 120000 milliseconds.");
}

export async function runBoundedTaskCompletion<TResult>(input: {
  ownerId: number; taskId: string; goal: string; methods: BoundedTaskMethod<TResult>[]; maxAttempts?: number; maxDurationMs?: number;
  signal?: AbortSignal; dependencies?: BoundedTaskCompletionDependencies;
}): Promise<BoundedTaskCompletionResult<TResult>> {
  if (!Number.isSafeInteger(input.ownerId) || input.ownerId < 1) throw new Error("WP-7 requires an authenticated owner.");
  if (!/^task_[A-Za-z0-9_-]{8,80}$/.test(input.taskId)) throw new Error("WP-7 task identity is invalid.");
  const goal = boundedText(input.goal, 500), goalDigest = digest(goal);
  const methods = input.methods.filter(method => /^[a-z][a-z0-9:_-]{2,100}$/.test(method.id)).slice(0, 5);
  if (!methods.length) throw new Error("WP-7 requires at least one valid allowlisted method.");
  const maxAttempts = input.maxAttempts ?? WP7_DEFAULT_MAX_ATTEMPTS, maxDurationMs = input.maxDurationMs ?? WP7_DEFAULT_MAX_DURATION_MS;
  safeLimits(maxAttempts, maxDurationMs);
  const now = input.dependencies?.now ?? (() => Date.now());
  const findPriorAttempts = input.dependencies?.findPriorAttempts ?? ((ownerId: number) => defaultPriorAttempts(ownerId, goalDigest));
  const recordAttempt = input.dependencies?.recordAttempt ?? (async (ownerId, record) => {
    const payload = { version: 2, goalDigest, methodDigest: digest(record.attempt.methodId), goal, methodId: record.attempt.methodId, outcome: record.attempt.outcome, verification: record.attempt.verification, reason: boundedText(record.attempt.reason) };
    const content = `${WP7_LOOP_VERSION} task=${record.taskId} attempt=${JSON.stringify(payload)}`;
    try { assertNonSecretContent(content, ...record.attempt.methodLabel.split(" ")); }
    catch { payload.reason = SECRET_REJECTED_REASON; }
    await addMemory(ownerId, { scope: "evolving", kind: "wp7_method_attempt", category: "experience", memoryType: "episodic", createdBy: "system_process", sourceRef: record.taskId, content: `${WP7_LOOP_VERSION} task=${record.taskId} attempt=${JSON.stringify(payload)}`, tags: ["wp7", "method-attempt", record.attempt.outcome, digest(record.attempt.methodId)], outcome: record.attempt.outcome === "success" ? "SUCCESS" : record.attempt.outcome === "failed" ? "FAIL" : "NEUTRAL" });
  });
  const priorRecords = await findPriorAttempts(input.ownerId, `wp7 ${goalDigest}`);
  const replayedPriorFailures = methods.filter(method => hasPriorFailure(priorRecords, goalDigest, digest(method.id))).map(method => method.id);
  const attempts: BoundedTaskAttempt[] = [], startedAt = now();
  let attemptNumber = 0;
  const remaining = () => maxDurationMs - (now() - startedAt);
  const recordSafe = async (attempt: BoundedTaskAttempt) => recordAttempt(input.ownerId, { taskId: input.taskId, goal, attempt: { ...attempt, reason: boundedText(attempt.reason) } });
  for (const method of methods) {
    if (input.signal?.aborted) return { version: WP7_LOOP_VERSION, status: "stopped", attempts, stopReason: "interrupted", replayedPriorFailures };
    if (attemptNumber >= maxAttempts) break;
    if (remaining() <= 0) return { version: WP7_LOOP_VERSION, status: "stopped", attempts, stopReason: "time_limit", replayedPriorFailures };
    if (hasPriorFailure(priorRecords, goalDigest, digest(method.id))) {
      const skipped: BoundedTaskAttempt = { attempt: attemptNumber, methodId: method.id, methodLabel: method.label, outcome: "skipped", verification: "not_run", reason: "Skipped because this method previously failed for this owner-scoped goal." };
      attempts.push(skipped); await recordSafe(skipped); continue;
    }
    attemptNumber++;
    const controller = new AbortController();
    const relayAbort = () => controller.abort();
    input.signal?.addEventListener("abort", relayAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let interrupted = false;
    const raceDeadline = <T>(promise: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
      timer = setTimeout(() => { interrupted = true; controller.abort(); reject(new Error("WP7_DEADLINE")); }, Math.max(0, remaining()));
      input.signal?.addEventListener("abort", () => { interrupted = true; controller.abort(); reject(new Error("WP7_CANCELLED")); }, { once: true });
      promise.then(resolve, reject);
    });
    try {
      const value = await raceDeadline(method.execute({ signal: controller.signal }));
      const verification = await raceDeadline(Promise.resolve(method.verify(value, { signal: controller.signal })));
      if (input.signal?.aborted || remaining() <= 0) { interrupted = true; }
      if (interrupted) throw new Error("WP7_DEADLINE");
      const attempt: BoundedTaskAttempt = { attempt: attemptNumber, methodId: method.id, methodLabel: method.label, outcome: verification.ok ? "success" : "failed", verification: verification.ok ? "passed" : "failed", reason: boundedText(verification.reason) };
      attempts.push(attempt); await recordSafe(attempt);
      if (verification.ok) return { version: WP7_LOOP_VERSION, status: "completed", value, attempts, stopReason: "success", replayedPriorFailures };
    } catch (error) {
      const reason = interrupted || (error instanceof Error && error.message.startsWith("WP7_")) ? INTERRUPTED_REASON : error instanceof Error ? error.message : "The method failed without a readable result.";
      const attempt: BoundedTaskAttempt = { attempt: attemptNumber, methodId: method.id, methodLabel: method.label, outcome: "failed", verification: "not_run", reason: boundedText(reason) };
      attempts.push(attempt); await recordSafe(attempt);
      if (reason === INTERRUPTED_REASON || input.signal?.aborted || remaining() <= 0) return { version: WP7_LOOP_VERSION, status: "stopped", attempts, stopReason: input.signal?.aborted ? "interrupted" : "time_limit", replayedPriorFailures };
    } finally { if (timer) clearTimeout(timer); input.signal?.removeEventListener("abort", relayAbort); }
  }
  const stopReason = remaining() <= 0 ? "time_limit" : attemptNumber >= maxAttempts ? "attempt_limit" : "all_methods_failed";
  return { version: WP7_LOOP_VERSION, status: "stopped", attempts, stopReason, replayedPriorFailures };
}
