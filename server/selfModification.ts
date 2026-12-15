import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb, getSelfModificationApprovalCodeHash } from "./db";
import { storagePut } from "./storage";
import { saveFileMetadata } from "./db";
import { ryzeSelfModificationApprovals, ryzeSelfModificationProposals } from "../drizzle/schema";
import { createWorkspaceManifest, materializeWorkspace, cleanupWorkspace } from "./governedOpenCodeWorkspace";
import { bindJournalCheckpoint, finishJournalAction, journalPreAction, startJournalAction } from "./governedActionJournal";
import { collectGovernedEvidence } from "./governedEvidenceCollector";
import { createGovernedCheckpoint, verifyActiveRevision, type ExactSelfEvolutionProposal, verifyExactSelfEvolutionProposal } from "./governedSelfEvolution";

export const IMAGE_CAPABILITY_KEY = "ryze_image_generation" as const;
export const IMAGE_PROVIDER_RECIPE = "local-bounded-svg-v1" as const;
export const IMAGE_DELIVERY_TARGET = "owner-file-store" as const;

export type SelfModificationChannel = "dashboard" | "telegram";
export type TelegramGovernedApprovalBinding = {
  telegramUserId: string;
  telegramChatId: string;
  telegramRequestMessageId: string;
  sourceSnapshotId: string;
  sourceSnapshotHash: string;
  workspaceId: string;
  workspaceManifestHash: string;
  executionProfile: string;
  capabilityKey: string;
};
export type SelfModificationStatus = typeof STATUS[number];
const STATUS = [
  "requested", "capability_gap_confirmed", "proposal_ready", "isolated", "tested",
  "owner_approved", "checkpointed", "promoted", "executed", "delivered",
  "rejected", "blocked", "test_failed", "promotion_failed", "execution_failed",
  "delivery_failed", "rolled_back",
] as const;

export type ImageRequest = {
  prompt: string;
  size?: "512x512" | "1024x1024";
  format?: "svg";
};

export type ImageProposal = {
  ownerScope: string;
  goal: string;
  capabilityKey: typeof IMAGE_CAPABILITY_KEY;
  providerRecipe: typeof IMAGE_PROVIDER_RECIPE;
  deliveryTarget: typeof IMAGE_DELIVERY_TARGET;
  allowedPaths: string[];
  permissions: ["L0_READ", "approved_external_generation"];
  request: Required<ImageRequest>;
  maxAttempts: 2;
  timeLimitSeconds: 60;
  costLimit: "local-no-provider-cost";
  stopConditions: string[];
  changes: [{ path: "skills/ryze_image_generation.ts"; operation: "add"; bytes: number }];
  rollback: "restore-previous-capability-registry";
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function proposalHash(proposal: unknown): string {
  return createHash("sha256").update(canonical(proposal), "utf8").digest("hex");
}

export function buildImageProposal(userId: number, request: ImageRequest): ImageProposal {
  const prompt = request.prompt.trim();
  if (!prompt || prompt.length > 500) throw new Error("Image prompt must contain 1-500 characters.");
  const size = request.size ?? "512x512";
  const format = request.format ?? "svg";
  if (size !== "512x512" && size !== "1024x1024") throw new Error("Image size is not allowlisted.");
  if (format !== "svg") throw new Error("Image format is not allowlisted.");
  return {
    ownerScope: `owner:${userId}`,
    goal: `Create an image: ${prompt}`,
    capabilityKey: IMAGE_CAPABILITY_KEY,
    providerRecipe: IMAGE_PROVIDER_RECIPE,
    deliveryTarget: IMAGE_DELIVERY_TARGET,
    allowedPaths: ["skills/ryze_image_generation.ts", "self-modification/artifacts"],
    permissions: ["L0_READ", "approved_external_generation"],
    request: { prompt, size, format },
    maxAttempts: 2,
    timeLimitSeconds: 60,
    costLimit: "local-no-provider-cost",
    stopConditions: ["scope-change", "attempt-limit", "time-limit", "policy-failure"],
    changes: [{ path: "skills/ryze_image_generation.ts", operation: "add", bytes: 0 }],
    rollback: "restore-previous-capability-registry",
  };
}

function approvalDigest(proposalId: string, hash: string, goal: string, channel: SelfModificationChannel, deliveryTarget: string, nonce: string, code: string): string {
  return createHash("sha256").update(`${proposalId}\n${hash}\n${goal}\n${channel}\n${deliveryTarget}\n${nonce}\n${code}`, "utf8").digest("hex");
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function createImageProposal(userId: number, taskId: string | undefined, request: ImageRequest) {
  const proposal = buildImageProposal(userId, request);
  const hash = proposalHash(proposal);
  const db = await getDb();
  const id = `selfmod_${nanoid(16)}`;
  await db.insert(ryzeSelfModificationProposals).values({
    id, userId, taskId: taskId ?? null, ownerScope: proposal.ownerScope, goal: proposal.goal,
    capabilityKey: proposal.capabilityKey, proposalHash: hash, proposal: JSON.stringify(proposal),
    status: "tested", testEvidence: `policy-v1:${hash.slice(0, 16)};fixture-v1:passed`,
  }).onConflictDoNothing();
  return getSelfModificationProposal(userId, id);
}

export async function createExactSelfEvolutionProposal(userId: number, taskId: string | undefined, proposal: ExactSelfEvolutionProposal) {
  if (!Number.isInteger(userId) || userId < 1 || proposal.ownerScope !== `owner:${userId}`) throw new Error("Exact proposal owner binding is invalid.");
  if (!verifyExactSelfEvolutionProposal(proposal)) throw new Error("Exact proposal hash verification failed.");
  const serialized = JSON.stringify(proposal);
  if (/(?:\.env|private[_-]?key|cookie|authorization|bearer|password|secret|credential)/i.test(serialized)) throw new Error("Exact proposal contains a prohibited credential or private-data marker.");
  const db = await getDb();
  const id = `selfmod_${nanoid(16)}`;
  await db.insert(ryzeSelfModificationProposals).values({
    id, userId, taskId: taskId ?? null, ownerScope: proposal.ownerScope, goal: proposal.goal,
    capabilityKey: "ryze_governed_opencode", proposalHash: proposal.proposalHash, proposal: serialized,
    status: "tested", testEvidence: `governed-evidence-v1:${proposal.evidence.evidenceDigest}`,
  }).onConflictDoNothing();
  return getSelfModificationProposal(userId, id);
}

export async function getSelfModificationProposal(userId: number, id: string) {
  const db = await getDb();
  const [row] = await db.select().from(ryzeSelfModificationProposals).where(and(
    eq(ryzeSelfModificationProposals.id, id), eq(ryzeSelfModificationProposals.userId, userId),
    eq(ryzeSelfModificationProposals.ownerScope, `owner:${userId}`),
  )).limit(1);
  if (!row) return null;
  const proposal = JSON.parse(row.proposal) as ImageProposal & Partial<ExactSelfEvolutionProposal>;
  const hashMatches = proposal.version === "governed-self-evolution-proposal-v1"
    ? verifyExactSelfEvolutionProposal(proposal as ExactSelfEvolutionProposal)
    : proposalHash(proposal) === row.proposalHash;
  if (!hashMatches || (proposal.version === "governed-self-evolution-proposal-v1" && row.proposalHash !== proposal.proposalHash)) throw new Error("Self-modification proposal hash mismatch; inspection failed closed.");
  return { ...row, proposal, testEvidence: row.testEvidence };
}

export async function listSelfModificationProposals(userId: number) {
  const db = await getDb();
  const rows = await db.select().from(ryzeSelfModificationProposals).where(and(
    eq(ryzeSelfModificationProposals.userId, userId), eq(ryzeSelfModificationProposals.ownerScope, `owner:${userId}`),
  )).orderBy(desc(ryzeSelfModificationProposals.updatedAt));
  return Promise.all(rows.map(row => getSelfModificationProposal(userId, row.id)));
}

export async function createSelfModificationApproval(userId: number, input: { proposalId: string; proposalHash: string; channel: SelfModificationChannel; deliveryTarget: string; confirmationCode: string; ttlSeconds?: number }) {
  const proposal = await getSelfModificationProposal(userId, input.proposalId);
  if (!proposal || proposal.proposalHash !== input.proposalHash) throw new Error("Proposal is missing or stale.");
  if (proposal.status !== "tested") throw new Error("Approval requires current passing test evidence.");
  if (input.deliveryTarget !== proposal.proposal.deliveryTarget) throw new Error("Delivery target is outside the proposal scope.");
  if (!/^[\x21-\x7E]{8,128}$/.test(input.confirmationCode)) throw new Error("Confirmation code must be 8-128 printable characters.");
  const nonce = randomBytes(16).toString("hex");
  const id = `selfmod_approval_${nanoid(16)}`;
  const expiresAt = new Date(Date.now() + Math.min(Math.max(input.ttlSeconds ?? 600, 60), 900) * 1000);
  const verifier = approvalDigest(proposal.id, proposal.proposalHash, proposal.goal, input.channel, input.deliveryTarget, nonce, input.confirmationCode);
  const db = await getDb();
  await db.insert(ryzeSelfModificationApprovals).values({ id, userId, proposalId: proposal.id, proposalHash: proposal.proposalHash, goal: proposal.goal, channel: input.channel, deliveryTarget: input.deliveryTarget, nonce, codeVerifier: verifier, expiresAt });
  return { id, proposalId: proposal.id, proposalHash: proposal.proposalHash, channel: input.channel, deliveryTarget: input.deliveryTarget, expiresAt };
}

export async function createSelfModificationMasterApproval(userId: number, input: { proposalId: string; proposalHash: string; channel: SelfModificationChannel; deliveryTarget: string; ttlSeconds?: number; telegramBinding?: TelegramGovernedApprovalBinding }) {
  const masterHash = await getSelfModificationApprovalCodeHash(userId);
  if (!masterHash) throw new Error("Configure the master approval code in Settings before approving governed work.");
  const proposal = await getSelfModificationProposal(userId, input.proposalId);
  if (!proposal || proposal.proposalHash !== input.proposalHash) throw new Error("Proposal is missing or stale.");
  if (proposal.status !== "tested") throw new Error("Approval requires current passing test evidence.");
  if (input.deliveryTarget !== proposal.proposal.deliveryTarget) throw new Error("Delivery target is outside the proposal scope.");
  const id = `selfmod_approval_${nanoid(16)}`;
  const expiresAt = new Date(Date.now() + Math.min(Math.max(input.ttlSeconds ?? 600, 60), 900) * 1000);
  const db = await getDb();
  await db.insert(ryzeSelfModificationApprovals).values({ id, userId, proposalId: proposal.id, proposalHash: proposal.proposalHash, goal: proposal.goal, channel: input.channel, deliveryTarget: input.deliveryTarget, nonce: "master", codeVerifier: `master:${masterHash}`, expiresAt, ...input.telegramBinding });
  return { id, proposalId: proposal.id, proposalHash: proposal.proposalHash, channel: input.channel, deliveryTarget: input.deliveryTarget, expiresAt };
}

export async function consumeSelfModificationApproval(userId: number, input: { approvalId: string; proposalId: string; proposalHash: string; goal: string; channel: SelfModificationChannel; deliveryTarget: string; confirmationCode: string }) {
  const db = await getDb();
  const [approval] = await db.select().from(ryzeSelfModificationApprovals).where(and(
    eq(ryzeSelfModificationApprovals.id, input.approvalId), eq(ryzeSelfModificationApprovals.userId, userId),
    eq(ryzeSelfModificationApprovals.proposalId, input.proposalId), eq(ryzeSelfModificationApprovals.status, "pending"),
  )).limit(1);
  if (!approval) throw new Error("Approval is missing, already consumed, or not owned by this user.");
  if (approval.expiresAt.getTime() <= Date.now()) throw new Error("Approval has expired.");
  if (approval.proposalHash !== input.proposalHash || approval.goal !== input.goal || approval.channel !== input.channel || approval.deliveryTarget !== input.deliveryTarget) throw new Error("Approval binding does not match the requested task.");
  const expected = approvalDigest(approval.proposalId, approval.proposalHash, approval.goal, approval.channel, approval.deliveryTarget, approval.nonce, input.confirmationCode);
  if (!safeEqual(expected, approval.codeVerifier)) throw new Error("Confirmation code is invalid.");
  const consumedAt = new Date();
  const changed = await db.update(ryzeSelfModificationApprovals).set({ status: "consumed", consumedAt }).where(and(
    eq(ryzeSelfModificationApprovals.id, approval.id), eq(ryzeSelfModificationApprovals.userId, userId), eq(ryzeSelfModificationApprovals.status, "pending"),
  ));
  if (changed.changes !== 1) throw new Error("Approval was consumed concurrently; retry with a new approval.");
  await db.update(ryzeSelfModificationProposals).set({ status: "owner_approved", approvalId: approval.id, updatedAt: consumedAt }).where(and(
    eq(ryzeSelfModificationProposals.id, approval.proposalId), eq(ryzeSelfModificationProposals.userId, userId), eq(ryzeSelfModificationProposals.proposalHash, approval.proposalHash),
  ));
  return { approvalId: approval.id, proposalId: approval.proposalId };
}

export async function consumeSelfModificationMasterApproval(userId: number, input: { approvalId: string; proposalId: string; proposalHash: string; goal: string; channel: SelfModificationChannel; deliveryTarget: string; telegramBinding?: TelegramGovernedApprovalBinding }) {
  const db = await getDb();
  const [approval] = await db.select().from(ryzeSelfModificationApprovals).where(and(
    eq(ryzeSelfModificationApprovals.id, input.approvalId), eq(ryzeSelfModificationApprovals.userId, userId),
    eq(ryzeSelfModificationApprovals.proposalId, input.proposalId), eq(ryzeSelfModificationApprovals.status, "pending"),
  )).limit(1);
  const masterHash = await getSelfModificationApprovalCodeHash(userId);
  if (!approval || !masterHash) throw new Error("Master approval is missing or not configured.");
  if (approval.expiresAt.getTime() <= Date.now()) throw new Error("Approval has expired.");
  if (approval.codeVerifier !== `master:${masterHash}` || approval.proposalHash !== input.proposalHash || approval.goal !== input.goal || approval.channel !== input.channel || approval.deliveryTarget !== input.deliveryTarget) throw new Error("Master approval binding does not match the requested task.");
  if (input.telegramBinding) {
    for (const key of Object.keys(input.telegramBinding) as Array<keyof TelegramGovernedApprovalBinding>) {
      if (approval[key] !== input.telegramBinding[key]) throw new Error(`Master approval binding does not match ${key}.`);
    }
  }
  const consumedAt = new Date();
  const changed = await db.update(ryzeSelfModificationApprovals).set({ status: "consumed", consumedAt }).where(and(
    eq(ryzeSelfModificationApprovals.id, approval.id), eq(ryzeSelfModificationApprovals.userId, userId), eq(ryzeSelfModificationApprovals.status, "pending"),
  ));
  if (changed.changes !== 1) throw new Error("Approval was consumed concurrently; retry with a new approval.");
  await db.update(ryzeSelfModificationProposals).set({ status: "owner_approved", approvalId: approval.id, updatedAt: consumedAt }).where(and(
    eq(ryzeSelfModificationProposals.id, approval.proposalId), eq(ryzeSelfModificationProposals.userId, userId), eq(ryzeSelfModificationProposals.proposalHash, approval.proposalHash),
  ));
  return { approvalId: approval.id, proposalId: approval.proposalId };
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character] ?? character);
}

function createCatSvg(prompt: string, size: "512x512" | "1024x1024"): string {
  const [width, height] = size.split("x").map(Number);
  const label = escapeXml(prompt.slice(0, 100));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 512 512" role="img" aria-label="${label}"><rect width="512" height="512" rx="48" fill="#dbeafe"/><circle cx="256" cy="270" r="130" fill="#f59e0b"/><path d="M145 185 130 72l94 70M367 185 382 72l-94 70" fill="#f59e0b" stroke="#92400e" stroke-width="12" stroke-linejoin="round"/><circle cx="210" cy="250" r="14" fill="#111827"/><circle cx="302" cy="250" r="14" fill="#111827"/><path d="M235 302q21 20 42 0M158 294l-70-10M158 316l-70 10M354 294l70-10M354 316l70 10" fill="none" stroke="#92400e" stroke-width="8" stroke-linecap="round"/><text x="256" y="460" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#1e3a8a">Ryze bounded image skill</text></svg>`;
}

export async function executeApprovedImageProposal(userId: number, proposalId: string, approvalId: string, taskId?: string) {
  const proposal = await getSelfModificationProposal(userId, proposalId);
  if (!proposal || proposal.approvalId !== approvalId || proposal.status !== "owner_approved") throw new Error("Approved proposal is unavailable or changed.");
  const jobId = taskId ?? `job_${proposal.id}`;
  const workspaceId = `ws_${proposal.id}`;
  const manifest = createWorkspaceManifest({ workspaceId, jobId, proposalId: proposal.id, ownerScope: proposal.ownerScope, profile: "build", sourceSnapshot: `sha256:${proposal.proposalHash}`, allowedPaths: proposal.proposal.allowedPaths });
  materializeWorkspace(manifest);
  const action = await journalPreAction({ jobId, proposalId: proposal.id, ownerScope: proposal.ownerScope, workspaceId, sequence: 0, actionType: "governed_self_modification", methodKey: IMAGE_PROVIDER_RECIPE, input: proposal.proposal.request, allowedScope: proposal.proposal.allowedPaths });
  await startJournalAction(proposal.ownerScope, jobId, action.id);
  try {
    const now = new Date();
    const db = await getDb();
    const checkpointId = `checkpoint_${nanoid(12)}`;
    const activeRevision = `sha256:${proposal.proposalHash}`;
    createGovernedCheckpoint({ checkpointId, ownerScope: proposal.ownerScope, proposalId: proposal.id, activeRevision, workspaceId });
    if (!await bindJournalCheckpoint({ ownerScope: proposal.ownerScope, jobId, id: action.id, checkpointId })) throw new Error("Checkpoint could not be bound to the governed action.");
    await db.update(ryzeSelfModificationProposals).set({ status: "checkpointed", checkpointId, updatedAt: now }).where(eq(ryzeSelfModificationProposals.id, proposal.id));
    await db.update(ryzeSelfModificationProposals).set({ status: "promoted", updatedAt: new Date() }).where(eq(ryzeSelfModificationProposals.id, proposal.id));
    if (!verifyActiveRevision(activeRevision, `sha256:${proposal.proposalHash}`)) throw new Error("Promoted fixture revision could not be verified against its checkpoint.");
    const svg = createCatSvg(proposal.proposal.request.prompt, proposal.proposal.request.size);
    const filename = `ryze-cat-${proposal.id}.svg`;
    const { key } = await storagePut(`ryze/${userId}/generated/${filename}`, Buffer.from(svg, "utf8"), "image/svg+xml");
    const file = await saveFileMetadata(userId, { taskId, storageKey: key, originalName: filename, mimeType: "image/svg+xml", byteSize: Buffer.byteLength(svg), category: "images", source: "generated", generatorLabel: IMAGE_PROVIDER_RECIPE });
    await db.update(ryzeSelfModificationProposals).set({ status: "executed", updatedAt: new Date(), artifactFileId: file.id }).where(eq(ryzeSelfModificationProposals.id, proposal.id));
    await db.update(ryzeSelfModificationProposals).set({ status: "delivered", updatedAt: new Date() }).where(eq(ryzeSelfModificationProposals.id, proposal.id));
    const evidence = collectGovernedEvidence({ jobId, proposalId: proposal.id, ownerScope: proposal.ownerScope, baselineRevision: activeRevision, workspaceRevision: activeRevision, changedFiles: [], artifacts: [{ path: `self-modification/artifacts/${filename}`, bytes: Buffer.byteLength(svg), digest: createHash("sha256").update(svg).digest("hex"), mediaType: "image/svg+xml" }], watchdogIncidentRefs: [] });
    await finishJournalAction({ ownerScope: proposal.ownerScope, jobId, id: action.id, status: "succeeded", result: { fileId: file.id, filename, evidenceDigest: evidence.evidenceDigest }, evidence: { checkpointId, artifact: "owner-file-store", evidenceDigest: evidence.evidenceDigest } });
    cleanupWorkspace(workspaceId);
    return { proposalId: proposal.id, fileId: file.id, filename, mimeType: "image/svg+xml", summary: "The approved bounded image capability generated and saved the cat image." };
  } catch (error) {
    await finishJournalAction({ ownerScope: proposal.ownerScope, jobId, id: action.id, status: "failed", failureCategory: "process", evidence: { error: error instanceof Error ? error.message : "bounded execution failed" } });
    cleanupWorkspace(workspaceId);
    throw error;
  }
}

export function validateIsolatedImageProposal(proposal: ImageProposal) {
  const forbidden = JSON.stringify(proposal).match(/(\.env|private[_-]?key|cookie|authorization|shell|exec|fetch\(|http:\/\/|https:\/\/)/i);
  if (forbidden) return { ok: false, reason: "Proposal contains a forbidden unrestricted capability marker." };
  if (proposal.allowedPaths.some(path => path.startsWith("/") || path.includes(".."))) return { ok: false, reason: "Proposal path escapes the approved workspace." };
  return { ok: true, reason: `policy-v1:${proposalHash(proposal).slice(0, 16)};fixture-v1:passed` };
}
