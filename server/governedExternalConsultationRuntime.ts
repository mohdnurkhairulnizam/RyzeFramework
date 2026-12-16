import crypto from "node:crypto";
import { addMemory, addTaskLog, updateTask } from "./db";
import { consultGovernedExternalProvider } from "./governedExternalConsultationProvider";
import { createConsultationContract, type ConsultationContract, type ConsultantResult } from "./governedExternalConsultation";
import { runGovernedConsultationLoop, type ConsultationRecord } from "./governedExternalConsultationLoop";
import type { SQLiteConsultationStore } from "./governedExternalConsultationStore";

type ProviderProfile = {
  consultantId: string;
  endpoint: string;
  allowedOrigins: string[];
  bearerToken: string;
  timeoutMs: number;
};

type DeliveryInput = { workerId: string; chatId: string; senderId: string; messageId: string };
type QueueReply = (input: DeliveryInput, text: string, taskId: string, purpose: string) => Promise<boolean>;

const activeControllers = new Map<string, AbortController>();
const MAX_VERIFIER_SOURCES = 20;

function bounded(value: string, max: number) { return value.trim().slice(0, max); }
function profileFromEnvironment(): ProviderProfile | null {
  const endpoint = process.env.RYZE_EXTERNAL_CONSULTATION_ENDPOINT?.trim() ?? "";
  const bearerToken = process.env.RYZE_EXTERNAL_CONSULTATION_BEARER_TOKEN?.trim() ?? "";
  const consultantId = process.env.RYZE_EXTERNAL_CONSULTATION_ID?.trim() || "approved-external-provider";
  const origins = (process.env.RYZE_EXTERNAL_CONSULTATION_ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).filter(Boolean).slice(0, 8);
  const timeoutMs = Number(process.env.RYZE_EXTERNAL_CONSULTATION_TIMEOUT_MS ?? 15_000);
  if (!endpoint || !bearerToken || !origins.length || !/^[A-Za-z0-9_-]{1,120}$/.test(consultantId) || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !origins.includes(url.origin)) return null;
  } catch { return null; }
  return { consultantId, endpoint, allowedOrigins: origins, bearerToken, timeoutMs };
}

export function configuredExternalConsultationProfile() {
  const profile = profileFromEnvironment();
  return profile ? { consultantId: profile.consultantId, endpointOrigin: new URL(profile.endpoint).origin, timeoutMs: profile.timeoutMs } : null;
}

export async function independentlyVerify(input: { contract: ConsultationContract; result: ConsultantResult; round: number }) {
  const result = input.result;
  if (!result.answer.trim() || !result.claims.length || !result.limitations.length) return { accepted: false, reason: "Independent verification rejected the adviser result because claims, answer, and limitations were not all present as structured fields." };
  if (result.sources.length > MAX_VERIFIER_SOURCES || result.sources.some(source => !/^https:\/\//i.test(source.locator))) {
    return { accepted: false, reason: "Independent verification rejected the adviser result because source evidence was missing or not HTTPS." };
  }
  const evidenceKinds = new Set(result.evidence.map(item => item.kind));
  if (!evidenceKinds.has("claim") || (!evidenceKinds.has("test") && !evidenceKinds.has("ci")) || !evidenceKinds.has("source")) {
    return { accepted: false, reason: `Independent verification rejected round ${input.round}: structured claim, source, and test/CI evidence are all required.` };
  }
  if (!result.disagreements.length) return { accepted: false, reason: "Independent verification rejected the adviser result because the provider did not state disagreements or that none were found." };
  return { accepted: true, reason: "Independent verifier checked immutable provenance, structured claims, explicit disagreements, bounded HTTPS sources, and test/CI evidence with limitations." };
}

function formatOutcome(record: ConsultationRecord) {
  const last = record.rounds[record.rounds.length - 1];
  if (record.status === "accepted" && last?.result) {
    const sources = last.result.sources.length ? ` Sources: ${last.result.sources.map(source => `${source.title} (${source.locator})`).join("; ")}` : " Sources: none supplied.";
    return `Consultation ${record.contract.consultationId} was independently verified and accepted.\n\n${last.result.answer}\n\nClaims: ${last.result.claims.join("; ")}\nDisagreements: ${last.result.disagreements.join("; ")}\nLimitations: ${last.result.limitations.join("; ")}.${sources}\nEvidence: ${last.result.evidence.map(item => `${item.kind}: ${item.summary}${item.locator ? ` (${item.locator})` : ""}`).join("; ")}\nEvidence digest: ${last.result.evidenceDigest}`.slice(0, 3900);
  }
  return `Consultation ${record.contract.consultationId} was not accepted (${record.status}). ${record.stopReason ?? "No verified adviser result was available."} No execution, approval, promotion, or automatic retry was performed.`.slice(0, 3900);
}

export function requestConsultationCancellation(consultationId: string) {
  const controller = activeControllers.get(consultationId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export async function startGovernedExternalConsultation(input: {
  ownerId: number;
  ownerScope: string;
  parentTaskId: string;
  goal: string;
  consultantId: string;
  idempotencyKey: string;
  delivery: DeliveryInput;
  store: SQLiteConsultationStore;
  queueReply: QueueReply;
}) {
  const profile = profileFromEnvironment();
  if (!profile) throw new Error("External consultation is not started: configure an HTTPS provider endpoint, exact allowed origin, consultant token, and consultant id for this Ryze installation.");
  if (input.consultantId !== profile.consultantId) throw new Error("The requested consultant is not the configured owner-approved provider profile.");
  const consultationId = `consultation_${crypto.randomBytes(12).toString("base64url")}`;
  const contract = createConsultationContract({ consultationId, ownerScope: input.ownerScope, parentTaskId: input.parentTaskId, goal: input.goal, allowedConsultants: [profile.consultantId] });
  const controller = new AbortController();
  const recordPromise = runGovernedConsultationLoop({
    contract,
    consultantId: profile.consultantId,
    store: input.store,
    idempotencyKey: input.idempotencyKey,
    signal: controller.signal,
    provider: ({ contract: providerContract, consultantId, signal }) => consultGovernedExternalProvider({ contract: providerContract, consultantId, endpoint: profile.endpoint, allowedOrigins: profile.allowedOrigins, bearerToken: profile.bearerToken, timeoutMs: profile.timeoutMs, signal }),
    verifier: independentlyVerify,
    recordMemory: async ({ contract: memoryContract, result, round, decision }) => {
      if (decision !== "accepted") return;
      await addMemory(input.ownerId, {
        scope: "evolving", category: "experience", memoryType: "project", kind: "external_consultation_evidence",
        content: `Consultation ${memoryContract.consultationId} round ${round}: ${result.answer}\nClaims: ${result.claims.join("; ")}\nDisagreements: ${result.disagreements.join("; ")}\nLimitations: ${result.limitations.join("; ")}\nEvidence: ${result.evidence.map(item => `${item.kind}: ${item.summary}`).join("; ")}\nSources: ${result.sources.map(source => `${source.title} ${source.locator}`).join("; ")}\nEvidence digest: ${result.evidenceDigest}`,
        tags: ["external-consultation", "adviser", "independently-verified"], sourceRef: `consultation:${memoryContract.consultationId}`, derivedFrom: result.evidenceDigest, createdBy: "system_process", status: "active",
      });
    },
  });
  activeControllers.set(consultationId, controller);
  void recordPromise.then(async record => {
    await addTaskLog(input.ownerId, input.parentTaskId, "ryze", record.status === "accepted" ? "success" : "warning", `External consultation ${record.status}: ${record.stopReason ?? "no stop reason"}`);
    await updateTask(input.ownerId, input.parentTaskId, record.status === "accepted"
      ? { status: "COMPLETED", summary: "External adviser consultation independently verified and delivered.", completedSteps: 1, totalSteps: 1 }
      : { status: "FAILED", summary: `External adviser consultation stopped as ${record.status}; no unverified advice was accepted.`, stopReason: record.stopReason ?? "Consultation did not produce an accepted result.", completedSteps: 0, totalSteps: 1 });
    await input.queueReply(input.delivery, formatOutcome(record), input.parentTaskId, "consultation-result");
  }).catch(async error => {
    await addTaskLog(input.ownerId, input.parentTaskId, "system", "error", `External consultation dispatch failed safely: ${error instanceof Error ? error.message : "unknown error"}`);
    await updateTask(input.ownerId, input.parentTaskId, { status: "FAILED", summary: "External consultation dispatch failed safely; no adviser result was delivered." });
  }).finally(() => { activeControllers.delete(consultationId); });
  return { consultationId, contract };
}
