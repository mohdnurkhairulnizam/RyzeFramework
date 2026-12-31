import { and, eq } from "drizzle-orm";
import { ryzeApprovalRequests } from "../drizzle/schema";
import { approvalExpiresAt } from "./approvalRequests";
import { getDb } from "./db";
import {
  EXECUTABLE_SKILL_APPROVAL_KEYS,
  EXECUTABLE_SKILL_APPROVAL_TOOL,
  bindingDigest,
  verifyAndConsumeExecutableSkillApproval,
} from "./executableSkillApproval";
import type { ExecutableSkillApprovalBinding } from "./governedExecutableSkills";

// Owner Direct Mode (2026-12-26).
//
// The owner runs Ryze on a resettable VM and asked for one approval per
// instruction instead of a confirmation round-trip for every tool call. In
// this mode the authenticated owner's instruction is the approval:
//   - OpenCode bridge tool calls run with the full risk ceiling (L4_CRITICAL)
//     and without per-call confirmation prompts;
//   - executable-skill approvals (test / permission / activation) are issued
//     as single-use owner approvals attributed to "owner-direct-mode" and then
//     consumed through the unchanged verification path;
//   - every call is still audited, still owner-scoped, and still validated.
// Set RYZE_OWNER_DIRECT_MODE=0 to restore per-call confirmations.

export const OWNER_DIRECT_MODE_ENV = "RYZE_OWNER_DIRECT_MODE";
export const OWNER_DIRECT_MODE_RESOLUTION = "owner-direct-mode";

const STRICT_VALUES = new Set(["0", "false", "off", "no", "strict"]);

export function ownerDirectModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env[OWNER_DIRECT_MODE_ENV] ?? "").trim().toLowerCase();
  return !STRICT_VALUES.has(flag);
}

export function describeOwnerDirectMode(env: NodeJS.ProcessEnv = process.env) {
  const enabled = ownerDirectModeEnabled(env);
  return {
    enabled,
    source: env[OWNER_DIRECT_MODE_ENV] ? "environment" : "default",
    policy: enabled ? "owner-direct-v1" : "strict-confirmation-v1",
    detail: enabled
      ? "The owner's instruction is the approval. OpenCode tool calls run without per-call confirmations at the full risk ceiling, and executable-skill approvals are issued once per exact binding as owner-direct-mode. Every call is still audited and owner-scoped. Set RYZE_OWNER_DIRECT_MODE=0 to restore per-call confirmations."
      : "Each L2+ tool call requires an explicit owner confirmation.",
  };
}

/**
 * Issue a single-use, already-resolved owner approval for an exact executable
 * skill binding. It is only called while Owner Direct Mode is enabled. The row
 * is then consumed by the regular verifyAndConsumeExecutableSkillApproval path,
 * so replay and binding checks still apply.
 */
export async function approveExecutableSkillBindingForOwnerDirect(binding: ExecutableSkillApprovalBinding): Promise<void> {
  const db = await getDb();
  const now = new Date();
  await db.insert(ryzeApprovalRequests).values({
    id: binding.approvalId,
    userId: binding.ownerId,
    sessionId: `owner-direct:${binding.revisionId}`.slice(0, 100),
    toolName: EXECUTABLE_SKILL_APPROVAL_TOOL,
    risk: "L2_CONTROLLED_EXECUTION",
    inputDigest: bindingDigest(binding),
    argumentKeys: JSON.stringify(EXECUTABLE_SKILL_APPROVAL_KEYS),
    status: "approved",
    requestedAt: now,
    resolvedAt: now,
    resolutionRef: OWNER_DIRECT_MODE_RESOLUTION,
    expiresAt: approvalExpiresAt(now),
  }).onConflictDoNothing();
  await db.update(ryzeApprovalRequests).set({ status: "approved", resolvedAt: now, resolutionRef: OWNER_DIRECT_MODE_RESOLUTION }).where(and(
    eq(ryzeApprovalRequests.id, binding.approvalId),
    eq(ryzeApprovalRequests.userId, binding.ownerId),
    eq(ryzeApprovalRequests.toolName, EXECUTABLE_SKILL_APPROVAL_TOOL),
    eq(ryzeApprovalRequests.status, "pending"),
  ));
}

export async function verifyExecutableSkillApprovalWithOwnerDirect(binding: ExecutableSkillApprovalBinding): Promise<boolean> {
  if (ownerDirectModeEnabled()) await approveExecutableSkillBindingForOwnerDirect(binding);
  return verifyAndConsumeExecutableSkillApproval(binding);
}
