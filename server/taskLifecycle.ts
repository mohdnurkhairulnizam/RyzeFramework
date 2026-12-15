import { ryzeTasks } from "../drizzle/schema";

export const TASK_LIFECYCLE_STATES = [
  "RECEIVED", "UNDERSTANDING", "PLANNING", "EXECUTING", "OBSERVING", "VERIFYING",
  "CONTINUING", "COMPLETED", "AWAITING_APPROVAL", "BLOCKED", "BUDGET_EXHAUSTED",
  "CANCELLED", "RESPONSE_COMPLETED", "ACTION_COMPLETED",
] as const;
export type TaskLifecycleState = typeof TASK_LIFECYCLE_STATES[number];

export type TaskOutcomeEvidence = {
  kind: "response" | "action" | "task";
  source: string;
  verified: boolean;
  summary: string;
  toolCalls?: number;
  recordedAt: string;
};

export function lifecycleUpdate(input: {
  state: TaskLifecycleState;
  acceptanceCriteria?: string;
  nextAction?: string | null;
  stopReason?: string | null;
  evidence?: TaskOutcomeEvidence;
  responseCompleted?: boolean;
  actionCompleted?: boolean;
  taskCompleted?: boolean;
}): Partial<typeof ryzeTasks.$inferInsert> {
  const update: Partial<typeof ryzeTasks.$inferInsert> = { lifecycleState: input.state };
  if (input.acceptanceCriteria !== undefined) update.acceptanceCriteria = input.acceptanceCriteria.slice(0, 2000);
  if (input.nextAction !== undefined) update.nextAction = input.nextAction?.slice(0, 1000) ?? null;
  if (input.stopReason !== undefined) update.stopReason = input.stopReason?.slice(0, 1000) ?? null;
  if (input.evidence) update.executionEvidence = JSON.stringify(input.evidence).slice(0, 12_000);
  if (input.responseCompleted) update.responseCompletedAt = new Date();
  if (input.actionCompleted) update.actionCompletedAt = new Date();
  if (input.taskCompleted) update.taskCompletedAt = new Date();
  return update;
}

export function responseEvidence(summary: string, source: string, toolCalls = 0): TaskOutcomeEvidence {
  return { kind: "response", source, verified: false, summary: summary.slice(0, 1500), toolCalls, recordedAt: new Date().toISOString() };
}

export function actionEvidence(summary: string, source: string, toolCalls = 1): TaskOutcomeEvidence {
  return { kind: "action", source, verified: true, summary: summary.slice(0, 1500), toolCalls, recordedAt: new Date().toISOString() };
}

export function taskEvidence(summary: string, source: string): TaskOutcomeEvidence {
  return { kind: "task", source, verified: true, summary: summary.slice(0, 1500), recordedAt: new Date().toISOString() };
}

export function isIncompleteModelResponse(text: string) {
  const normalized = text.trim().toLowerCase();
  return /^(let me|i('| wi)?ll|i am going to|i can|one moment|please wait|checking|i('m| am) checking)\b/.test(normalized)
    && !/(done|completed|finished|verified|unable|cannot|can't|blocked|unavailable)/.test(normalized);
}
