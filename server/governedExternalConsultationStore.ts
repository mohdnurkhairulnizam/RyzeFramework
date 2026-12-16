import type Database from "better-sqlite3";
import { getSqliteDatabase } from "./db";
import { consultationContractDigest, type ConsultationContract } from "./governedExternalConsultation";
import type { ConsultationRecord, ConsultationStore } from "./governedExternalConsultationLoop";

const allowedTransitions: Record<string, Set<string>> = {
  running: new Set(["running", "accepted", "stopped", "failed", "interrupted", "uncertain"]),
  uncertain: new Set(["uncertain", "interrupted", "failed"]),
  accepted: new Set(["accepted"]),
  stopped: new Set(["stopped"]),
  failed: new Set(["failed"]),
  interrupted: new Set(["interrupted"]),
};

export async function createSQLiteConsultationStore() {
  return new SQLiteConsultationStore(await getSqliteDatabase());
}

function ownerIdFromScope(ownerScope: string) {
  const match = /^owner:(\d+)$/.exec(ownerScope);
  if (!match) throw new Error("Consultation owner scope is invalid.");
  return Number(match[1]);
}
function serialize(value: unknown) { return JSON.stringify(value); }
function parseRecord(row: Record<string, unknown>): ConsultationRecord {
  const contract = JSON.parse(String(row.contract)) as ConsultationContract;
  const rounds = JSON.parse(String(row.rounds));
  const record: ConsultationRecord = {
    contract,
    contractDigest: String(row.contractDigest),
    status: String(row.status) as ConsultationRecord["status"],
    rounds,
    acceptedEvidenceDigest: row.acceptedEvidenceDigest ? String(row.acceptedEvidenceDigest) : undefined,
    stopReason: row.stopReason ? String(row.stopReason) : undefined,
    updatedAt: new Date(Number(row.updatedAt)).toISOString(),
  };
  if (record.contractDigest !== consultationContractDigest(contract)) throw new Error("Stored consultation contract digest does not match its contract snapshot.");
  if (String(row.ownerScope) !== contract.ownerScope || String(row.parentTaskId) !== contract.parentTaskId || String(row.consultationId) !== contract.consultationId) throw new Error("Stored consultation binding does not match its contract snapshot.");
  return record;
}

export class SQLiteConsultationStore implements ConsultationStore {
  constructor(private readonly sqlite: Database.Database) {}

  async create(record: ConsultationRecord) {
    const ownerId = ownerIdFromScope(record.contract.ownerScope);
    if (record.contractDigest !== consultationContractDigest(record.contract)) throw new Error("Consultation contract digest is invalid.");
    const insert = this.sqlite.prepare(`INSERT INTO ryze_external_consultations
      (consultationId, ownerId, parentTaskId, ownerScope, contractDigest, contract, status, rounds, acceptedEvidenceDigest, stopReason)
      VALUES (@consultationId, @ownerId, @parentTaskId, @ownerScope, @contractDigest, @contract, @status, @rounds, @acceptedEvidenceDigest, @stopReason)`);
    try {
      insert.run({ consultationId: record.contract.consultationId, ownerId, parentTaskId: record.contract.parentTaskId, ownerScope: record.contract.ownerScope, contractDigest: record.contractDigest, contract: serialize(record.contract), status: record.status, rounds: serialize(record.rounds), acceptedEvidenceDigest: record.acceptedEvidenceDigest ?? null, stopReason: record.stopReason ?? null });
    } catch (error) {
      if (error instanceof Error && /UNIQUE|constraint/i.test(error.message)) throw new Error("Consultation already exists; refusing duplicate execution.");
      throw error;
    }
  }

  async update(record: ConsultationRecord) {
    const ownerId = ownerIdFromScope(record.contract.ownerScope);
    if (record.contractDigest !== consultationContractDigest(record.contract)) throw new Error("Consultation contract digest is invalid.");
    const transaction = this.sqlite.transaction(() => {
      const row = this.sqlite.prepare("SELECT * FROM ryze_external_consultations WHERE consultationId = ? AND ownerId = ?").get(record.contract.consultationId, ownerId) as Record<string, unknown> | undefined;
      if (!row) throw new Error("Consultation record was not found for its owner.");
      const existing = parseRecord(row);
      if (existing.contractDigest !== record.contractDigest || existing.contract.parentTaskId !== record.contract.parentTaskId) throw new Error("Consultation update binding mismatch.");
      if (!allowedTransitions[existing.status]?.has(record.status)) throw new Error(`Invalid consultation state transition: ${existing.status} -> ${record.status}.`);
      this.sqlite.prepare(`UPDATE ryze_external_consultations SET status = @status, rounds = @rounds, acceptedEvidenceDigest = @acceptedEvidenceDigest, stopReason = @stopReason, updatedAt = unixepoch() * 1000 WHERE consultationId = @consultationId AND ownerId = @ownerId AND contractDigest = @contractDigest`).run({ status: record.status, rounds: serialize(record.rounds), acceptedEvidenceDigest: record.acceptedEvidenceDigest ?? null, stopReason: record.stopReason ?? null, consultationId: record.contract.consultationId, ownerId, contractDigest: record.contractDigest });
    });
    transaction();
  }

  get(ownerId: number, consultationId: string) {
    const row = this.sqlite.prepare("SELECT * FROM ryze_external_consultations WHERE consultationId = ? AND ownerId = ?").get(consultationId, ownerId) as Record<string, unknown> | undefined;
    return row ? parseRecord(row) : null;
  }

  reconcile(ownerId: number) {
    const rows = this.sqlite.prepare("SELECT * FROM ryze_external_consultations WHERE ownerId = ? AND status IN ('running','uncertain')").all(ownerId) as Array<Record<string, unknown>>;
    const interrupted: string[] = [];
    const transaction = this.sqlite.transaction(() => {
      for (const row of rows) {
        const record = parseRecord(row);
        this.sqlite.prepare("UPDATE ryze_external_consultations SET status = 'interrupted', stopReason = ?, updatedAt = unixepoch() * 1000 WHERE consultationId = ? AND ownerId = ? AND status IN ('running','uncertain')").run("Restart reconciliation interrupted the consultation; no provider request was blindly replayed.", record.contract.consultationId, ownerId);
        interrupted.push(record.contract.consultationId);
      }
    });
    transaction();
    return interrupted;
  }
}
