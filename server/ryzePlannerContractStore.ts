import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { RyzeTaskContract } from "./ryzePlanner";

export const RYZE_PLANNER_CONTRACT_STATUSES = [
  "PREPARED",
  "DISPATCHED",
  "VERIFIED",
  "INCOMPLETE",
  "BLOCKED",
  "FAILED",
  "CANCELLED",
  "INTERRUPTED",
] as const;

export type RyzePlannerContractStatus = typeof RYZE_PLANNER_CONTRACT_STATUSES[number];
export type RyzePlannerContractRecord = {
  contractId: string;
  ownerId: number;
  taskId: string;
  sessionId: string;
  contractVersion: "ryze-task-contract-v1";
  contractDigest: string;
  plannerProviderProfileId: "freellmapi" | "ollama";
  executorProviderProfileId: "freellmapi";
  contract: RyzeTaskContract;
  status: RyzePlannerContractStatus;
  verificationEvidenceDigest: string | null;
  stopReason: string | null;
  createdAt: number;
  updatedAt: number;
};

export type RyzePlannerContractTransition = {
  ownerId: number;
  contractId: string;
  contractDigest: string;
  expectedStatus: RyzePlannerContractStatus;
  status: RyzePlannerContractStatus;
  verificationEvidenceDigest?: string;
  stopReason?: string;
};

const allowedTransitions: Record<RyzePlannerContractStatus, ReadonlySet<RyzePlannerContractStatus>> = {
  PREPARED: new Set<RyzePlannerContractStatus>(["DISPATCHED", "BLOCKED", "FAILED", "CANCELLED", "INTERRUPTED"]),
  DISPATCHED: new Set<RyzePlannerContractStatus>(["VERIFIED", "INCOMPLETE", "BLOCKED", "FAILED", "CANCELLED", "INTERRUPTED"]),
  VERIFIED: new Set(),
  INCOMPLETE: new Set(),
  BLOCKED: new Set(),
  FAILED: new Set(),
  CANCELLED: new Set(),
  INTERRUPTED: new Set(),
};

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function validDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function assertOwnerId(ownerId: number) {
  if (!Number.isSafeInteger(ownerId) || ownerId < 1) throw new Error("Planner contract owner binding is invalid.");
}

function validateContract(contract: RyzeTaskContract, ownerId: number, taskId: string, sessionId: string, contractDigest: string) {
  const expectedKeys = [
    "objective", "userIntent", "deliverables", "subtasks", "inputs", "constraints", "acceptanceCriteria", "escalation",
    "contractVersion", "ownerId", "taskId", "sessionId", "providerProfileId", "executorProviderProfileId", "permissions", "workspace", "limits", "escalationPolicy",
  ].sort();
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) throw new Error("Planner contract snapshot is not an object.");
  if (JSON.stringify(Object.keys(contract).sort()) !== JSON.stringify(expectedKeys)) throw new Error("Planner contract snapshot has an invalid field set.");
  if (contract.contractVersion !== "ryze-task-contract-v1" || contract.ownerId !== ownerId || contract.taskId !== taskId || contract.sessionId !== sessionId) throw new Error("Planner contract identity binding does not match its durable record.");
  if (contract.providerProfileId !== "freellmapi" && contract.providerProfileId !== "ollama") throw new Error("Planner contract provider profile is invalid.");
  if (contract.executorProviderProfileId !== "freellmapi" || JSON.stringify(contract.permissions) !== JSON.stringify(["ryze-live-tool-registry"]) || contract.workspace?.boundary !== "opencode-owner-session" || contract.workspace?.paths !== "defined-by-each-approved-ryze-tool" || JSON.stringify(contract.limits) !== JSON.stringify({ maxSubtasks: 4, maxDeliverables: 3, maxPromptChars: 32000, maxProviderOutputChars: 16000 }) || contract.escalationPolicy !== "block-with-reason") throw new Error("Planner contract permission, workspace, provider, or limit boundary is invalid.");
  if (!validDigest(contractDigest) || sha256(JSON.stringify(contract)) !== contractDigest) throw new Error("Planner contract snapshot digest does not match its durable record.");
  if (JSON.stringify(contract).length > 12_000) throw new Error("Planner contract snapshot exceeds its storage bound.");
}

function safeStopReason(value: string | undefined) {
  const normalized = (value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/\b(?:Bearer\s+)?sk-[A-Za-z0-9_-]{12,}\b/gi, "[redacted]")
    .replace(/\b(api[_ -]?key|token|password|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]");
  if (!normalized) throw new Error("A bounded stop reason is required for a non-success planner contract outcome.");
  return normalized.slice(0, 500);
}

function validateBinding(sqlite: Database.Database, ownerId: number, taskId: string, sessionId: string) {
  const row = sqlite.prepare(`SELECT t.userId AS taskOwnerId, t.sessionId AS taskSessionId, s.userId AS sessionOwnerId
    FROM ryze_tasks t JOIN ryze_sessions s ON s.id = t.sessionId WHERE t.id = ?`).get(taskId) as { taskOwnerId: number; taskSessionId: string; sessionOwnerId: number } | undefined;
  if (!row || Number(row.taskOwnerId) !== ownerId || Number(row.sessionOwnerId) !== ownerId || row.taskSessionId !== sessionId) throw new Error("Planner contract owner/task/session binding does not match the durable task and session records.");
}

function fromRow(sqlite: Database.Database, row: Record<string, unknown>): RyzePlannerContractRecord {
  const contract = JSON.parse(String(row.contractJson)) as RyzeTaskContract;
  const record: RyzePlannerContractRecord = {
    contractId: String(row.contractId),
    ownerId: Number(row.ownerId),
    taskId: String(row.taskId),
    sessionId: String(row.sessionId),
    contractVersion: String(row.contractVersion) as RyzePlannerContractRecord["contractVersion"],
    contractDigest: String(row.contractDigest),
    plannerProviderProfileId: String(row.plannerProviderProfileId) as RyzePlannerContractRecord["plannerProviderProfileId"],
    executorProviderProfileId: String(row.executorProviderProfileId) as "freellmapi",
    contract,
    status: String(row.status) as RyzePlannerContractStatus,
    verificationEvidenceDigest: row.verificationEvidenceDigest == null ? null : String(row.verificationEvidenceDigest),
    stopReason: row.stopReason == null ? null : String(row.stopReason),
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
  };
  assertOwnerId(record.ownerId);
  if (!RYZE_PLANNER_CONTRACT_STATUSES.includes(record.status)) throw new Error("Stored planner contract status is invalid.");
  validateContract(record.contract, record.ownerId, record.taskId, record.sessionId, record.contractDigest);
  if (record.contractVersion !== record.contract.contractVersion || record.plannerProviderProfileId !== record.contract.providerProfileId || record.executorProviderProfileId !== record.contract.executorProviderProfileId) throw new Error("Stored planner contract profile columns do not match its contract snapshot.");
  if (record.status === "VERIFIED" ? !validDigest(record.verificationEvidenceDigest) : record.verificationEvidenceDigest !== null) throw new Error("Stored planner verification evidence is inconsistent with its lifecycle status.");
  if (["PREPARED", "DISPATCHED"].includes(record.status) && record.stopReason !== null) throw new Error("Active planner contract cannot carry a terminal stop reason.");
  if (["INCOMPLETE", "BLOCKED", "FAILED", "CANCELLED", "INTERRUPTED"].includes(record.status) && (!record.stopReason || record.stopReason.length > 500)) throw new Error("Terminal planner contract requires a bounded stop reason.");
  validateBinding(sqlite, record.ownerId, record.taskId, record.sessionId);
  return record;
}

export class SQLiteRyzePlannerContractStore {
  constructor(private readonly sqlite: Database.Database, private readonly now: () => number = Date.now) {}

  create(input: { contract: RyzeTaskContract; contractDigest: string }): RyzePlannerContractRecord {
    const { contract, contractDigest } = input;
    assertOwnerId(contract.ownerId);
    validateContract(contract, contract.ownerId, contract.taskId, contract.sessionId, contractDigest);
    validateBinding(this.sqlite, contract.ownerId, contract.taskId, contract.sessionId);
    const contractId = randomUUID();
    try {
      this.sqlite.prepare(`INSERT INTO ryze_planner_contracts
        (contractId, ownerId, taskId, sessionId, contractVersion, contractDigest, plannerProviderProfileId, executorProviderProfileId, contractJson, status, verificationEvidenceDigest, stopReason, createdAt, updatedAt)
        VALUES (@contractId, @ownerId, @taskId, @sessionId, @contractVersion, @contractDigest, @plannerProviderProfileId, @executorProviderProfileId, @contractJson, 'PREPARED', NULL, NULL, @createdAt, @updatedAt)`)
        .run({ contractId, ownerId: contract.ownerId, taskId: contract.taskId, sessionId: contract.sessionId, contractVersion: contract.contractVersion, contractDigest, plannerProviderProfileId: contract.providerProfileId, executorProviderProfileId: contract.executorProviderProfileId, contractJson: JSON.stringify(contract), createdAt: this.now(), updatedAt: this.now() });
    } catch (error) {
      if (error instanceof Error && /UNIQUE|constraint/i.test(error.message)) throw new Error("A Ryze planner contract already exists for this owner/task; refusing replay or duplicate dispatch.");
      throw error;
    }
    const record = this.get(contract.ownerId, contractId);
    if (!record) throw new Error("The durable Ryze planner contract could not be read after creation.");
    return record;
  }

  get(ownerId: number, contractId: string): RyzePlannerContractRecord | null {
    assertOwnerId(ownerId);
    const row = this.sqlite.prepare("SELECT * FROM ryze_planner_contracts WHERE ownerId = ? AND contractId = ?").get(ownerId, contractId) as Record<string, unknown> | undefined;
    return row ? fromRow(this.sqlite, row) : null;
  }

  transition(input: RyzePlannerContractTransition): RyzePlannerContractRecord {
    assertOwnerId(input.ownerId);
    if (!validDigest(input.contractDigest)) throw new Error("Planner contract transition digest is invalid.");
    return this.sqlite.transaction(() => {
      const existing = this.get(input.ownerId, input.contractId);
      if (!existing) throw new Error("Planner contract was not found for this owner.");
      if (existing.contractDigest !== input.contractDigest) throw new Error("Planner contract transition digest binding mismatch.");
      if (existing.status !== input.expectedStatus) throw new Error(`Planner contract status changed before transition: expected ${input.expectedStatus}, found ${existing.status}.`);
      if (!allowedTransitions[existing.status].has(input.status)) throw new Error(`Invalid Ryze planner contract transition: ${existing.status} -> ${input.status}.`);
      const verificationEvidenceDigest = input.status === "VERIFIED" ? input.verificationEvidenceDigest : undefined;
      if (input.status === "VERIFIED" && !validDigest(verificationEvidenceDigest)) throw new Error("Verified planner contract requires a valid evidence digest.");
      const requiresStopReason = ["INCOMPLETE", "BLOCKED", "FAILED", "CANCELLED", "INTERRUPTED"].includes(input.status);
      const stopReason = requiresStopReason ? safeStopReason(input.stopReason) : null;
      const updatedAt = this.now();
      const result = this.sqlite.prepare(`UPDATE ryze_planner_contracts
        SET status = @status, verificationEvidenceDigest = @verificationEvidenceDigest, stopReason = @stopReason, updatedAt = @updatedAt
        WHERE ownerId = @ownerId AND contractId = @contractId AND contractDigest = @contractDigest AND status = @expectedStatus`)
        .run({ status: input.status, verificationEvidenceDigest: verificationEvidenceDigest ?? null, stopReason, updatedAt, ownerId: input.ownerId, contractId: input.contractId, contractDigest: input.contractDigest, expectedStatus: input.expectedStatus });
      if (result.changes !== 1) throw new Error("Planner contract transition lost its compare-and-set race; no state was changed.");
      const updated = this.get(input.ownerId, input.contractId);
      if (!updated) throw new Error("Planner contract disappeared after a state transition.");
      return updated;
    })();
  }

  reconcile(ownerId: number): number {
    assertOwnerId(ownerId);
    const result = this.sqlite.prepare(`UPDATE ryze_planner_contracts
      SET status = 'INTERRUPTED', stopReason = ?, updatedAt = ?
      WHERE ownerId = ? AND status IN ('PREPARED','DISPATCHED')`)
      .run("Restart reconciliation interrupted uncertain work; no provider request is automatically replayed.", this.now(), ownerId);
    return result.changes;
  }
}

export function reconcileRyzePlannerContractsOnStartup(sqlite: Database.Database, now: number = Date.now()) {
  return sqlite.prepare(`UPDATE ryze_planner_contracts
    SET status = 'INTERRUPTED', stopReason = ?, updatedAt = ?
    WHERE status IN ('PREPARED','DISPATCHED')`)
    .run("Application restart interrupted uncertain work; no provider request is automatically replayed.", now);
}
