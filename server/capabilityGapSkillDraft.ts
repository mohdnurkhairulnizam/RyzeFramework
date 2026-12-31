import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { ryzeOwnerCorrections, ryzeSkillRegistryEvents, ryzeSkillRegistryRevisions } from "../drizzle/schema";
import {
  activateSkillRegistryRevision,
  approveSkillRegistryRevision,
  disableSkillRegistrySkill,
  getDb,
  getSkillRegistryReviewContent,
  rollbackSkillRegistrySkill,
  validateStoredSkillRegistryRevision,
} from "./db";
import { assertNonSecretContent } from "./nonSecretContent";
import { assertValidSkillRegistryRevision, redactSkillRegistryRevision, type SkillRegistryRevision } from "./skillRegistry";

// An approved capability-gap correction leaves a proposal-only registry row
// (status "disabled", inputContract.proposalOnly). That row has no instruction
// content and can never be validated. The owner can turn it into a normal
// declarative evolving-skill draft revision, which then follows the existing
// hash-bound lifecycle: proposed -> validated -> approved -> active, and can be
// rolled back or disabled like any other declarative guidance.

export const CAPABILITY_GAP_DRAFT_ORIGIN = "capability-gap";
export const CAPABILITY_GAP_DRAFT_MAX_INSTRUCTION_CHARS = 3600;
export const CAPABILITY_GAP_DRAFT_MIN_INSTRUCTION_CHARS = 20;
export const CAPABILITY_GAP_DRAFT_BOUNDARY =
  "Boundary: Use this skill only as read-only planning guidance. It does not authorize tools, filesystem access, shell commands, network requests, credentials, or policy changes.";

type RevisionRow = typeof ryzeSkillRegistryRevisions.$inferSelect;

function parseContract(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function sha256(value: string) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function isProposalRow(row: RevisionRow) {
  return parseContract(row.inputContract).proposalOnly === true;
}

function isCapabilityGapDraftRow(row: RevisionRow) {
  return parseContract(row.inputContract).origin === CAPABILITY_GAP_DRAFT_ORIGIN;
}

function nextRevisionLabel(rows: RevisionRow[]) {
  const maxRevision = rows.reduce((max, row) => Math.max(max, Number(row.revision.replace(/^v/i, "").split(".")[0]) || 0), 0);
  return `v${maxRevision + 1}`;
}

async function ownedRows(userId: number, skillId: string) {
  const db = await getDb();
  return db.select().from(ryzeSkillRegistryRevisions).where(and(
    eq(ryzeSkillRegistryRevisions.userId, userId),
    eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
    eq(ryzeSkillRegistryRevisions.skillId, skillId),
  )).orderBy(desc(ryzeSkillRegistryRevisions.createdAt));
}

export async function listCapabilityGapProposals(userId: number) {
  const db = await getDb();
  const rows = await db.select().from(ryzeSkillRegistryRevisions).where(and(
    eq(ryzeSkillRegistryRevisions.userId, userId),
    eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
  )).orderBy(desc(ryzeSkillRegistryRevisions.createdAt));
  return rows.filter(isProposalRow).map(row => {
    const contract = parseContract(row.inputContract);
    return {
      proposalRevisionId: row.id,
      skillId: row.skillId,
      name: row.name,
      description: row.description,
      status: row.status,
      correctionId: typeof contract.correctionId === "string" ? contract.correctionId : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

export async function prepareCapabilityGapSkillDraft(userId: number, input: {
  proposalRevisionId: string;
  instructionContent: string;
  name?: string;
  description?: string;
}) {
  const db = await getDb();
  const ownerScope = `owner:${userId}`;
  const [proposal] = await db.select().from(ryzeSkillRegistryRevisions).where(and(
    eq(ryzeSkillRegistryRevisions.id, input.proposalRevisionId),
    eq(ryzeSkillRegistryRevisions.userId, userId),
    eq(ryzeSkillRegistryRevisions.ownerScope, ownerScope),
  )).limit(1);
  if (!proposal || !isProposalRow(proposal)) throw new Error("Capability-gap proposal was not found for this owner.");
  if (proposal.tier !== "evolving" || proposal.status !== "disabled") throw new Error("Only a disabled evolving capability-gap proposal can seed a draft revision.");
  const contract = parseContract(proposal.inputContract);
  const correctionId = typeof contract.correctionId === "string" ? contract.correctionId : null;
  if (!correctionId) throw new Error("Capability-gap proposal has no linked owner correction.");
  const [correction] = await db.select().from(ryzeOwnerCorrections).where(and(
    eq(ryzeOwnerCorrections.id, correctionId),
    eq(ryzeOwnerCorrections.userId, userId),
    eq(ryzeOwnerCorrections.ownerScope, ownerScope),
  )).limit(1);
  if (!correction || correction.correctionType !== "capability_gap" || correction.approvalStatus !== "approved" || correction.capabilityProposalId !== proposal.id) {
    throw new Error("The linked capability-gap correction is not an approved owner correction for this proposal.");
  }

  const instruction = input.instructionContent.trim();
  if (instruction.length < CAPABILITY_GAP_DRAFT_MIN_INSTRUCTION_CHARS || instruction.length > CAPABILITY_GAP_DRAFT_MAX_INSTRUCTION_CHARS) {
    throw new Error(`Skill guidance must be ${CAPABILITY_GAP_DRAFT_MIN_INSTRUCTION_CHARS}-${CAPABILITY_GAP_DRAFT_MAX_INSTRUCTION_CHARS} characters of plain text.`);
  }
  const name = (input.name?.trim() || proposal.name).slice(0, 160);
  const description = (input.description?.trim() || proposal.description).slice(0, 2000);
  if (!name || !description) throw new Error("A draft revision needs a bounded name and description.");
  assertNonSecretContent(instruction, name, description);
  const instructionContent = `${instruction}\n\n${CAPABILITY_GAP_DRAFT_BOUNDARY}`;
  if (instructionContent.length > 4000) throw new Error("Skill guidance with its boundary clause exceeds the 4000-character registry limit.");
  const contentHash = sha256(instructionContent);

  const existing = await ownedRows(userId, proposal.skillId);
  const draftsFromProposal = existing.filter(row => parseContract(row.inputContract).preparedFromRevisionId === proposal.id);
  if (draftsFromProposal.some(row => row.status === "proposed")) {
    throw new Error("An open draft revision already exists for this capability-gap proposal; review, validate, or discard it before preparing another.");
  }
  const revision = nextRevisionLabel(existing);
  const previousRevision = existing[0]?.revision ?? null;
  const now = new Date();
  const record: SkillRegistryRevision = {
    id: `skill_rev_${nanoid(14)}`, userId, ownerScope, skillId: proposal.skillId, name, tier: "evolving",
    revision, status: "proposed", description, permissions: ["L0_READ"], dependencies: [],
    inputContract: { origin: CAPABILITY_GAP_DRAFT_ORIGIN, correctionId, preparedFromRevisionId: proposal.id },
    outputContract: { effects: "none", execution: "bounded-guidance-only" },
    contentHash, sourceCatalog: null, sourceItemId: null, sourceVersion: null, sourceHash: null,
    activationMode: "declarative", instructionContent, previousRevision, validationStatus: "not-run",
    validationEvidence: null, ownerApprovalId: null, ownerApprovalAt: null, createdAt: now, updatedAt: now,
  };
  assertValidSkillRegistryRevision(record);
  db.transaction(tx => {
    tx.insert(ryzeSkillRegistryRevisions).values({
      ...record,
      permissions: JSON.stringify(record.permissions), dependencies: JSON.stringify(record.dependencies),
      inputContract: JSON.stringify(record.inputContract), outputContract: JSON.stringify(record.outputContract),
    }).run();
    tx.insert(ryzeSkillRegistryEvents).values({
      id: `skill_event_${nanoid(14)}`, userId, ownerScope, skillId: record.skillId, revision, action: "proposed",
      detail: JSON.stringify({ origin: CAPABILITY_GAP_DRAFT_ORIGIN, correctionId, preparedFromRevisionId: proposal.id, contentHash, activationMode: "declarative" }),
      createdAt: now,
    }).run();
  });
  return redactSkillRegistryRevision(record);
}

async function ownedCapabilityGapDraft(userId: number, revisionId: string) {
  const db = await getDb();
  const [row] = await db.select().from(ryzeSkillRegistryRevisions).where(and(
    eq(ryzeSkillRegistryRevisions.id, revisionId),
    eq(ryzeSkillRegistryRevisions.userId, userId),
    eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
  )).limit(1);
  if (!row || !isCapabilityGapDraftRow(row)) throw new Error("Capability-gap skill draft was not found for this owner.");
  return row;
}

export async function reviewCapabilityGapSkillDraft(userId: number, revisionId: string) {
  await ownedCapabilityGapDraft(userId, revisionId);
  return getSkillRegistryReviewContent(userId, revisionId);
}

export async function validateCapabilityGapSkillDraft(userId: number, revisionId: string, contentHash: string) {
  await ownedCapabilityGapDraft(userId, revisionId);
  return validateStoredSkillRegistryRevision(userId, revisionId, contentHash);
}

export async function approveCapabilityGapSkillDraft(userId: number, revisionId: string, contentHash: string) {
  await ownedCapabilityGapDraft(userId, revisionId);
  return approveSkillRegistryRevision(userId, revisionId, contentHash);
}

export async function activateCapabilityGapSkillDraft(userId: number, revisionId: string, contentHash: string) {
  await ownedCapabilityGapDraft(userId, revisionId);
  return activateSkillRegistryRevision(userId, revisionId, contentHash);
}

export async function disableCapabilityGapSkill(userId: number, skillId: string) {
  const rows = await ownedRows(userId, skillId);
  if (!rows.some(isCapabilityGapDraftRow)) throw new Error("Skill is not a capability-gap draft for this owner.");
  return disableSkillRegistrySkill(userId, skillId);
}

export async function rollbackCapabilityGapSkill(userId: number, skillId: string, targetRevision: string) {
  const rows = await ownedRows(userId, skillId);
  if (!rows.some(isCapabilityGapDraftRow)) throw new Error("Skill is not a capability-gap draft for this owner.");
  return rollbackSkillRegistrySkill(userId, skillId, targetRevision);
}
