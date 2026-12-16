import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createConsultationContract, consultationContractDigest, validateConsultantResult } from "./governedExternalConsultation";
import { ensureExternalConsultationSchema } from "./db";
import { SQLiteConsultationStore } from "./governedExternalConsultationStore";
import type { ConsultationRecord } from "./governedExternalConsultationLoop";

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON; CREATE TABLE users (id INTEGER PRIMARY KEY); CREATE TABLE ryze_tasks (id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id)); INSERT INTO users VALUES (1); INSERT INTO ryze_tasks VALUES ('task_store_1', 1);");
  ensureExternalConsultationSchema(sqlite);
  return sqlite;
}
function record(): ConsultationRecord {
  const contract = createConsultationContract({ consultationId: "consultation_store_1", ownerScope: "owner:1", parentTaskId: "task_store_1", goal: "Assess a durable migration approach", allowedConsultants: ["approved-provider"] });
  return { contract, contractDigest: consultationContractDigest(contract), status: "running", rounds: [], updatedAt: new Date().toISOString() };
}

describe("durable external consultation store", () => {
  it("persists owner-bound records, rejects duplicate execution, and reconciles restart state", async () => {
    const sqlite = setup();
    const store = new SQLiteConsultationStore(sqlite);
    const initial = record();
    await store.create(initial);
    await expect(store.create(initial)).rejects.toThrow(/already exists/);
    const loaded = store.get(1, initial.contract.consultationId);
    expect(loaded?.contractDigest).toBe(initial.contractDigest);
    await store.update({ ...initial, status: "uncertain", stopReason: "Provider outcome was not established." });
    expect(store.get(1, initial.contract.consultationId)?.status).toBe("uncertain");
    expect(store.reconcile(1)).toEqual([initial.contract.consultationId]);
    expect(store.get(1, initial.contract.consultationId)?.status).toBe("interrupted");
    sqlite.close();
  });

  it("rejects contract tampering and invalid terminal transitions", async () => {
    const sqlite = setup();
    const store = new SQLiteConsultationStore(sqlite);
    const initial = record();
    await store.create(initial);
    const tampered = { ...initial, contract: { ...initial.contract, goal: "changed goal" } };
    await expect(store.update(tampered)).rejects.toThrow(/digest is invalid/);
    const acceptedResult = validateConsultantResult(initial.contract, { ownerScope: initial.contract.ownerScope, parentTaskId: initial.contract.parentTaskId, consultantId: "approved-provider", goalDigest: initial.contract.goalDigest, answer: "bounded accepted result", limitations: ["synthetic"], sources: [] });
    const acceptedRound = { round: 1, status: "accepted" as const, consultantId: "approved-provider", requestDigest: "request-digest", result: acceptedResult, decision: "accept" as const, decisionReason: "independent evidence", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() };
    await store.update({ ...initial, status: "accepted", acceptedEvidenceDigest: acceptedResult.evidenceDigest, rounds: [acceptedRound] });
    await expect(store.update({ ...initial, status: "running" })).rejects.toThrow(/Invalid consultation state transition/);
    sqlite.close();
  });
});
