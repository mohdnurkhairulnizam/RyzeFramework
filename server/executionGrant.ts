import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "./db";
import { ryzeGovernedDispatchJobs, ryzeGovernedExecutionGrants, ryzeSelfModificationApprovals } from "../drizzle/schema";

const opaque = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

export type ExecutionGrantBinding = {
  ownerId: number; ownerScope: string; taskId: string; proposalId: string; proposalHash: string;
  snapshotId: string; snapshotHash: string; workspaceId: string; workspaceManifestHash: string;
  profile: string; capabilityKey: string; channel: "telegram"; deliveryTarget: string; approvalId: string;
  telegramUserId: string; telegramChatId: string; telegramRequestMessageId: string;
};

export async function issueExecutionGrant(binding: ExecutionGrantBinding, ttlMs = 5 * 60_000) {
  if (!Number.isSafeInteger(binding.ownerId) || ttlMs <= 0 || ttlMs > 60 * 60_000) throw new Error("Invalid execution grant bounds.");
  const grantId = `grant_${opaque(24)}`;
  const secret = opaque(32);
  const now = new Date();
  const db = await getDb();
  const approvalConditions = [
    eq(ryzeSelfModificationApprovals.id, binding.approvalId),
    eq(ryzeSelfModificationApprovals.userId, binding.ownerId),
    eq(ryzeSelfModificationApprovals.proposalId, binding.proposalId),
    eq(ryzeSelfModificationApprovals.proposalHash, binding.proposalHash),
    eq(ryzeSelfModificationApprovals.channel, "telegram"),
    eq(ryzeSelfModificationApprovals.deliveryTarget, binding.deliveryTarget),
    eq(ryzeSelfModificationApprovals.status, "consumed"),
  ];
  if (binding.telegramUserId && binding.telegramChatId && binding.telegramRequestMessageId) {
    approvalConditions.push(
      eq(ryzeSelfModificationApprovals.telegramUserId, binding.telegramUserId),
      eq(ryzeSelfModificationApprovals.telegramChatId, binding.telegramChatId),
      eq(ryzeSelfModificationApprovals.telegramRequestMessageId, binding.telegramRequestMessageId),
      eq(ryzeSelfModificationApprovals.sourceSnapshotId, binding.snapshotId),
      eq(ryzeSelfModificationApprovals.sourceSnapshotHash, binding.snapshotHash),
      eq(ryzeSelfModificationApprovals.workspaceId, binding.workspaceId),
      eq(ryzeSelfModificationApprovals.workspaceManifestHash, binding.workspaceManifestHash),
      eq(ryzeSelfModificationApprovals.executionProfile, binding.profile),
      eq(ryzeSelfModificationApprovals.capabilityKey, binding.capabilityKey),
    );
  }
  const approval = (await db.select().from(ryzeSelfModificationApprovals).where(and(...approvalConditions)).limit(1))[0];
  if (!approval || approval.expiresAt.getTime() <= Date.now()) throw new Error("A current exact Telegram owner approval is required before issuing an execution grant.");
  await db.insert(ryzeGovernedExecutionGrants).values({
    id: grantId, ...binding, nonceHash: digest(secret), status: "pending", issuedAt: now,
    expiresAt: new Date(now.getTime() + ttlMs),
  });
  return { grantId, secret, expiresAt: new Date(now.getTime() + ttlMs) };
}

export async function revokeExecutionGrant(grantId: string, ownerId: number) {
  const db = await getDb();
  const result = await db.update(ryzeGovernedExecutionGrants).set({ status: "revoked", revokedAt: new Date() })
    .where(and(eq(ryzeGovernedExecutionGrants.id, grantId), eq(ryzeGovernedExecutionGrants.ownerId, ownerId), eq(ryzeGovernedExecutionGrants.status, "pending")));
  return result.changes === 1;
}

export async function consumeExecutionGrant(input: { grantId: string; secret: string; ownerId: number; binding: ExecutionGrantBinding }) {
  const db = await getDb();
  return db.transaction((tx) => {
    const row = tx.select().from(ryzeGovernedExecutionGrants).where(and(eq(ryzeGovernedExecutionGrants.id, input.grantId), eq(ryzeGovernedExecutionGrants.ownerId, input.ownerId))).limit(1).all()[0];
    if (!row || row.status !== "pending" || row.expiresAt.getTime() <= Date.now() || !crypto.timingSafeEqual(Buffer.from(row.nonceHash), Buffer.from(digest(input.secret)))) throw new Error("Execution grant is invalid, expired, revoked, or already consumed.");
    for (const key of ["ownerScope", "taskId", "proposalId", "proposalHash", "snapshotId", "snapshotHash", "workspaceId", "workspaceManifestHash", "profile", "capabilityKey", "channel", "deliveryTarget", "approvalId"] as const) {
      if (row[key] !== input.binding[key]) throw new Error(`Execution grant binding mismatch: ${key}.`);
    }
    const dispatchJobId = `dispatch_${opaque(24)}`;
    const changed = tx.update(ryzeGovernedExecutionGrants).set({ status: "consumed", consumedAt: new Date(), dispatchJobId }).where(and(eq(ryzeGovernedExecutionGrants.id, input.grantId), eq(ryzeGovernedExecutionGrants.status, "pending"))).run();
    if (changed.changes !== 1) throw new Error("Execution grant was concurrently consumed.");
    tx.insert(ryzeGovernedDispatchJobs).values({ id: dispatchJobId, ownerId: row.ownerId, taskId: row.taskId, proposalId: row.proposalId, grantId: row.id, status: "queued", createdAt: new Date() }).run();
    return { dispatchJobId, grantId: row.id };
  });
}
