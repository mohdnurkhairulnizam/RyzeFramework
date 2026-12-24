import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { RyzeTaskContract } from "./ryzePlanner";

export const RYZE_PLANNER_SUBTASK_STATES = ["PLANNED", "RUNNING", "COMPLETED", "FAILED", "BLOCKED", "CANCELLED", "INTERRUPTED"] as const;
export type RyzePlannerSubtaskState = typeof RYZE_PLANNER_SUBTASK_STATES[number];

const transitions: Record<RyzePlannerSubtaskState, ReadonlySet<RyzePlannerSubtaskState>> = {
  PLANNED: new Set<RyzePlannerSubtaskState>(["RUNNING", "BLOCKED", "CANCELLED"]),
  RUNNING: new Set<RyzePlannerSubtaskState>(["COMPLETED", "FAILED", "BLOCKED", "CANCELLED", "INTERRUPTED"]),
  FAILED: new Set<RyzePlannerSubtaskState>(["RUNNING", "BLOCKED", "CANCELLED"]),
  COMPLETED: new Set<RyzePlannerSubtaskState>(), BLOCKED: new Set<RyzePlannerSubtaskState>(), CANCELLED: new Set<RyzePlannerSubtaskState>(), INTERRUPTED: new Set<RyzePlannerSubtaskState>(["RUNNING", "BLOCKED"]),
};
const digestPattern = /^[a-f0-9]{64}$/;
function safeFailure(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ")
    .replace(/\b(?:Bearer\s+)?(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/gi, "[redacted]")
    .replace(/\b(api[_ -]?key|token|password|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]").trim().slice(0, 500);
}

export class SQLiteRyzePlannerSubtaskStore {
  constructor(private readonly sqlite: Database.Database, private readonly now: () => number = Date.now) {}

  create(input: { contract: RyzeTaskContract; contractDigest: string; subtaskId: string; openCodeSessionId: string }) {
    const contract = input.contract;
    const subtask = contract.subtasks.find(item => item.id === input.subtaskId);
    if (!subtask || !digestPattern.test(input.contractDigest) || !/^[A-Za-z0-9_-]{8,100}$/.test(input.openCodeSessionId)) throw new Error("Planner specialist assignment binding is invalid.");
    const runId = randomUUID();
    const at = this.now();
    this.sqlite.prepare(`INSERT INTO ryze_planner_subtask_runs
      (runId, contractId, ownerId, taskId, ryzeSessionId, subtaskId, specialistRole, dependenciesJson, openCodeSessionId, status, attemptNumber, resultDigest, failureReason, createdAt, updatedAt)
      SELECT @runId, pc.contractId, pc.ownerId, pc.taskId, pc.sessionId, @subtaskId, @specialistRole, @dependenciesJson, @openCodeSessionId, 'PLANNED', 0, NULL, NULL, @at, @at
      FROM ryze_planner_contracts pc
      WHERE pc.ownerId = @ownerId AND pc.taskId = @taskId AND pc.sessionId = @sessionId AND pc.contractDigest = @contractDigest AND pc.status = 'PREPARED'`)
      .run({ runId, ownerId: contract.ownerId, taskId: contract.taskId, sessionId: contract.sessionId, contractDigest: input.contractDigest, subtaskId: subtask.id, specialistRole: subtask.specialist, dependenciesJson: JSON.stringify(subtask.dependsOn), openCodeSessionId: input.openCodeSessionId, at });
    const row = this.sqlite.prepare("SELECT * FROM ryze_planner_subtask_runs WHERE runId = ?").get(runId);
    if (!row) throw new Error("Planner specialist assignment was not durably created against the prepared contract.");
    return row;
  }

  transition(input: { ownerId: number; contractId: string; subtaskId: string; expected: RyzePlannerSubtaskState; status: RyzePlannerSubtaskState; resultDigest?: string; failureReason?: string }) {
    if (!transitions[input.expected].has(input.status)) throw new Error(`Invalid planner specialist transition ${input.expected} -> ${input.status}.`);
    if (input.status === "COMPLETED" && !input.resultDigest) throw new Error("Completed specialist work requires a valid result digest.");
    if (input.resultDigest && !digestPattern.test(input.resultDigest)) throw new Error("Planner specialist result digest is invalid.");
    const existing = this.sqlite.prepare(`SELECT attemptNumber FROM ryze_planner_subtask_runs WHERE ownerId = ? AND contractId = ? AND subtaskId = ? AND status = ?`).get(input.ownerId, input.contractId, input.subtaskId, input.expected) as { attemptNumber: number } | undefined;
    if (!existing) throw new Error("Planner specialist assignment was not in the expected owner-bound state.");
    const attemptNumber = input.status === "RUNNING" ? Number(existing.attemptNumber) + 1 : Number(existing.attemptNumber);
    if (attemptNumber > 2) throw new Error("Planner specialist retry budget is exhausted.");
    const status = input.status;
    const failureReason = ["FAILED", "BLOCKED", "CANCELLED", "INTERRUPTED"].includes(status) ? safeFailure(input.failureReason ?? "Specialist work did not complete.") : null;
    if (failureReason !== null && !failureReason) throw new Error("A bounded specialist failure reason is required.");
    const result = this.sqlite.prepare(`UPDATE ryze_planner_subtask_runs SET status = ?, attemptNumber = ?, resultDigest = ?, failureReason = ?, updatedAt = ?
      WHERE ownerId = ? AND contractId = ? AND subtaskId = ? AND status = ?`)
      .run(status, attemptNumber, status === "COMPLETED" ? input.resultDigest ?? null : null, failureReason, this.now(), input.ownerId, input.contractId, input.subtaskId, input.expected);
    if (result.changes !== 1) throw new Error("Planner specialist transition lost its compare-and-set race.");
    return this.sqlite.prepare("SELECT * FROM ryze_planner_subtask_runs WHERE ownerId = ? AND contractId = ? AND subtaskId = ?").get(input.ownerId, input.contractId, input.subtaskId);
  }

  get(ownerId: number, openCodeSessionId: string) {
    return this.sqlite.prepare("SELECT * FROM ryze_planner_subtask_runs WHERE ownerId = ? AND openCodeSessionId = ?").get(ownerId, openCodeSessionId) ?? null;
  }

  reconcile(ownerId: number) {
    return this.sqlite.prepare("UPDATE ryze_planner_subtask_runs SET status = 'INTERRUPTED', failureReason = ?, updatedAt = ? WHERE ownerId = ? AND status = 'RUNNING'")
      .run("Application restart interrupted uncertain specialist work; no automatic replay.", this.now(), ownerId).changes;
  }
}

export function reconcileRyzePlannerSubtasksOnStartup(sqlite: Database.Database, now: number = Date.now()) {
  return sqlite.prepare(`UPDATE ryze_planner_subtask_runs
    SET status = CASE WHEN status = 'RUNNING' THEN 'INTERRUPTED' ELSE 'BLOCKED' END,
        failureReason = CASE WHEN status = 'RUNNING' THEN 'Application restart interrupted uncertain specialist work; no automatic replay.' ELSE 'Application restart prevented undispatched specialist work from being replayed.' END,
        updatedAt = ?
    WHERE status IN ('PLANNED','RUNNING')`).run(now).changes;
}
