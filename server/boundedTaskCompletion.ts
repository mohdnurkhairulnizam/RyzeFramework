import { addMemory, searchMemory } from "./db";

export const WP7_LOOP_VERSION = "wp7-bounded-task-v1" as const;
export const WP7_DEFAULT_MAX_ATTEMPTS = 3;
export const WP7_DEFAULT_MAX_DURATION_MS = 30_000;

export type BoundedTaskMethod<TResult = unknown> = {
  id: string;
  label: string;
  execute: () => Promise<TResult>;
  verify: (value: TResult) => Promise<{ ok: boolean; reason: string }> | { ok: boolean; reason: string };
};

export type BoundedTaskAttempt = {
  attempt: number;
  methodId: string;
  methodLabel: string;
  outcome: "success" | "failed" | "skipped";
  verification: "passed" | "failed" | "not_run";
  reason: string;
};

export type BoundedTaskCompletionResult<TResult> = {
  version: typeof WP7_LOOP_VERSION;
  status: "completed" | "stopped";
  value?: TResult;
  attempts: BoundedTaskAttempt[];
  stopReason: "success" | "all_methods_failed" | "attempt_limit" | "time_limit" | "unsafe_or_unauthorized";
  replayedPriorFailures: string[];
};

export type BoundedTaskCompletionDependencies = {
  findPriorAttempts?: (ownerId: number, query: string) => Promise<Array<{ content: string; outcome: string | null }>>;
  recordAttempt?: (ownerId: number, input: { taskId: string; goal: string; attempt: BoundedTaskAttempt }) => Promise<void>;
  now?: () => number;
};

function boundedText(value: string, max = 220) {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || "unspecified";
}

function defaultPriorAttempts(ownerId: number, query: string) {
  return searchMemory(ownerId, query).then(rows => rows.map(row => ({ content: row.content, outcome: row.outcome })));
}

function hasPriorFailure(records: Array<{ content: string; outcome: string | null }>, methodId: string) {
  return records.some(record => record.outcome === "FAIL" && record.content.includes(`method=${methodId}`));
}

function safeLimits(maxAttempts: number, maxDurationMs: number) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) throw new Error("WP-7 maxAttempts must be an integer from 1 to 5.");
  if (!Number.isInteger(maxDurationMs) || maxDurationMs < 100 || maxDurationMs > 120_000) throw new Error("WP-7 maxDurationMs must be between 100 and 120000 milliseconds.");
}

/**
 * WP-7 bounded completion loop. It does not invent permissions or methods:
 * callers provide a finite allowlisted method list. The loop only selects,
 * executes, verifies, records, and stops within explicit limits.
 */
export async function runBoundedTaskCompletion<TResult>(input: {
  ownerId: number;
  taskId: string;
  goal: string;
  methods: BoundedTaskMethod<TResult>[];
  maxAttempts?: number;
  maxDurationMs?: number;
  dependencies?: BoundedTaskCompletionDependencies;
}): Promise<BoundedTaskCompletionResult<TResult>> {
  if (!Number.isSafeInteger(input.ownerId) || input.ownerId < 1) throw new Error("WP-7 requires an authenticated owner.");
  if (!/^task_[A-Za-z0-9_-]{8,80}$/.test(input.taskId)) throw new Error("WP-7 task identity is invalid.");
  const goal = boundedText(input.goal, 500);
  const methods = input.methods.filter(method => /^[a-z][a-z0-9:_-]{2,100}$/.test(method.id)).slice(0, 5);
  if (!methods.length) throw new Error("WP-7 requires at least one valid allowlisted method.");
  safeLimits(input.maxAttempts ?? WP7_DEFAULT_MAX_ATTEMPTS, input.maxDurationMs ?? WP7_DEFAULT_MAX_DURATION_MS);

  const now = input.dependencies?.now ?? (() => Date.now());
  const findPriorAttempts = input.dependencies?.findPriorAttempts ?? defaultPriorAttempts;
  const recordAttempt = input.dependencies?.recordAttempt ?? (async (ownerId, record) => {
    await addMemory(ownerId, {
      scope: "evolving",
      kind: "wp7_method_attempt",
      category: "experience",
      memoryType: "episodic",
      createdBy: "system_process",
      sourceRef: record.taskId,
      content: `${WP7_LOOP_VERSION} task=${record.taskId} goal=${boundedText(record.goal, 500)} method=${record.attempt.methodId} outcome=${record.attempt.outcome} verification=${record.attempt.verification} reason=${boundedText(record.attempt.reason)}`,
      tags: ["wp7", "method-attempt", record.attempt.outcome, record.attempt.methodId],
      outcome: record.attempt.outcome === "success" ? "SUCCESS" : record.attempt.outcome === "failed" ? "FAIL" : "NEUTRAL",
    });
  });

  const priorRecords = await findPriorAttempts(input.ownerId, `wp7 ${goal}`);
  const replayedPriorFailures = methods.filter(method => hasPriorFailure(priorRecords, method.id)).map(method => method.id);
  const attempts: BoundedTaskAttempt[] = [];
  const startedAt = now();
  let attemptNumber = 0;

  for (const method of methods) {
    if (attemptNumber >= (input.maxAttempts ?? WP7_DEFAULT_MAX_ATTEMPTS)) break;
    if (now() - startedAt >= (input.maxDurationMs ?? WP7_DEFAULT_MAX_DURATION_MS)) break;
    if (hasPriorFailure(priorRecords, method.id)) {
      const skipped: BoundedTaskAttempt = { attempt: attemptNumber, methodId: method.id, methodLabel: method.label, outcome: "skipped", verification: "not_run", reason: "Skipped because this method previously failed for this owner-scoped goal." };
      attempts.push(skipped);
      await recordAttempt(input.ownerId, { taskId: input.taskId, goal, attempt: skipped });
      continue;
    }

    attemptNumber += 1;
    let attempt: BoundedTaskAttempt;
    try {
      const value = await method.execute();
      const verification = await method.verify(value);
      attempt = {
        attempt: attemptNumber,
        methodId: method.id,
        methodLabel: method.label,
        outcome: verification.ok ? "success" : "failed",
        verification: verification.ok ? "passed" : "failed",
        reason: boundedText(verification.reason),
      };
      attempts.push(attempt);
      await recordAttempt(input.ownerId, { taskId: input.taskId, goal, attempt });
      if (verification.ok) return { version: WP7_LOOP_VERSION, status: "completed", value, attempts, stopReason: "success", replayedPriorFailures };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "The method failed without a readable result.";
      attempt = { attempt: attemptNumber, methodId: method.id, methodLabel: method.label, outcome: "failed", verification: "not_run", reason: boundedText(reason) };
      attempts.push(attempt);
      await recordAttempt(input.ownerId, { taskId: input.taskId, goal, attempt });
    }
  }

  const stopReason = now() - startedAt >= (input.maxDurationMs ?? WP7_DEFAULT_MAX_DURATION_MS)
    ? "time_limit"
    : attemptNumber >= (input.maxAttempts ?? WP7_DEFAULT_MAX_ATTEMPTS)
      ? "attempt_limit"
      : "all_methods_failed";
  return { version: WP7_LOOP_VERSION, status: "stopped", attempts, stopReason, replayedPriorFailures };
}
