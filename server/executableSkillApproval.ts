import { and, eq, gt, lte } from "drizzle-orm";
import { ryzeApprovalRequests } from "../drizzle/schema";
import { getDb } from "./db";
import { approvalExpiresAt, approvalInputDigest, isApprovalCurrent } from "./approvalRequests";
import { ExecutableSkillStore, type ExecutableSkillRevision } from "./governedExecutableSkillStore";
import type { ExecutableSkillApprovalBinding } from "./governedExecutableSkills";

/**
 * Canonical owner approval binding for executable-skill activation (Stage 3 WS2).
 *
 * Approval is an explicit owner action recorded in ryze_approval_requests, bound to
 * the exact owner/skill/revision/content/permission/findings digests plus the
 * approval id. The model can only request approval; it cannot create, resolve or
 * consume one. Each approval is single-use (status becomes "consumed") and any
 * change to the revision digests invalidates it.
 */
export const EXECUTABLE_SKILL_APPROVAL_TOOL = "executable_skill_activation";
export const EXECUTABLE_SKILL_APPROVAL_KEYS = ["approvalId", "contentDigest", "findingsDigest", "ownerId", "permissionsDigest", "revisionId", "skillId"];

export function revisionBinding(revision: Pick<ExecutableSkillRevision, "ownerId" | "skillId" | "revisionId" | "contentDigest" | "permissionsDigest" | "findingsDigest">, approvalId: string): ExecutableSkillApprovalBinding {
  return { ownerId: revision.ownerId, skillId: revision.skillId, revisionId: revision.revisionId, contentDigest: revision.contentDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest, approvalId };
}

export function bindingDigest(binding: ExecutableSkillApprovalBinding) {
  return approvalInputDigest(binding);
}

export async function requestExecutableSkillActivationApproval(ownerId: number, revisionId: string): Promise<{ approvalId: string; digest: string }> {
  const store = await ExecutableSkillStore.open();
  const revision = store.getRevision(ownerId, revisionId);
  if (!revision) throw new Error("Executable skill revision not found for this owner.");
  if (revision.status !== "TESTED") throw new Error(`Only TESTED revisions can request activation (current: ${revision.status}).`);
  const db = await getDb();
  const approvalId = `approval_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
  const digest = bindingDigest(revisionBinding(revision, approvalId));
  await db.insert(ryzeApprovalRequests).values({ id: approvalId, userId: ownerId, sessionId: `executable_skill:${revisionId}`.slice(0, 100), toolName: EXECUTABLE_SKILL_APPROVAL_TOOL, risk: "L2_CONTROLLED_EXECUTION", inputDigest: digest, argumentKeys: JSON.stringify(EXECUTABLE_SKILL_APPROVAL_KEYS), expiresAt: approvalExpiresAt() });
  return { approvalId, digest };
}

export async function resolveExecutableSkillActivationApproval(ownerId: number, approvalId: string, decision: "approved" | "denied", resolutionRef: string): Promise<boolean> {
  const db = await getDb();
  const now = new Date();
  await db.update(ryzeApprovalRequests).set({ status: "expired" }).where(and(eq(ryzeApprovalRequests.id, approvalId), eq(ryzeApprovalRequests.userId, ownerId), eq(ryzeApprovalRequests.toolName, EXECUTABLE_SKILL_APPROVAL_TOOL), eq(ryzeApprovalRequests.status, "pending"), lte(ryzeApprovalRequests.expiresAt, now)));
  const result = await db.update(ryzeApprovalRequests).set({ status: decision, resolvedAt: now, resolutionRef: resolutionRef.slice(0, 200) }).where(and(eq(ryzeApprovalRequests.id, approvalId), eq(ryzeApprovalRequests.userId, ownerId), eq(ryzeApprovalRequests.toolName, EXECUTABLE_SKILL_APPROVAL_TOOL), eq(ryzeApprovalRequests.status, "pending"), gt(ryzeApprovalRequests.expiresAt, now)));
  return Number(result.changes) > 0;
}

export async function verifyAndConsumeExecutableSkillApproval(binding: ExecutableSkillApprovalBinding): Promise<boolean> {
  const db = await getDb();
  const now = new Date();
  await db.update(ryzeApprovalRequests).set({ status: "expired" }).where(and(eq(ryzeApprovalRequests.id, binding.approvalId), eq(ryzeApprovalRequests.userId, binding.ownerId), eq(ryzeApprovalRequests.toolName, EXECUTABLE_SKILL_APPROVAL_TOOL), eq(ryzeApprovalRequests.status, "approved"), lte(ryzeApprovalRequests.expiresAt, now)));
  const [row] = await db.select().from(ryzeApprovalRequests).where(and(eq(ryzeApprovalRequests.id, binding.approvalId), eq(ryzeApprovalRequests.userId, binding.ownerId), eq(ryzeApprovalRequests.toolName, EXECUTABLE_SKILL_APPROVAL_TOOL), eq(ryzeApprovalRequests.status, "approved"), gt(ryzeApprovalRequests.expiresAt, now))).limit(1);
  if (!row || row.status !== "approved" || !isApprovalCurrent(row.expiresAt, now)) return false;
  if (row.inputDigest !== bindingDigest(binding)) return false;
  const result = await db.update(ryzeApprovalRequests).set({ status: "consumed" }).where(and(eq(ryzeApprovalRequests.id, binding.approvalId), eq(ryzeApprovalRequests.userId, binding.ownerId), eq(ryzeApprovalRequests.toolName, EXECUTABLE_SKILL_APPROVAL_TOOL), eq(ryzeApprovalRequests.inputDigest, bindingDigest(binding)), eq(ryzeApprovalRequests.status, "approved"), gt(ryzeApprovalRequests.expiresAt, now)));
  return Number(result.changes) > 0;
}
