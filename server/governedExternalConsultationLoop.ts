import crypto from "node:crypto";
import { cloneImmutableConsultationContract, consultationContractDigest, consultantEvidenceDigest, type ConsultationContract, type ConsultantResult } from "./governedExternalConsultation";

export type ConsultationRoundStatus = "planned" | "submitted" | "accepted" | "rejected" | "failed" | "interrupted" | "uncertain";
export type ConsultationRound = {
  round: number;
  status: ConsultationRoundStatus;
  consultantId: string;
  requestDigest: string;
  result?: ConsultantResult;
  decision?: "accept" | "reject";
  decisionReason?: string;
  startedAt: string;
  finishedAt?: string;
};
export type ConsultationRecord = {
  contract: ConsultationContract;
  contractDigest: string;
  idempotencyKey?: string;
  status: "running" | "accepted" | "stopped" | "failed" | "interrupted" | "uncertain";
  rounds: ConsultationRound[];
  acceptedEvidenceDigest?: string;
  stopReason?: string;
  updatedAt: string;
};
export type ConsultationStore = { create(record: ConsultationRecord): Promise<void>; update(record: ConsultationRecord): Promise<void> };
export type ConsultationProvider = (input: { contract: ConsultationContract; consultantId: string; round: number; priorResults: ConsultantResult[]; signal: AbortSignal }) => Promise<ConsultantResult>;
export type ConsultationVerifier = (input: { contract: ConsultationContract; result: ConsultantResult; round: number }) => Promise<{ accepted: boolean; reason: string }>;
export type ConsultationMemoryRecorder = (input: { contract: ConsultationContract; result: ConsultantResult; round: number; decision: "accepted" | "rejected" }) => Promise<void>;

const MAX_ROUNDS = 3;
const MAX_REASON_LENGTH = 500;
function digest(value: unknown) { return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function cloneResult(result: ConsultantResult): ConsultantResult { return JSON.parse(JSON.stringify(result)) as ConsultantResult; }
function boundedReason(value: string) { return value.trim().slice(0, MAX_REASON_LENGTH) || "No decision reason was supplied."; }
function now() { return new Date().toISOString(); }
function assertUnchangedContract(record: ConsultationRecord, contract: ConsultationContract) {
  if (record.contractDigest !== consultationContractDigest(record.contract) || record.contractDigest !== consultationContractDigest(contract)) throw new Error("Consultation contract changed during the adviser loop.");
}

export async function runGovernedConsultationLoop(input: {
  contract: ConsultationContract;
  consultantId: string;
  store: ConsultationStore;
  provider: ConsultationProvider;
  verifier: ConsultationVerifier;
  recordMemory?: ConsultationMemoryRecorder;
  idempotencyKey?: string;
  maxRounds?: number;
  signal?: AbortSignal;
}): Promise<ConsultationRecord> {
  const contract = cloneImmutableConsultationContract(input.contract);
  const contractDigest = consultationContractDigest(contract);
  if (!contract.allowedConsultants.includes(input.consultantId)) throw new Error("Consultant is not allowlisted by the immutable contract.");
  const maxRounds = input.maxRounds ?? MAX_ROUNDS;
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > MAX_ROUNDS) throw new Error("Consultation round budget is outside the bounded limit.");
  const record: ConsultationRecord = { contract, contractDigest, idempotencyKey: input.idempotencyKey?.trim().slice(0, 200), status: "running", rounds: [], updatedAt: now() };
  const persist = async () => { assertUnchangedContract(record, contract); await input.store.update(record); assertUnchangedContract(record, contract); };
  await input.store.create(record);
  assertUnchangedContract(record, contract);
  const priorResults: ConsultantResult[] = [];

  for (let round = 1; round <= maxRounds; round += 1) {
    if (input.signal?.aborted) {
      record.status = "interrupted"; record.stopReason = "Owner or runtime cancellation interrupted the consultation before the next provider call."; record.updatedAt = now(); await persist(); return record;
    }
    assertUnchangedContract(record, contract);
    const roundRecord: ConsultationRound = { round, status: "planned", consultantId: input.consultantId, requestDigest: digest({ consultationId: contract.consultationId, goalDigest: contract.goalDigest, consultantId: input.consultantId, round, priorEvidence: priorResults.map(result => result.evidenceDigest) }), startedAt: now() };
    record.rounds.push(roundRecord); record.updatedAt = roundRecord.startedAt; await persist();
    try {
      if (input.signal?.aborted) throw new Error("Consultation interrupted before provider submission.");
      roundRecord.status = "submitted"; record.updatedAt = now(); await persist();
      const result = await input.provider({ contract, consultantId: input.consultantId, round, priorResults: priorResults.map(cloneResult), signal: input.signal ?? new AbortController().signal });
      assertUnchangedContract(record, contract);
      if (input.signal?.aborted) {
        roundRecord.status = "interrupted"; roundRecord.decisionReason = "Consultation interrupted: provider returned after cancellation; the result was not verified or accepted."; roundRecord.finishedAt = now(); record.status = "interrupted"; record.stopReason = roundRecord.decisionReason; record.updatedAt = now(); await persist(); return record;
      }
      if (result.goalDigest !== contract.goalDigest || result.consultantId !== input.consultantId || result.externalSideEffects !== false || result.evidenceDigest !== consultantEvidenceDigest(contract, result)) throw new Error("Provider result failed immutable provenance or evidence-digest checks.");
      if (input.signal?.aborted) throw new Error("Consultation interrupted before independent verification.");
      const decision = await input.verifier({ contract, result: cloneResult(result), round });
      if (input.signal?.aborted) throw new Error("Consultation interrupted after independent verification.");
      roundRecord.result = cloneResult(result); roundRecord.decision = decision.accepted ? "accept" : "reject"; roundRecord.decisionReason = boundedReason(decision.reason); roundRecord.finishedAt = now(); roundRecord.status = decision.accepted ? "accepted" : "rejected"; priorResults.push(cloneResult(result));
      if (input.recordMemory) {
        if (input.signal?.aborted) throw new Error("Consultation interrupted before memory recording.");
        await input.recordMemory({ contract, result: cloneResult(result), round, decision: decision.accepted ? "accepted" : "rejected" });
        if (input.signal?.aborted) throw new Error("Consultation interrupted after memory recording.");
      }
      if (decision.accepted) { record.status = "accepted"; record.acceptedEvidenceDigest = result.evidenceDigest; record.stopReason = "Independent Ryze verification accepted the bounded adviser result."; record.updatedAt = now(); await persist(); return record; }
      record.updatedAt = now(); await persist();
    } catch (error) {
      const interrupted = input.signal?.aborted || (error instanceof Error && error.message.includes("interrupted"));
      const deterministicFailure = error instanceof Error && /provenance|evidence-digest|immutable/i.test(error.message);
      roundRecord.status = interrupted ? "interrupted" : roundRecord.status === "submitted" && !deterministicFailure ? "uncertain" : "failed";
      roundRecord.decisionReason = boundedReason(error instanceof Error ? error.message : "Provider or verifier failure."); roundRecord.finishedAt = now(); record.status = interrupted ? "interrupted" : roundRecord.status === "uncertain" ? "uncertain" : "failed"; record.stopReason = roundRecord.decisionReason; record.updatedAt = now(); await persist(); return record;
    }
  }
  record.status = "stopped"; record.stopReason = "The bounded consultation round budget was exhausted without independent acceptance."; record.updatedAt = now(); await persist(); return record;
}
