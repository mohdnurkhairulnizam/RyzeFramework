import type Database from "better-sqlite3";
import { consultationContractDigest, consultantEvidenceDigest, type ConsultationContract } from "./governedExternalConsultation";
import { getSqliteDatabase } from "./db";
import type { ConsultationRecord, ConsultationStore } from "./governedExternalConsultationLoop";

const allowedTransitions: Record<string, Set<string>> = {
  running: new Set(["running", "accepted", "stopped", "failed", "interrupted", "uncertain"]),
  uncertain: new Set(["uncertain", "interrupted", "failed"]),
  accepted: new Set(["accepted"]), stopped: new Set(["stopped"]), failed: new Set(["failed"]), interrupted: new Set(["interrupted"]),
};

export async function createSQLiteConsultationStore() { return new SQLiteConsultationStore(await getSqliteDatabase()); }
function ownerIdFromScope(ownerScope: string) { const match = /^owner:(\d+)$/.exec(ownerScope); if (!match) throw new Error("Consultation owner scope is invalid."); return Number(match[1]); }
function serialize(value: unknown) { return JSON.stringify(value); }
function validateRounds(record: ConsultationRecord) {
  if (!Array.isArray(record.rounds) || record.rounds.length > 3) throw new Error("Stored consultation rounds exceed the budget.");
  record.rounds.forEach((round, index) => {
    if (round.round !== index + 1 || round.round < 1 || round.round > 3) throw new Error("Stored consultation round ordering is invalid.");
    if (round.consultantId !== record.contract.allowedConsultants.find(consultant => consultant === round.consultantId)) throw new Error("Stored consultation round consultant is not allowlisted.");
    if (round.result) {
      if (round.result.consultantId !== round.consultantId || round.result.goalDigest !== record.contract.goalDigest || round.result.externalSideEffects !== false || round.result.evidenceDigest !== consultantEvidenceDigest(record.contract, round.result)) throw new Error("Stored consultation round evidence digest is invalid.");
    }
    if (["accepted", "rejected"].includes(round.status) && !round.result) throw new Error("Stored decided consultation round has no result.");
  });
  const accepted = record.rounds.filter(round => round.status === "accepted");
  if (record.status === "accepted" && (accepted.length !== 1 || record.acceptedEvidenceDigest !== accepted[0].result?.evidenceDigest)) throw new Error("Stored accepted consultation evidence is inconsistent.");
  if (record.status !== "accepted" && record.acceptedEvidenceDigest) throw new Error("Non-accepted consultation cannot retain accepted evidence.");
}
function parseRecord(row: Record<string, unknown>, sqlite: Database.Database): ConsultationRecord {
  const contract = JSON.parse(String(row.contract)) as ConsultationContract;
  const record: ConsultationRecord = { contract, contractDigest: String(row.contractDigest), idempotencyKey: row.idempotencyKey ? String(row.idempotencyKey) : undefined, status: String(row.status) as ConsultationRecord["status"], rounds: JSON.parse(String(row.rounds)), acceptedEvidenceDigest: row.acceptedEvidenceDigest ? String(row.acceptedEvidenceDigest) : undefined, stopReason: row.stopReason ? String(row.stopReason) : undefined, updatedAt: new Date(Number(row.updatedAt)).toISOString() };
  if (record.contractDigest !== consultationContractDigest(contract)) throw new Error("Stored consultation contract digest does not match its contract snapshot.");
  if (String(row.ownerScope) !== contract.ownerScope || String(row.parentTaskId) !== contract.parentTaskId || String(row.consultationId) !== contract.consultationId) throw new Error("Stored consultation binding does not match its contract snapshot.");
  const ownerId = ownerIdFromScope(contract.ownerScope);
  const task = sqlite.prepare("SELECT userId FROM ryze_tasks WHERE id = ?").get(contract.parentTaskId) as { userId: number } | undefined;
  if (!task || task.userId !== ownerId || Number(row.ownerId) !== ownerId) throw new Error("Stored consultation parent task is not owned by the consultation owner.");
  validateRounds(record);
  return record;
}

export class SQLiteConsultationStore implements ConsultationStore {
  constructor(private readonly sqlite: Database.Database) {}
  async create(record: ConsultationRecord) {
    const ownerId = ownerIdFromScope(record.contract.ownerScope);
    if (record.contractDigest !== consultationContractDigest(record.contract)) throw new Error("Consultation contract digest is invalid.");
    validateRounds(record);
    try {
      this.sqlite.prepare(`INSERT INTO ryze_external_consultations (consultationId, ownerId, parentTaskId, ownerScope, contractDigest, contract, idempotencyKey, status, rounds, acceptedEvidenceDigest, stopReason) VALUES (@consultationId, @ownerId, @parentTaskId, @ownerScope, @contractDigest, @contract, @idempotencyKey, @status, @rounds, @acceptedEvidenceDigest, @stopReason)`).run({ consultationId: record.contract.consultationId, ownerId, parentTaskId: record.contract.parentTaskId, ownerScope: record.contract.ownerScope, contractDigest: record.contractDigest, contract: serialize(record.contract), idempotencyKey: record.idempotencyKey ?? null, status: record.status, rounds: serialize(record.rounds), acceptedEvidenceDigest: record.acceptedEvidenceDigest ?? null, stopReason: record.stopReason ?? null });
    } catch (error) { if (error instanceof Error && /UNIQUE|constraint/i.test(error.message)) throw new Error("Consultation already exists for this owner/task or start request; refusing duplicate execution."); throw error; }
  }
  async update(record: ConsultationRecord) {
    const ownerId = ownerIdFromScope(record.contract.ownerScope);
    if (record.contractDigest !== consultationContractDigest(record.contract)) throw new Error("Consultation contract digest is invalid.");
    validateRounds(record);
    this.sqlite.transaction(() => {
      const row = this.sqlite.prepare("SELECT * FROM ryze_external_consultations WHERE consultationId = ? AND ownerId = ?").get(record.contract.consultationId, ownerId) as Record<string, unknown> | undefined;
      if (!row) throw new Error("Consultation record was not found for its owner.");
      const existing = parseRecord(row, this.sqlite);
      if (existing.contractDigest !== record.contractDigest || existing.contract.parentTaskId !== record.contract.parentTaskId || existing.idempotencyKey !== record.idempotencyKey) throw new Error("Consultation update binding mismatch.");
      if (!allowedTransitions[existing.status]?.has(record.status)) throw new Error(`Invalid consultation state transition: ${existing.status} -> ${record.status}.`);
      this.sqlite.prepare("UPDATE ryze_external_consultations SET status = @status, rounds = @rounds, acceptedEvidenceDigest = @acceptedEvidenceDigest, stopReason = @stopReason, updatedAt = unixepoch() * 1000 WHERE consultationId = @consultationId AND ownerId = @ownerId AND contractDigest = @contractDigest AND status = @oldStatus").run({ status: record.status, rounds: serialize(record.rounds), acceptedEvidenceDigest: record.acceptedEvidenceDigest ?? null, stopReason: record.stopReason ?? null, consultationId: record.contract.consultationId, ownerId, contractDigest: record.contractDigest, oldStatus: existing.status });
    })();
  }
  get(ownerId: number, consultationId: string) { const row = this.sqlite.prepare("SELECT * FROM ryze_external_consultations WHERE consultationId = ? AND ownerId = ?").get(consultationId, ownerId) as Record<string, unknown> | undefined; return row ? parseRecord(row, this.sqlite) : null; }
  getByIdempotencyKey(ownerId: number, idempotencyKey: string) { const row = this.sqlite.prepare("SELECT * FROM ryze_external_consultations WHERE ownerId = ? AND idempotencyKey = ?").get(ownerId, idempotencyKey) as Record<string, unknown> | undefined; return row ? parseRecord(row, this.sqlite) : null; }
  reconcile(ownerId: number) {
    const rows = this.sqlite.prepare("SELECT * FROM ryze_external_consultations WHERE ownerId = ? AND status IN ('running','uncertain')").all(ownerId) as Array<Record<string, unknown>>;
    const interrupted: string[] = [];
    this.sqlite.transaction(() => { for (const row of rows) { const record = parseRecord(row, this.sqlite); this.sqlite.prepare("UPDATE ryze_external_consultations SET status = 'interrupted', stopReason = ?, updatedAt = unixepoch() * 1000 WHERE consultationId = ? AND ownerId = ? AND status IN ('running','uncertain')").run("Restart reconciliation interrupted the consultation; no provider request was blindly replayed.", record.contract.consultationId, ownerId); interrupted.push(record.contract.consultationId); } })();
    return interrupted;
  }
}
