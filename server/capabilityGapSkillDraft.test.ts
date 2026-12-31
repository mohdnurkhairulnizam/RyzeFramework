import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-capability-gap-skill-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "capability-gap-owner");

const db = await import("./db");
const bridge = await import("./correctionBridge");
const drafts = await import("./capabilityGapSkillDraft");
let ownerId = 0;

const GUIDANCE = "When the owner asks to summarize a local PDF, outline the requested sections and state clearly that extraction tools are not configured yet.";

async function approvedCapabilityGap(suffix: string, lesson: string) {
  const correction = await bridge.captureOwnerCorrection(ownerId, {
    sourceChannel: "dashboard-test", ownerStatement: "Ryze could not summarize the PDF I attached.",
    correctionType: "capability_gap", proposedLesson: lesson,
  });
  const approved = await bridge.approveOwnerCorrection(ownerId, correction.id, {
    ownerConfirmed: true, memoryType: "procedural", tags: [`capability-gap-${correction.id}`],
  });
  if (!approved.capabilityProposalId) throw new Error("Capability-gap approval did not create a proposal.");
  return { correctionId: correction.id, proposalRevisionId: approved.capabilityProposalId };
}

beforeAll(async () => {
  await db.getDb();
  await db.ensureLocalOwner();
  ownerId = (await db.getUserByOpenId("capability-gap-owner"))!.id;
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("capability-gap proposals become owner-controlled evolving skill drafts", () => {
  it("lists approved capability-gap proposals for the owner only", async () => {
    const { correctionId, proposalRevisionId } = await approvedCapabilityGap("list", "Add a local spreadsheet diff skill");
    const proposals = await drafts.listCapabilityGapProposals(ownerId);
    const found = proposals.find(item => item.proposalRevisionId === proposalRevisionId);
    expect(found).toMatchObject({ status: "disabled", correctionId, skillId: expect.stringMatching(/^evolving-[a-f0-9]{16}$/) });

    await db.upsertUser({ openId: "capability-gap-other", name: "other", loginMethod: "local-password", role: "user" });
    const other = (await db.getUserByOpenId("capability-gap-other"))!;
    expect((await drafts.listCapabilityGapProposals(other.id)).some(item => item.proposalRevisionId === proposalRevisionId)).toBe(false);
    await expect(drafts.prepareCapabilityGapSkillDraft(other.id, { proposalRevisionId, instructionContent: GUIDANCE })).rejects.toThrow("not found");
  });

  it("prepares a bounded declarative draft revision with an appended boundary clause", async () => {
    const { proposalRevisionId } = await approvedCapabilityGap("prepare", "Add a local calendar conflict checker");
    const before = await db.getSkillRegistryRevision(ownerId, proposalRevisionId);
    expect(before).toMatchObject({ status: "disabled", tier: "evolving", revision: "1", permissions: [] });

    const draft = await drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: `  ${GUIDANCE}  ` });
    expect(draft).toMatchObject({ status: "proposed", tier: "evolving", revision: "v2", previousRevision: "1", permissions: ["L0_READ"], activationMode: "declarative", validationStatus: "not-run", ownerApproval: null });
    expect(draft.inputContract).toMatchObject({ origin: "capability-gap", preparedFromRevisionId: proposalRevisionId });
    const review = await drafts.reviewCapabilityGapSkillDraft(ownerId, draft.id);
    expect(review.instructionContent).toBe(`${GUIDANCE}\n\n${drafts.CAPABILITY_GAP_DRAFT_BOUNDARY}`);
    expect(review.instructionContent.length).toBeLessThanOrEqual(4000);
    expect(createHash("sha256").update(review.instructionContent, "utf8").digest("hex")).toBe(draft.contentHash);

    const proposal = await db.getSkillRegistryRevision(ownerId, proposalRevisionId);
    expect(proposal?.status).toBe("disabled");
  });

  it("rejects short guidance, credential-like text, and a second open draft", async () => {
    const { proposalRevisionId } = await approvedCapabilityGap("guards", "Add a local OCR skill");
    await expect(drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: "too short" })).rejects.toThrow("characters of plain text");
    await expect(drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: `${GUIDANCE} api_key=abcdefghijklmnop1234567890` })).rejects.toThrow();
    const draft = await drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: GUIDANCE });
    await expect(drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: GUIDANCE })).rejects.toThrow("open draft revision already exists");
    expect(draft.status).toBe("proposed");
  });

  it("validates, approves, and activates only with the exact content hash, then serves the guidance", async () => {
    const { proposalRevisionId } = await approvedCapabilityGap("lifecycle", "Add a local meeting-notes formatter");
    const draft = await drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: GUIDANCE });
    const wrongHash = "0".repeat(64);
    await expect(drafts.validateCapabilityGapSkillDraft(ownerId, draft.id, wrongHash)).rejects.toThrow("exact proposed revision");
    await expect(drafts.activateCapabilityGapSkillDraft(ownerId, draft.id, draft.contentHash)).rejects.toThrow("approved declarative revision");
    const validated = await drafts.validateCapabilityGapSkillDraft(ownerId, draft.id, draft.contentHash);
    expect(validated).toMatchObject({ status: "validated", validationStatus: "passed" });
    await expect(drafts.approveCapabilityGapSkillDraft(ownerId, draft.id, wrongHash)).rejects.toThrow("exact validated revision");
    const approved = await drafts.approveCapabilityGapSkillDraft(ownerId, draft.id, draft.contentHash);
    expect(approved.status).toBe("approved");
    expect(approved.ownerApproval?.id).toMatch(/^skill_approval_/);
    const active = await drafts.activateCapabilityGapSkillDraft(ownerId, draft.id, draft.contentHash);
    expect(active.status).toBe("active");
    const guidance = await db.listActiveSkillGuidance(ownerId);
    expect(guidance.find(item => item.skillId === draft.skillId)).toMatchObject({ name: draft.name, contentHash: draft.contentHash });
    const events = await db.listSkillRegistryEvents(ownerId, draft.skillId);
    expect(events.map(event => event.action)).toEqual(expect.arrayContaining(["proposed", "validated", "approved", "activated"]));
    expect(events.find(event => event.action === "proposed" && event.revision === "v2")?.detail).toMatchObject({ origin: "capability-gap", preparedFromRevisionId: proposalRevisionId });
  });

  it("supports a follow-up revision and rollback to the prior approved revision, then disable", async () => {
    const { proposalRevisionId } = await approvedCapabilityGap("rollback", "Add a local citation checker");
    const v2 = await drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: GUIDANCE });
    await drafts.validateCapabilityGapSkillDraft(ownerId, v2.id, v2.contentHash);
    await drafts.approveCapabilityGapSkillDraft(ownerId, v2.id, v2.contentHash);
    await drafts.activateCapabilityGapSkillDraft(ownerId, v2.id, v2.contentHash);
    await expect(drafts.rollbackCapabilityGapSkill(ownerId, v2.skillId, "1")).rejects.toThrow("known-good approved revision");

    const v3 = await drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: `${GUIDANCE} Keep answers under five bullet points.` });
    expect(v3).toMatchObject({ revision: "v3", previousRevision: "v2", status: "proposed" });
    await drafts.validateCapabilityGapSkillDraft(ownerId, v3.id, v3.contentHash);
    await drafts.approveCapabilityGapSkillDraft(ownerId, v3.id, v3.contentHash);
    await drafts.activateCapabilityGapSkillDraft(ownerId, v3.id, v3.contentHash);
    expect((await db.getSkillRegistryRevision(ownerId, v2.id))?.status).toBe("monitored");

    const rolledBack = await drafts.rollbackCapabilityGapSkill(ownerId, v2.skillId, "v2");
    expect(rolledBack).toEqual({ fromRevision: "v3", activeRevision: "v2" });
    expect((await db.getSkillRegistryRevision(ownerId, v2.id))?.status).toBe("active");
    expect((await db.getSkillRegistryRevision(ownerId, v3.id))?.status).toBe("rolled_back");

    const disabled = await drafts.disableCapabilityGapSkill(ownerId, v2.skillId);
    expect(disabled.status).toBe("disabled");
    expect((await db.listActiveSkillGuidance(ownerId)).some(item => item.skillId === v2.skillId)).toBe(false);
    await expect(drafts.disableCapabilityGapSkill(ownerId, "not-a-capability-gap-skill")).rejects.toThrow("not a capability-gap draft");
  });

  it("refuses capability-gap lifecycle calls for revisions that did not originate from a capability gap", async () => {
    const { proposalRevisionId } = await approvedCapabilityGap("origin", "Add a local glossary builder");
    const draft = await drafts.prepareCapabilityGapSkillDraft(ownerId, { proposalRevisionId, instructionContent: GUIDANCE });
    await expect(drafts.reviewCapabilityGapSkillDraft(ownerId, proposalRevisionId)).rejects.toThrow("not found");
    await expect(drafts.validateCapabilityGapSkillDraft(ownerId, proposalRevisionId, draft.contentHash)).rejects.toThrow("not found");
  });
});
