import { decideBoundedRetry, type RetryBudget, type RetryOutcome } from "./governedSelfEvolution";

export type GovernedRetryMethod = {
  methodKey: string;
  execute: (input: { attempt: number; recovery: number; signal?: AbortSignal; remainingMs?: number }) => Promise<{ status: "succeeded" | "failed" | "interrupted"; failureCategory?: string; resultDigest?: string }>;
};

export type GovernedRetryResult = {
  status: "succeeded" | "stopped";
  attempts: number;
  recoveries: number;
  history: RetryOutcome[];
  stopReason: string;
  resultDigest?: string;
};

function validateMethods(methods: GovernedRetryMethod[]) {
  if (!Array.isArray(methods) || methods.length === 0 || methods.length > 16) throw new Error("At least one and no more than 16 governed retry methods are required.");
  const keys = new Set<string>();
  for (const method of methods) {
    if (!/^[A-Za-z0-9._:-]{3,160}$/.test(method.methodKey) || keys.has(method.methodKey)) throw new Error("Governed retry methods require unique stable identities.");
    keys.add(method.methodKey);
  }
}

export async function runBoundedGovernedRetry(input: {
  budget: RetryBudget;
  methods: GovernedRetryMethod[];
  timeLimitSeconds: number;
  now?: () => number;
  signal?: AbortSignal;
}): Promise<GovernedRetryResult> {
  validateMethods(input.methods);
  if (!Number.isSafeInteger(input.timeLimitSeconds) || input.timeLimitSeconds < 1 || input.timeLimitSeconds > 3600) throw new Error("Governed retry time limit is invalid.");
  const now = input.now ?? Date.now;
  const started = now();
  const history: RetryOutcome[] = [];
  let attempted = input.budget.attempted;
  let recoveries = input.budget.recoveries;
  let lastFailure = "no_attempt";
  const deadline = started + input.timeLimitSeconds * 1000;

  for (const method of input.methods) {
    if (input.signal?.aborted || now() >= deadline) return { status: "stopped", attempts: attempted, recoveries, history, stopReason: input.signal?.aborted ? "cancelled" : "time_limit_exhausted" };
    const decision = decideBoundedRetry({ budget: { ...input.budget, attempted, recoveries }, history, proposedMethodKey: method.methodKey, failureCategory: history.at(-1)?.failureCategory });
    if (!decision.allowed) {
      lastFailure = decision.reason;
      continue;
    }
    attempted += 1;
    const controller = new AbortController();
    const relayAbort = () => controller.abort();
    input.signal?.addEventListener("abort", relayAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let cancelledByCaller = false;
    let cancelExecution: (() => void) | undefined;
    const execution = Promise.resolve().then(() => method.execute({ attempt: attempted, recovery: recoveries, signal: controller.signal, remainingMs: Math.max(0, deadline - now()) }));
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { timedOut = true; controller.abort(); reject(new Error("GOVERNED_DEADLINE")); }, Math.max(0, deadline - now())); });
    const cancelled = new Promise<never>((_, reject) => {
      cancelExecution = () => { cancelledByCaller = true; controller.abort(); reject(new Error("GOVERNED_CANCELLED")); };
      input.signal?.addEventListener("abort", cancelExecution, { once: true });
      if (input.signal?.aborted) cancelExecution();
    });
    let outcome: Awaited<typeof execution>;
    try { outcome = await Promise.race([execution, timeout, cancelled]); }
    catch (error) {
      if (timer) clearTimeout(timer);
      input.signal?.removeEventListener("abort", relayAbort);
      if (cancelExecution) input.signal?.removeEventListener("abort", cancelExecution);
      if (timedOut || input.signal?.aborted) {
        history.push({ methodKey: method.methodKey, status: "interrupted", failureCategory: timedOut ? "timeout" : "process" });
        return { status: "stopped", attempts: attempted, recoveries, history, stopReason: timedOut ? "time_limit_exhausted_uncertain" : "cancelled_uncertain" };
      }
      throw error;
    }
    if (timer) clearTimeout(timer);
    input.signal?.removeEventListener("abort", relayAbort);
    if (cancelExecution) input.signal?.removeEventListener("abort", cancelExecution);
    // A runner/test double can settle at the deadline before the timer callback is
    // dispatched. Never accept that late result, especially as a success.
    if (cancelledByCaller || input.signal?.aborted || now() >= deadline) {
      controller.abort();
      const failureCategory = cancelledByCaller || input.signal?.aborted ? "process" : "timeout";
      history.push({ methodKey: method.methodKey, status: "interrupted", failureCategory });
      return { status: "stopped", attempts: attempted, recoveries, history, stopReason: failureCategory === "timeout" ? "time_limit_exhausted_uncertain" : "cancelled_uncertain" };
    }
    history.push({ methodKey: method.methodKey, status: outcome.status, failureCategory: outcome.failureCategory });
    if (outcome.status === "succeeded") return { status: "succeeded", attempts: attempted, recoveries, history, stopReason: "verified_success", resultDigest: outcome.resultDigest };
    if (outcome.status === "interrupted") return { status: "stopped", attempts: attempted, recoveries, history, stopReason: "interrupted_uncertain" };
    lastFailure = outcome.failureCategory ?? outcome.status;
  }
  return { status: "stopped", attempts: attempted, recoveries, history, stopReason: attempted >= input.budget.maxAttempts ? "attempt_budget_exhausted" : recoveries >= input.budget.maxRecoveryAttempts ? "recovery_budget_exhausted" : `methods_exhausted:${lastFailure}` };
}
