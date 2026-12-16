import crypto from "node:crypto";

export type ConsultantResult = {
  consultantId: string;
  goalDigest: string;
  answer: string;
  limitations: string[];
  claims: string[];
  disagreements: string[];
  evidence: Array<{ kind: "test" | "source" | "ci" | "claim"; summary: string; locator?: string }>;
  sources: Array<{ title: string; locator: string; retrievedAt: string }>;
  externalSideEffects: false;
  evidenceDigest: string;
};

export type ConsultationContract = {
  version: "ws7-adviser-contract-v1";
  consultationId: string;
  ownerScope: string;
  parentTaskId: string;
  goal: string;
  goalDigest: string;
  allowedConsultants: string[];
  permissions: ["L0_READ"];
  externalSideEffects: false;
  mayExecute: false;
  mayApprove: false;
  mayPromote: false;
  createdAt: string;
};

const idPattern = /^[A-Za-z0-9_-]{8,100}$/;
const ownerPattern = /^owner:[0-9]+$/;

function assertId(value: string, label: string) {
  if (!idPattern.test(value)) throw new Error(`Invalid ${label}.`);
}

function digest(value: unknown) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function consultationContractDigest(contract: ConsultationContract) {
  return digest({
    version: contract.version,
    consultationId: contract.consultationId,
    ownerScope: contract.ownerScope,
    parentTaskId: contract.parentTaskId,
    goal: contract.goal,
    goalDigest: contract.goalDigest,
    allowedConsultants: [...contract.allowedConsultants],
    permissions: [...contract.permissions],
    externalSideEffects: contract.externalSideEffects,
    mayExecute: contract.mayExecute,
    mayApprove: contract.mayApprove,
    mayPromote: contract.mayPromote,
    createdAt: contract.createdAt,
  });
}

export function consultantEvidenceDigest(contract: ConsultationContract, result: Pick<ConsultantResult, "consultantId" | "goalDigest" | "answer" | "limitations" | "claims" | "disagreements" | "evidence" | "sources" | "externalSideEffects">) {
  return digest({
    consultationId: contract.consultationId,
    ownerScope: contract.ownerScope,
    parentTaskId: contract.parentTaskId,
    consultantId: result.consultantId,
    goalDigest: result.goalDigest,
    answer: result.answer,
    limitations: [...result.limitations],
    claims: [...result.claims],
    disagreements: [...result.disagreements],
    evidence: result.evidence.map(item => ({ ...item })),
    sources: result.sources.map(source => ({ ...source })),
    permissions: [...contract.permissions],
    externalSideEffects: result.externalSideEffects,
    mayExecute: contract.mayExecute,
    mayApprove: contract.mayApprove,
    mayPromote: contract.mayPromote,
  });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

export function cloneImmutableConsultationContract(contract: ConsultationContract): ConsultationContract {
  return deepFreeze(JSON.parse(JSON.stringify(contract)) as ConsultationContract);
}

export function createConsultationContract(input: {
  consultationId: string;
  ownerScope: string;
  parentTaskId: string;
  goal: string;
  allowedConsultants: string[];
}): ConsultationContract {
  assertId(input.consultationId, "consultation identifier");
  assertId(input.parentTaskId, "parent task identifier");
  if (!ownerPattern.test(input.ownerScope)) throw new Error("Invalid owner scope.");
  const goal = input.goal.trim().slice(0, 4000);
  if (goal.length < 8) throw new Error("A bounded consultation goal is required.");
  const allowedConsultants = Array.from(new Set(input.allowedConsultants.map(value => value.trim()).filter(Boolean))).sort();
  if (!allowedConsultants.length || allowedConsultants.some(value => value.length > 120)) throw new Error("At least one bounded consultant is required.");
  const goalDigest = digest({ ownerScope: input.ownerScope, parentTaskId: input.parentTaskId, goal, allowedConsultants });
  return cloneImmutableConsultationContract({
    version: "ws7-adviser-contract-v1",
    consultationId: input.consultationId,
    ownerScope: input.ownerScope,
    parentTaskId: input.parentTaskId,
    goal,
    goalDigest,
    allowedConsultants,
    permissions: ["L0_READ"],
    externalSideEffects: false,
    mayExecute: false,
    mayApprove: false,
    mayPromote: false,
    createdAt: new Date().toISOString(),
  });
}

export function validateConsultantResult(contract: ConsultationContract, input: {
  ownerScope: string;
  parentTaskId: string;
  consultantId: string;
  goalDigest: string;
  answer: string;
  limitations: string[];
  claims?: string[];
  disagreements?: string[];
  evidence?: Array<{ kind: "test" | "source" | "ci" | "claim"; summary: string; locator?: string }>;
  sources?: Array<{ title: string; locator: string; retrievedAt: string }>;
}): ConsultantResult {
  if (contract.ownerScope !== input.ownerScope || contract.parentTaskId !== input.parentTaskId) throw new Error("Consultation binding mismatch.");
  if (!contract.allowedConsultants.includes(input.consultantId)) throw new Error("Consultant is not allowlisted.");
  if (input.goalDigest !== contract.goalDigest) throw new Error("Consultation goal digest mismatch.");
  const answer = input.answer.trim().slice(0, 8000);
  if (!answer) throw new Error("Consultant returned no bounded answer.");
  const limitations = Array.from(new Set(input.limitations.map(value => value.trim()).filter(Boolean))).slice(0, 12);
  const claims = Array.from(new Set((input.claims ?? []).map(value => value.trim()).filter(Boolean))).slice(0, 20);
  const disagreements = Array.from(new Set((input.disagreements ?? []).map(value => value.trim()).filter(Boolean))).slice(0, 20);
  const evidence = (input.evidence ?? []).slice(0, 30).map(item => ({ kind: item.kind, summary: item.summary.trim().slice(0, 500), ...(item.locator ? { locator: item.locator.trim().slice(0, 500) } : {}) }));
  const sources = (input.sources ?? []).slice(0, 20).map(source => ({
    title: source.title.trim().slice(0, 240), locator: source.locator.trim().slice(0, 500), retrievedAt: source.retrievedAt.trim().slice(0, 80),
  }));
  const resultWithoutDigest = { consultantId: input.consultantId, goalDigest: contract.goalDigest, answer, limitations, claims, disagreements, evidence, sources, externalSideEffects: false as const };
  const evidenceDigest = consultantEvidenceDigest(contract, resultWithoutDigest);
  return { consultantId: input.consultantId, goalDigest: contract.goalDigest, answer, limitations, claims, disagreements, evidence, sources, externalSideEffects: false, evidenceDigest };
}
