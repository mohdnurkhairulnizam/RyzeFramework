import { decideBoundedRetry, type RetryBudget, type RetryOutcome } from "./governedSelfEvolution";

export type GovernedRetryMethod = {
  methodKey: string;
  execute: (input: { attempt: number; recovery: number }) => Promise<{ status: "succeeded" | "failed" | "interrupted"; failureCategory?: string; resultDigest?: string }>;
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
}): Promise<GovernedRetryResult> {
  validateMethods(input.methods);
  if (!Number.isSafeInteger(input.timeLimitSeconds) || input.timeLimitSeconds < 1 || input.timeLimitSeconds > 3600) throw new Error("Governed retry time limit is invalid.");
  const now = input.now ?? Date.now;
  const started = now();
  const history: RetryOutcome[] = [];
  let attempted = input.budget.attempted;
  let recoveries = input.budget.recoveries;
  let lastFailure = "no_attempt";

  for (const method of input.methods) {
    if (now() - started >= input.timeLimitSeconds * 1000) return { status: "stopped", attempts: attempted, recoveries, history, stopReason: "time_limit_exhausted" };
    const decision = decideBoundedRetry({ budget: { ...input.budget, attempted, recoveries }, history, proposedMethodKey: method.methodKey, failureCategory: history.at(-1)?.failureCategory });
    if (!decision.allowed) {
      lastFailure = decision.reason;
      continue;
    }
    attempted += 1;
    const outcome = await method.execute({ attempt: attempted, recovery: recoveries });
    history.push({ methodKey: method.methodKey, status: outcome.status, failureCategory: outcome.failureCategory });
    if (outcome.status === "succeeded") return { status: "succeeded", attempts: attempted, recoveries, history, stopReason: "verified_success", resultDigest: outcome.resultDigest };
    if (outcome.status === "interrupted") recoveries += 1;
    lastFailure = outcome.failureCategory ?? outcome.status;
  }
  return { status: "stopped", attempts: attempted, recoveries, history, stopReason: attempted >= input.budget.maxAttempts ? "attempt_budget_exhausted" : recoveries >= input.budget.maxRecoveryAttempts ? "recovery_budget_exhausted" : `methods_exhausted:${lastFailure}` };
}
