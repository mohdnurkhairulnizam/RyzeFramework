import crypto from "node:crypto";
import type { ConsultationContract, ConsultantResult } from "./governedExternalConsultation";

export type ConsultationRoundStatus = "planned" | "submitted" | "accepted" | "rejected" | "failed" | "interrupted";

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
  status: "running" | "accepted" | "stopped" | "failed" | "interrupted";
  rounds: ConsultationRound[];
  acceptedEvidenceDigest?: string;
  stopReason?: string;
  updatedAt: string;
};

export type ConsultationStore = {
  create(record: ConsultationRecord): Promise<void>;
  update(record: ConsultationRecord): Promise<void>;
};

export type ConsultationProvider = (input: {
  contract: ConsultationContract;
  consultantId: string;
  round: number;
  priorResults: ConsultantResult[];
  signal: AbortSignal;
}) => Promise<ConsultantResult>;

export type ConsultationVerifier = (input: {
  contract: ConsultationContract;
  result: ConsultantResult;
  round: number;
}) => Promise<{ accepted: boolean; reason: string }>;

export type ConsultationMemoryRecorder = (input: {
  contract: ConsultationContract;
  result: ConsultantResult;
  round: number;
  decision: "accepted" | "rejected";
}) => Promise<void>;

const MAX_ROUNDS = 3;
const MAX_REASON_LENGTH = 500;

function digest(value: unknown) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function boundedReason(value: string) {
  return value.trim().slice(0, MAX_REASON_LENGTH) || "No decision reason was supplied.";
}

function now() {
  return new Date().toISOString();
}

function assertUnchangedContract(record: ConsultationRecord, contract: ConsultationContract) {
  if (record.contract.goalDigest !== contract.goalDigest || record.contract.consultationId !== contract.consultationId || record.contract.parentTaskId !== contract.parentTaskId) {
    throw new Error("Consultation contract changed during the adviser loop.");
  }
}

export async function runGovernedConsultationLoop(input: {
  contract: ConsultationContract;
  consultantId: string;
  store: ConsultationStore;
  provider: ConsultationProvider;
  verifier: ConsultationVerifier;
  recordMemory?: ConsultationMemoryRecorder;
  maxRounds?: number;
  signal?: AbortSignal;
}): Promise<ConsultationRecord> {
  if (!input.contract.allowedConsultants.includes(input.consultantId)) throw new Error("Consultant is not allowlisted by the immutable contract.");
  const maxRounds = input.maxRounds ?? MAX_ROUNDS;
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > MAX_ROUNDS) throw new Error("Consultation round budget is outside the bounded limit.");
  const record: ConsultationRecord = { contract: input.contract, status: "running", rounds: [], updatedAt: now() };
  await input.store.create(record);
  const priorResults: ConsultantResult[] = [];

  for (let round = 1; round <= maxRounds; round += 1) {
    if (input.signal?.aborted) {
      record.status = "interrupted";
      record.stopReason = "Owner or runtime cancellation interrupted the consultation before the next provider call.";
      record.updatedAt = now();
      await input.store.update(record);
      return record;
    }
    assertUnchangedContract(record, input.contract);
    const startedAt = now();
    const requestDigest = digest({ consultationId: input.contract.consultationId, goalDigest: input.contract.goalDigest, consultantId: input.consultantId, round, priorEvidence: priorResults.map(result => result.evidenceDigest) });
    const roundRecord: ConsultationRound = { round, status: "planned", consultantId: input.consultantId, requestDigest, startedAt };
    record.rounds.push(roundRecord);
    record.updatedAt = startedAt;
    await input.store.update(record);
    try {
      roundRecord.status = "submitted";
      record.updatedAt = now();
      await input.store.update(record);
      const result = await input.provider({ contract: input.contract, consultantId: input.consultantId, round, priorResults: [...priorResults], signal: input.signal ?? new AbortController().signal });
      assertUnchangedContract(record, input.contract);
      if (result.goalDigest !== input.contract.goalDigest || result.consultantId !== input.consultantId || result.externalSideEffects !== false) throw new Error("Provider result failed immutable provenance checks.");
      const decision = await input.verifier({ contract: input.contract, result, round });
      roundRecord.result = result;
      roundRecord.decision = decision.accepted ? "accept" : "reject";
      roundRecord.decisionReason = boundedReason(decision.reason);
      roundRecord.finishedAt = now();
      roundRecord.status = decision.accepted ? "accepted" : "rejected";
      priorResults.push(result);
      if (input.recordMemory) await input.recordMemory({ contract: input.contract, result, round, decision: decision.accepted ? "accepted" : "rejected" });
      if (decision.accepted) {
        record.status = "accepted";
        record.acceptedEvidenceDigest = result.evidenceDigest;
        record.stopReason = "Independent Ryze verification accepted the bounded adviser result.";
        record.updatedAt = now();
        await input.store.update(record);
        return record;
      }
      record.updatedAt = now();
      await input.store.update(record);
    } catch (error) {
      roundRecord.status = input.signal?.aborted ? "interrupted" : "failed";
      roundRecord.decisionReason = boundedReason(error instanceof Error ? error.message : "Provider or verifier failure.");
      roundRecord.finishedAt = now();
      record.status = input.signal?.aborted ? "interrupted" : "failed";
      record.stopReason = roundRecord.decisionReason;
      record.updatedAt = now();
      await input.store.update(record);
      return record;
    }
  }
  record.status = "stopped";
  record.stopReason = "The bounded consultation round budget was exhausted without independent acceptance.";
  record.updatedAt = now();
  await input.store.update(record);
  return record;
}
