import { describe, expect, it, vi } from "vitest";
import { createConsultationContract, validateConsultantResult } from "./governedExternalConsultation";
import { runGovernedConsultationLoop, type ConsultationRecord } from "./governedExternalConsultationLoop";

function contract() {
  return createConsultationContract({ consultationId: "consultation_loop_1", ownerScope: "owner:1", parentTaskId: "task_loop_1", goal: "Assess a bounded migration approach", allowedConsultants: ["approved-provider"] });
}

function store() {
  const records: ConsultationRecord[] = [];
  return {
    records,
    create: vi.fn(async (record: ConsultationRecord) => records.push(structuredClone(record))),
    update: vi.fn(async (record: ConsultationRecord) => { records[0] = structuredClone(record); }),
  };
}

function result(current: ReturnType<typeof contract>, answer: string) {
  return validateConsultantResult(current, { ownerScope: current.ownerScope, parentTaskId: current.parentTaskId, consultantId: "approved-provider", goalDigest: current.goalDigest, answer, limitations: ["Synthetic provider."], sources: [] });
}

describe("governed external consultation loop", () => {
  it("persists rejected rounds and stops at the hard budget without changing the goal", async () => {
    const saved = store();
    const current = contract();
    const provider = vi.fn(async ({ contract: received, round }: { contract: typeof current; round: number }) => result(received, `answer-${round}`));
    const record = await runGovernedConsultationLoop({ contract: current, consultantId: "approved-provider", store: saved, provider, maxRounds: 3, verifier: async ({ round }) => ({ accepted: false, reason: `round ${round} requires independent verification` }) });
    expect(record.status).toBe("stopped");
    expect(record.rounds).toHaveLength(3);
    expect(record.rounds.every(round => round.status === "rejected")).toBe(true);
    expect(record.contract.goalDigest).toBe(current.goalDigest);
    expect(provider).toHaveBeenCalledTimes(3);
    expect(saved.update).toHaveBeenCalled();
  });

  it("accepts only after independent verification and records canonical memory evidence", async () => {
    const saved = store();
    const memories: string[] = [];
    const current = contract();
    const record = await runGovernedConsultationLoop({
      contract: current,
      consultantId: "approved-provider",
      store: saved,
      provider: async ({ contract: received }) => result(received, "bounded answer"),
      verifier: async () => ({ accepted: true, reason: "Repository evidence independently confirms the recommendation." }),
      recordMemory: async ({ result: received, decision }) => memories.push(`${decision}:${received.evidenceDigest}`),
    });
    expect(record.status).toBe("accepted");
    expect(record.acceptedEvidenceDigest).toBe(record.rounds[0]?.result?.evidenceDigest);
    expect(memories).toEqual([`accepted:${record.rounds[0]?.result?.evidenceDigest}`]);
    expect(record.rounds[0]?.status).toBe("accepted");
  });

  it("returns an interrupted durable state before starting another round", async () => {
    const saved = store();
    const controller = new AbortController();
    const current = contract();
    const record = await runGovernedConsultationLoop({
      contract: current,
      consultantId: "approved-provider",
      store: saved,
      provider: async () => { controller.abort(); return result(current, "late result"); },
      verifier: async () => ({ accepted: false, reason: "not accepted" }),
      signal: controller.signal,
      maxRounds: 3,
    });
    expect(record.status).toBe("interrupted");
    expect(record.rounds).toHaveLength(1);
    expect(record.stopReason).toMatch(/interrupted/);
  });

  it("fails closed when a provider tries to return foreign provenance", async () => {
    const saved = store();
    const current = contract();
    const record = await runGovernedConsultationLoop({
      contract: current,
      consultantId: "approved-provider",
      store: saved,
      provider: async () => ({ ...result(current, "unsafe"), goalDigest: "foreign-goal" }),
      verifier: async () => ({ accepted: true, reason: "should not be reached" }),
    });
    expect(record.status).toBe("failed");
    expect(record.rounds[0]?.status).toBe("failed");
    expect(record.stopReason).toMatch(/provenance/i);
  });
});
