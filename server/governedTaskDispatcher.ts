import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "./db";
import { ryzeGovernedDispatchJobs } from "../drizzle/schema";
import { consumeExecutionGrant, type ExecutionGrantBinding } from "./executionGrant";

export type GovernedDispatchExecutor<T> = (job: { dispatchJobId: string; grantId: string }) => Promise<T>;

/** The only server-side seam allowed to turn an approved execution grant into work. */
export async function dispatchGovernedTask<T>(input: {
  grantId: string; secret: string; ownerId: number; binding: ExecutionGrantBinding;
  execute: GovernedDispatchExecutor<T>;
}) {
  const claim = await consumeExecutionGrant({ grantId: input.grantId, secret: input.secret, ownerId: input.ownerId, binding: input.binding });
  const db = await getDb();
  await db.update(ryzeGovernedDispatchJobs).set({ status: "running", startedAt: new Date() }).where(and(eq(ryzeGovernedDispatchJobs.id, claim.dispatchJobId), eq(ryzeGovernedDispatchJobs.status, "queued")));
  try {
    const result = await input.execute(claim);
    await db.update(ryzeGovernedDispatchJobs).set({ status: "succeeded", finishedAt: new Date() }).where(eq(ryzeGovernedDispatchJobs.id, claim.dispatchJobId));
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "governed dispatch failed";
    await db.update(ryzeGovernedDispatchJobs).set({ status: "failed", finishedAt: new Date(), failureReason: message }).where(eq(ryzeGovernedDispatchJobs.id, claim.dispatchJobId));
    throw error;
  }
}

export async function reconcileGovernedDispatchJobs(ownerId: number) {
  const db = await getDb();
  const jobs = await db.select().from(ryzeGovernedDispatchJobs).where(and(
    eq(ryzeGovernedDispatchJobs.ownerId, ownerId),
    inArray(ryzeGovernedDispatchJobs.status, ["queued", "running"]),
  ));
  const now = new Date();
  for (const job of jobs.filter(row => row.status === "running")) {
    await db.update(ryzeGovernedDispatchJobs).set({ status: "interrupted", finishedAt: now, failureReason: "Process restart occurred after governed execution may have started; recovery classification is required." }).where(and(eq(ryzeGovernedDispatchJobs.id, job.id), eq(ryzeGovernedDispatchJobs.status, "running")));
  }
  return { queued: jobs.filter(row => row.status === "queued").map(row => row.id), interrupted: jobs.filter(row => row.status === "running").map(row => row.id) };
}
