import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "./db";
import { ryzeCatalogAdapterProposals } from "../drizzle/schema";
import {
  catalogAdapterProposalHash,
  validateCatalogAdapterInIsolation,
  validateCatalogAdapterProposal,
  type CatalogAdapterProposal,
} from "./catalogAdapterEvolution";
import { BROWSER_BRIDGE_PROVIDER_KEY, browserBridgeRecipeRegistry, isFixedBrowserBridgeProposal } from "./browserBridgeAdapter";

const STATUS_TRANSITIONS: Record<CatalogAdapterProposal["status"], CatalogAdapterProposal["status"][]> = {
  proposed: ["isolated", "blocked"],
  isolated: ["validated", "blocked"],
  validated: ["approved", "blocked"],
  approved: ["active", "blocked"],
  active: ["blocked"],
  blocked: [],
};

export type StoredCatalogAdapterProposal = CatalogAdapterProposal & { id: string; archivedAt: Date | null };

function parseJson<T>(value: string, field: string): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new Error(`Catalog adapter proposal ${field} is malformed; inspection failed closed.`);
  }
}

function toCandidate(row: typeof ryzeCatalogAdapterProposals.$inferSelect): CatalogAdapterProposal {
  const candidate = {
    proposal: parseJson<CatalogAdapterProposal["proposal"]>(row.proposal, "proposal"),
    catalog: parseJson<CatalogAdapterProposal["catalog"]>(row.catalogSnapshot, "catalogSnapshot"),
    boundary: parseJson<CatalogAdapterProposal["boundary"]>(row.boundary, "boundary"),
    proposalHash: row.proposalHash,
    status: row.status,
    validationEvidence: row.validationEvidence,
    ownerApprovalId: row.ownerApprovalId,
    rollbackCheckpointId: row.rollbackCheckpointId,
    recipeKey: row.recipeKey,
  };
  const recomputedHash = catalogAdapterProposalHash({ proposal: candidate.proposal, catalog: candidate.catalog, boundary: candidate.boundary });
  if (recomputedHash !== row.proposalHash) {
    throw new Error("Catalog adapter proposal hash mismatch; inspection failed closed.");
  }
  return candidate;
}

function toStoredCandidate(row: typeof ryzeCatalogAdapterProposals.$inferSelect): StoredCatalogAdapterProposal {
  return { id: row.id, archivedAt: row.archivedAt, ...toCandidate(row) };
}

function assertOwner(candidate: CatalogAdapterProposal, userId: number) {
  if (candidate.proposal.ownerScope !== `owner:${userId}`) {
    throw new Error("Catalog adapter proposal is not owned by this user.");
  }
}

function assertExpectedProposalHash(candidate: CatalogAdapterProposal, expectedProposalHash?: string) {
  if (expectedProposalHash !== undefined && candidate.proposalHash !== expectedProposalHash) {
    throw new Error("Catalog adapter proposal hash is stale; reload the owner inspection before retrying.");
  }
}

function assertPersistable(candidate: CatalogAdapterProposal) {
  const validationCandidate = candidate.status === "approved" || candidate.status === "active"
    ? { ...candidate, status: "validated" as const }
    : candidate;
  const decision = validateCatalogAdapterProposal(validationCandidate);
  if (!decision.allowed && candidate.status !== "blocked") {
    throw new Error(`Catalog adapter proposal rejected: ${decision.issues.join(",")}`);
  }
  if (candidate.status === "active" && (!candidate.ownerApprovalId || !candidate.rollbackCheckpointId || !candidate.validationEvidence)) {
    throw new Error("Active catalog adapter proposals require validation evidence, owner approval, and a rollback checkpoint.");
  }
}

export async function saveCatalogAdapterProposal(userId: number, candidate: CatalogAdapterProposal) {
  assertOwner(candidate, userId);
  assertPersistable(candidate);
  const db = await getDb();
  const id = `catalog_adapter_${nanoid(16)}`;
  await db.insert(ryzeCatalogAdapterProposals).values({
    id,
    userId,
    ownerScope: candidate.proposal.ownerScope,
    providerKey: candidate.boundary.providerKey,
    proposalHash: candidate.proposalHash,
    catalogSnapshot: JSON.stringify(candidate.catalog),
    boundary: JSON.stringify(candidate.boundary),
    proposal: JSON.stringify(candidate.proposal),
    status: candidate.status,
    validationEvidence: candidate.validationEvidence,
    ownerApprovalId: candidate.ownerApprovalId,
    rollbackCheckpointId: candidate.rollbackCheckpointId,
    recipeKey: candidate.recipeKey,
  }).onConflictDoNothing();
  const [row] = await db.select().from(ryzeCatalogAdapterProposals).where(and(
    eq(ryzeCatalogAdapterProposals.userId, userId),
    eq(ryzeCatalogAdapterProposals.proposalHash, candidate.proposalHash),
  )).limit(1);
  if (!row) throw new Error("Catalog adapter proposal could not be persisted.");
  return toStoredCandidate(row);
}

export async function listCatalogAdapterProposals(userId: number, providerKey?: string) {
  const db = await getDb();
  const filters = [eq(ryzeCatalogAdapterProposals.userId, userId), eq(ryzeCatalogAdapterProposals.ownerScope, `owner:${userId}`)];
  if (providerKey) filters.push(eq(ryzeCatalogAdapterProposals.providerKey, providerKey));
  const rows = await db.select().from(ryzeCatalogAdapterProposals)
    .where(and(...filters))
    .orderBy(desc(ryzeCatalogAdapterProposals.updatedAt), desc(ryzeCatalogAdapterProposals.createdAt));
  return rows.map(toStoredCandidate);
}

export async function getCatalogAdapterProposal(userId: number, id: string) {
  const db = await getDb();
  const [row] = await db.select().from(ryzeCatalogAdapterProposals).where(and(
    eq(ryzeCatalogAdapterProposals.id, id),
    eq(ryzeCatalogAdapterProposals.userId, userId),
    eq(ryzeCatalogAdapterProposals.ownerScope, `owner:${userId}`),
  )).limit(1);
  return row ? toStoredCandidate(row) : null;
}

export async function getActiveCatalogAdapterProposal(userId: number, providerKey: string) {
  const db = await getDb();
  const [row] = await db.select().from(ryzeCatalogAdapterProposals).where(and(
    eq(ryzeCatalogAdapterProposals.userId, userId),
    eq(ryzeCatalogAdapterProposals.ownerScope, `owner:${userId}`),
    eq(ryzeCatalogAdapterProposals.providerKey, providerKey),
    eq(ryzeCatalogAdapterProposals.status, "active"),
  )).orderBy(desc(ryzeCatalogAdapterProposals.updatedAt)).limit(1);
  return row ? toStoredCandidate(row) : null;
}

async function transitionCatalogAdapterProposalInternal(userId: number, id: string, input: {
  status: CatalogAdapterProposal["status"];
  validationEvidence?: string | null;
  ownerApprovalId?: string | null;
  rollbackCheckpointId?: string | null;
}) {
  const current = await getCatalogAdapterProposal(userId, id);
  if (!current) return null;
  if (!STATUS_TRANSITIONS[current.status].includes(input.status)) {
    throw new Error(`Catalog adapter proposal transition ${current.status} -> ${input.status} is not permitted.`);
  }
  const next: CatalogAdapterProposal = {
    ...current,
    status: input.status,
    validationEvidence: input.validationEvidence === undefined ? current.validationEvidence : input.validationEvidence,
    ownerApprovalId: input.ownerApprovalId === undefined ? current.ownerApprovalId : input.ownerApprovalId,
    rollbackCheckpointId: input.rollbackCheckpointId === undefined ? current.rollbackCheckpointId : input.rollbackCheckpointId,
  };
  assertOwner(next, userId);
  assertPersistable(next);
  const db = await getDb();
  await db.update(ryzeCatalogAdapterProposals).set({
    status: next.status,
    validationEvidence: next.validationEvidence,
    ownerApprovalId: next.ownerApprovalId,
    rollbackCheckpointId: next.rollbackCheckpointId,
    updatedAt: new Date(),
  }).where(and(
    eq(ryzeCatalogAdapterProposals.id, id),
    eq(ryzeCatalogAdapterProposals.userId, userId),
    eq(ryzeCatalogAdapterProposals.ownerScope, `owner:${userId}`),
  ));
  if (current.status === "active" && next.status === "blocked") {
    browserBridgeRecipeRegistry.deactivate(current.boundary.providerKey);
  }
  return getCatalogAdapterProposal(userId, id);
}

export async function transitionCatalogAdapterProposal(userId: number, id: string, input: {
  status: CatalogAdapterProposal["status"];
  validationEvidence?: string | null;
  ownerApprovalId?: string | null;
  rollbackCheckpointId?: string | null;
}) {
  if (input.status === "validated") {
    throw new Error("Validation must use the dedicated static adapter validation workflow.");
  }
  if (input.status === "approved" || input.status === "active") {
    throw new Error("Approval and activation must use the dedicated owner-reviewed adapter lifecycle workflow.");
  }
  return transitionCatalogAdapterProposalInternal(userId, id, input);
}

/** Run static validation only; no provider, recipe, credentials, or generated code is contacted. */
export async function validateStoredCatalogAdapterProposal(userId: number, id: string) {
  const current = await getCatalogAdapterProposal(userId, id);
  if (!current) return null;
  if (current.status === "validated" || current.status === "approved" || current.status === "active") return current;
  if (!["proposed", "isolated"].includes(current.status)) throw new Error(`Catalog adapter proposal ${current.status} cannot be statically validated.`);
  const isolated = current.status === "isolated"
    ? current
    : await transitionCatalogAdapterProposalInternal(userId, id, { status: "isolated" });
  if (!isolated) return null;
  const validated = validateCatalogAdapterInIsolation(isolated);
  if (validated.status === "blocked") return transitionCatalogAdapterProposalInternal(userId, id, { status: "blocked", validationEvidence: null });
  return transitionCatalogAdapterProposalInternal(userId, id, { status: "validated", validationEvidence: validated.validationEvidence });
}

/** Record owner approval only after static validation; activation remains a separate transition. */
export async function approveCatalogAdapterProposal(userId: number, id: string, expectedProposalHash?: string) {
  const current = await getCatalogAdapterProposal(userId, id);
  if (!current) return null;
  assertExpectedProposalHash(current, expectedProposalHash);
  if (current.status !== "validated") throw new Error(`Catalog adapter proposal ${current.status} cannot be approved; static validation is required first.`);
  if (current.validationEvidence !== `catalog-adapter-static-v1:${current.proposalHash.slice(0, 16)}`) {
    throw new Error("Catalog adapter approval requires current static validation evidence matching the proposal hash.");
  }
  if (!current.recipeKey) throw new Error("Approved catalog adapter proposals require a registered recipe key.");
  if (current.boundary.providerKey === BROWSER_BRIDGE_PROVIDER_KEY && !isFixedBrowserBridgeProposal(current)) {
    throw new Error("Browser Bridge approval requires the fixed loopback recipe boundary.");
  }
  if (current.boundary.providerKey === BROWSER_BRIDGE_PROVIDER_KEY && !browserBridgeRecipeRegistry.hasRecipe(current.recipeKey, current.boundary.providerKey)) {
    throw new Error("Browser Bridge fixed recipe is not registered.");
  }
  const ownerApprovalId = `adapter_approval_${nanoid(16)}`;
  return transitionCatalogAdapterProposalInternal(userId, id, { status: "approved", ownerApprovalId });
}

/** Promote only the approved fixed Browser Bridge proposal into the callable registry. */
export async function activateBrowserBridgeCatalogAdapterProposal(userId: number, id: string, expectedProposalHash?: string) {
  const current = await getCatalogAdapterProposal(userId, id);
  if (!current) return null;
  assertExpectedProposalHash(current, expectedProposalHash);
  if (current.status !== "approved") throw new Error(`Catalog adapter proposal ${current.status} cannot be activated; owner approval is required first.`);
  if (current.boundary.providerKey !== BROWSER_BRIDGE_PROVIDER_KEY || !isFixedBrowserBridgeProposal(current)) {
    throw new Error("Only the fixed Browser Bridge proposal can be activated through this control.");
  }
  if (!current.ownerApprovalId) throw new Error("Browser Bridge activation requires an owner approval record.");
  if (!current.recipeKey || !browserBridgeRecipeRegistry.hasRecipe(current.recipeKey, current.boundary.providerKey)) {
    throw new Error("Browser Bridge activation requires its registered fixed recipe.");
  }
  const rollbackCheckpointId = `adapter_rollback_${nanoid(16)}`;
  browserBridgeRecipeRegistry.promote({
    candidate: { ...current, status: "validated" },
    validationPassed: true,
    ownerApprovalId: current.ownerApprovalId,
    rollbackCheckpointId,
    rollbackCheckpointAvailable: true,
  });
  return transitionCatalogAdapterProposalInternal(userId, id, { status: "active", rollbackCheckpointId });
}

/** Recreate only a blocked proposal; the original row remains immutable audit history. */
export async function retryBlockedCatalogAdapterProposal(userId: number, id: string) {
  const current = await getCatalogAdapterProposal(userId, id);
  if (!current) return null;
  if (current.status !== "blocked") throw new Error("Only blocked catalog adapter proposals can be retried.");
  const retryRevision = createHash("sha256")
    .update(`${current.proposalHash}:${Date.now()}:${nanoid(16)}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  const replacement: CatalogAdapterProposal = {
    ...current,
    proposal: {
      ...current.proposal,
      revision: retryRevision,
      rollbackRevision: current.proposal.revision,
    },
    proposalHash: "",
    status: "proposed",
    validationEvidence: null,
    ownerApprovalId: null,
    rollbackCheckpointId: null,
  };
  replacement.proposalHash = catalogAdapterProposalHash({
    proposal: replacement.proposal,
    catalog: replacement.catalog,
    boundary: replacement.boundary,
  });
  return saveCatalogAdapterProposal(userId, replacement);
}

/** Replace only a pre-approval proposal; the old row remains as blocked audit history. */
export async function editCatalogAdapterProposal(userId: number, id: string, replacement: CatalogAdapterProposal) {
  const current = await getCatalogAdapterProposal(userId, id);
  if (!current) return null;
  if (!["proposed", "isolated", "validated"].includes(current.status)) {
    throw new Error("Only a proposal that has not been approved or activated can be edited.");
  }
  if (replacement.proposalHash === current.proposalHash) throw new Error("The edited adapter proposal is unchanged.");
  const saved = await saveCatalogAdapterProposal(userId, {
    ...replacement,
    status: "proposed",
    validationEvidence: null,
    ownerApprovalId: null,
    rollbackCheckpointId: null,
  });
  await transitionCatalogAdapterProposal(userId, id, { status: "blocked" });
  return saved;
}

/** Block a proposal without hiding it from the owner-visible registry. */
export async function blockCatalogAdapterProposal(userId: number, id: string) {
  return transitionCatalogAdapterProposal(userId, id, { status: "blocked" });
}

/** Archive a proposal from the default registry view while retaining its SQLite audit row. */
export async function removeCatalogAdapterProposal(userId: number, id: string) {
  const current = await getCatalogAdapterProposal(userId, id);
  if (!current) return null;
  if (current.archivedAt) return current;
  const next = { ...current, status: "blocked" as const };
  assertOwner(next, userId);
  assertPersistable(next);
  const db = await getDb();
  await db.update(ryzeCatalogAdapterProposals).set({
    status: "blocked",
    archivedAt: new Date(),
    updatedAt: new Date(),
  }).where(and(
    eq(ryzeCatalogAdapterProposals.id, id),
    eq(ryzeCatalogAdapterProposals.userId, userId),
    eq(ryzeCatalogAdapterProposals.ownerScope, `owner:${userId}`),
  ));
  if (current.status === "active") {
    browserBridgeRecipeRegistry.deactivate(current.boundary.providerKey);
  }
  return getCatalogAdapterProposal(userId, id);
}

/** Restore visibility only; an archived proposal remains blocked and cannot become callable. */
export async function restoreCatalogAdapterProposal(userId: number, id: string) {
  const current = await getCatalogAdapterProposal(userId, id);
  if (!current) return null;
  if (!current.archivedAt) throw new Error("Only archived catalog adapter proposals can be restored.");
  const db = await getDb();
  await db.update(ryzeCatalogAdapterProposals).set({ archivedAt: null, updatedAt: new Date() }).where(and(
    eq(ryzeCatalogAdapterProposals.id, id),
    eq(ryzeCatalogAdapterProposals.userId, userId),
    eq(ryzeCatalogAdapterProposals.ownerScope, `owner:${userId}`),
  ));
  return getCatalogAdapterProposal(userId, id);
}
