import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tempDir = await mkdtemp(path.join(os.tmpdir(), "ryze-correction-bridge-"));
process.env.RYZE_LOCAL_MODE = "true";
process.env.RYZE_DATA_DIR = tempDir;
process.env.RYZE_DATABASE_PATH = path.join(tempDir, "data", "ryze.sqlite");
process.env.RYZE_STORAGE_DIR = path.join(tempDir, "files");
process.env.JWT_SECRET = "synthetic-correction-bridge-test-secret";
process.env.RYZE_LOCAL_OWNER_OPEN_ID = "synthetic-owner";
process.env.RYZE_LOCAL_OWNER_NAME = "Synthetic Owner";

try {
  const { ensureLocalOwner, createSession, createTask, getDb, closeDb, listSkillRegistryRevisions } = await import("../server/db");
  const { captureOwnerCorrection, approveOwnerCorrection, retrieveCorrectionLessons } = await import("../server/correctionBridge");

  const owner = await ensureLocalOwner();
  const session = await createSession(owner.id, "Correction bridge smoke test");
  const task = await createTask(owner.id, session.id, "Determine why the answer selected the wrong artifact.", "safe_analysis");
  const correction = await captureOwnerCorrection(owner.id, {
    sourceChannel: "synthetic-test",
    sourceTaskId: task.id,
    sourceSessionId: session.id,
    sourceMessageRef: "synthetic-message-1",
    originalRequestRef: task.id,
    originalAnswerRef: "synthetic-answer-1",
    ownerStatement: "The answer was wrong because it treated a capability gap as a Telegram transport problem.",
    correctionType: "capability_gap",
    proposedLesson: "Separate transport failures from interpretation and artifact-selection failures before changing Telegram code.",
  });
  if (correction.approvalStatus !== "pending") throw new Error("Correction was not captured as pending.");

  const approved = await approveOwnerCorrection(owner.id, correction.id, {
    ownerConfirmed: true,
    memoryType: "procedural",
    tags: ["correction", "capability-gap", "transport-boundary"],
  });
  if (!approved.memory || approved.capabilityProposalId === null) throw new Error("Approval did not create the lesson and disabled proposal.");

  const lessons = await retrieveCorrectionLessons(owner.id, "transport interpretation artifact selection", 12);
  if (!lessons.some((lesson) => lesson.id === approved.memory.id && lesson.status === "active")) {
    throw new Error("Approved lesson was not available through bounded retrieval.");
  }
  const proposals = await listSkillRegistryRevisions(owner.id, approved.memory.id);
  const disabledProposals = (await listSkillRegistryRevisions(owner.id)).filter((proposal: any) => proposal.status === "disabled");
  if (!disabledProposals.length) throw new Error("Capability-gap proposal was not left disabled.");

  console.log(JSON.stringify({
    result: "PASS",
    ownerScoped: true,
    correctionId: correction.id,
    correctionStatus: "approved",
    lessonId: approved.memory.id,
    lessonStatus: approved.memory.status,
    retrieved: true,
    disabledCapabilityProposal: true,
    proposalCount: disabledProposals.length,
    unrelatedSkillLookupCount: proposals.length,
  }, null, 2));
  await closeDb();
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
