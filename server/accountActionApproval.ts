import { and, eq } from "drizzle-orm";
import { ryzeApprovalRequests } from "../drizzle/schema";
import { getDb, getSqliteDatabase } from "./db";
import { approvalInputDigest } from "./approvalRequests";

/**
 * Canonical owner approval binding for prepared account actions (Stage 3 WS5).
 *
 * A prepared write action (`acct_...`) is immutable once prepared (its digest is stored and
 * re-checked by the action store). Execution requires an approval recorded in
 * ryze_approval_requests that is bound to the exact owner + actionId + approvalId:
 *
 * - Agent path: `ryze_account_execute_prepared_action` is L2, so the OpenCode bridge creates a
 *   pending request bound to the tool input and an owner resolves it (dashboard). The verifier
 *   then checks that the resolved approval matches the same actionId/approvalId.
 * - Telegram path: `/account request <actionId>` creates the pending approval in the owner's
 *   private chat and `/account approve <actionId> <approvalId>` resolves it and executes.
 *
 * The model can only request; it cannot create, resolve or consume approvals. Each approval is
 * single-use (status becomes "consumed" when the action is claimed for execution).
 */
export const ACCOUNT_ACTION_APPROVAL_TOOL = "ryze_account_execute_prepared_action";
export const ACCOUNT_ACTION_APPROVAL_KEYS = ["actionId", "approvalId"];

export function accountActionBindingDigest(actionId: string, approvalId: string) {
  return approvalInputDigest({ actionId, approvalId });
}

export async function requestAccountActionApproval(ownerId: number, actionId: string): Promise<{ approvalId: string; digest: string }> {
  const sqlite = await getSqliteDatabase();
  const row = sqlite.prepare("SELECT ownerId, readOnly, requiresApproval, status, expiresAt, provider, accountId, operation FROM ryze_account_prepared_actions WHERE ownerId=? AND actionId=?").get(ownerId, actionId) as { ownerId: number; readOnly: number; requiresApproval: number; status: string; expiresAt: number; provider: string; accountId: string; operation: string } | undefined;
  if (!row) throw new Error("Prepared account action not found for this owner.");
  if (row.readOnly || !row.requiresApproval) throw new Error("This action is read-only or does not require owner approval.");
  if (row.status !== "PREPARED" || row.expiresAt <= Date.now()) throw new Error(`Only unexpired PREPARED actions can request approval (current: ${row.status}).`);
  const approvalId = `approval_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
  const digest = accountActionBindingDigest(actionId, approvalId);
  const db = await getDb();
  await db.insert(ryzeApprovalRequests).values({ id: approvalId, userId: ownerId, sessionId: `account_action:${actionId}`.slice(0, 100), toolName: ACCOUNT_ACTION_APPROVAL_TOOL, risk: "L2_CONTROLLED_EXECUTION", inputDigest: digest, argumentKeys: JSON.stringify(ACCOUNT_ACTION_APPROVAL_KEYS) });
  return { approvalId, digest };
}

export async function resolveAccountActionApproval(ownerId: number, approvalId: string, decision: "approved" | "denied", resolutionRef: string): Promise<boolean> {
  const db = await getDb();
  const result = await db.update(ryzeApprovalRequests).set({ status: decision, resolvedAt: new Date(), resolutionRef: resolutionRef.slice(0, 200) }).where(and(eq(ryzeApprovalRequests.id, approvalId), eq(ryzeApprovalRequests.userId, ownerId), eq(ryzeApprovalRequests.toolName, ACCOUNT_ACTION_APPROVAL_TOOL), eq(ryzeApprovalRequests.status, "pending")));
  return Number(result.changes) > 0;
}

/**
 * Verifier injected into the account action store. Returns true only for an owner-resolved,
 * unexpired-by-approval approval bound to the exact actionId/approvalId, and consumes it.
 */
export async function verifyAccountActionApproval(input: { ownerId: number; actionId: string; digest: string; approvalId: string }): Promise<boolean> {
  const db = await getDb();
  const [row] = await db.select().from(ryzeApprovalRequests).where(and(eq(ryzeApprovalRequests.id, input.approvalId), eq(ryzeApprovalRequests.userId, input.ownerId), eq(ryzeApprovalRequests.toolName, ACCOUNT_ACTION_APPROVAL_TOOL))).limit(1);
  if (!row || row.status !== "approved") return false;
  if (row.inputDigest !== accountActionBindingDigest(input.actionId, input.approvalId)) return false;
  const result = await db.update(ryzeApprovalRequests).set({ status: "consumed" }).where(and(eq(ryzeApprovalRequests.id, input.approvalId), eq(ryzeApprovalRequests.status, "approved")));
  return Number(result.changes) > 0;
}
