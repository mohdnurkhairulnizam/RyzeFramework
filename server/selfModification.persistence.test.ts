import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-self-modification-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "self-mod-owner");

const db = await import("./db");
const selfModification = await import("./selfModification");
const wakeLoop = await import("./ryzeWakeLoop");

beforeAll(async () => {
  await db.getDb();
  await db.ensureLocalOwner();
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("durable governed self-modification approvals", () => {
  it("requires the exact task binding and consumes an approval once", async () => {
    const owner = await db.getUserByOpenId("self-mod-owner");
    expect(owner).toBeTruthy();
    const proposal = await selfModification.createImageProposal(owner!.id, undefined, { prompt: "a cat" });
    expect(proposal?.status).toBe("tested");
    expect(proposal?.testEvidence).toContain("fixture-v1:passed");

    const approval = await selfModification.createSelfModificationApproval(owner!.id, {
      proposalId: proposal!.id, proposalHash: proposal!.proposalHash, channel: "dashboard",
      deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET, confirmationCode: "cat-secret-2026",
    });
    await expect(selfModification.consumeSelfModificationApproval(owner!.id, {
      approvalId: approval.id, proposalId: proposal!.id, proposalHash: proposal!.proposalHash,
      goal: `${proposal!.goal} changed`, channel: "dashboard", deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET, confirmationCode: "cat-secret-2026",
    })).rejects.toThrow(/binding/);

    await expect(selfModification.consumeSelfModificationApproval(owner!.id, {
      approvalId: approval.id, proposalId: proposal!.id, proposalHash: proposal!.proposalHash,
      goal: proposal!.goal, channel: "dashboard", deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET, confirmationCode: "wrong-code-2026",
    })).rejects.toThrow(/invalid/);

    const consumed = await selfModification.consumeSelfModificationApproval(owner!.id, {
      approvalId: approval.id, proposalId: proposal!.id, proposalHash: proposal!.proposalHash,
      goal: proposal!.goal, channel: "dashboard", deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET, confirmationCode: "cat-secret-2026",
    });
    expect(consumed.proposalId).toBe(proposal!.id);
    await expect(selfModification.consumeSelfModificationApproval(owner!.id, {
      approvalId: approval.id, proposalId: proposal!.id, proposalHash: proposal!.proposalHash,
      goal: proposal!.goal, channel: "dashboard", deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET, confirmationCode: "cat-secret-2026",
    })).rejects.toThrow(/consumed/);
    await wakeLoop.runApprovedWorkWake();
  });

  it("executes only the consumed approved proposal and records a generated artifact", async () => {
    const owner = await db.getUserByOpenId("self-mod-owner");
    const proposal = await selfModification.createImageProposal(owner!.id, undefined, { prompt: "a cat under a blue sky" });
    const approval = await selfModification.createSelfModificationApproval(owner!.id, {
      proposalId: proposal!.id, proposalHash: proposal!.proposalHash, channel: "telegram",
      deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET, confirmationCode: "cat-secret-2027",
    });
    await selfModification.consumeSelfModificationApproval(owner!.id, {
      approvalId: approval.id, proposalId: proposal!.id, proposalHash: proposal!.proposalHash,
      goal: proposal!.goal, channel: "telegram", deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET, confirmationCode: "cat-secret-2027",
    });
    const wake = await wakeLoop.runApprovedWorkWake();
    expect(wake.checked).toBe(1);
    expect(wake.executed).toBe(1);
    expect((await selfModification.getSelfModificationProposal(owner!.id, proposal!.id))?.status).toBe("delivered");
  });

  it("uses one configured master approval code without exposing its hash", async () => {
    const owner = await db.getUserByOpenId("self-mod-owner");
    await db.setSelfModificationApprovalCode(owner!.id, "master-cat-code-2026");
    expect(await db.getSelfModificationApprovalCodeHash(owner!.id)).toMatch(/^[a-f0-9]{64}$/);
    const proposal = await selfModification.createImageProposal(owner!.id, undefined, { prompt: "a cat in a cafe" });
    const approval = await selfModification.createSelfModificationMasterApproval(owner!.id, {
      proposalId: proposal!.id, proposalHash: proposal!.proposalHash, channel: "dashboard",
      deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET,
    });
    const consumed = await selfModification.consumeSelfModificationMasterApproval(owner!.id, {
      approvalId: approval.id, proposalId: proposal!.id, proposalHash: proposal!.proposalHash,
      goal: proposal!.goal, channel: "dashboard", deliveryTarget: selfModification.IMAGE_DELIVERY_TARGET,
    });
    expect(consumed.proposalId).toBe(proposal!.id);
    expect((await selfModification.getSelfModificationProposal(owner!.id, proposal!.id))?.status).toBe("owner_approved");
  });
});
