import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ENV } from "./_core/env";
import { validateWorkspaceRelativePath, type WorkspaceManifest } from "./governedOpenCodeWorkspace";
import type { ExactSelfEvolutionProposal } from "./governedSelfEvolution";
import { promoteApprovedGovernedProposal, type GovernedPromotionAdapter } from "./governedPromotionCoordinator";

const ROOT_NAME = "governed-revisions";
const ACTIVE_FILE = "active-revision.json";
const revisionPattern = /^[A-Za-z0-9_.:/-]{1,256}$/;

function storeRoot() {
  return path.resolve(ENV.localDataDir, ROOT_NAME);
}

function revisionDirectory(revision: string) {
  if (!revisionPattern.test(revision)) throw new Error("Revision is outside the governed store boundary.");
  const key = crypto.createHash("sha256").update(revision, "utf8").digest("hex");
  return path.join(storeRoot(), "revisions", key);
}

function assertInside(root: string, candidate: string) {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  if (resolvedCandidate !== resolvedRoot && !resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)) throw new Error("Governed revision path escaped its root.");
  return resolvedCandidate;
}

function writeAtomic(filePath: string, value: unknown) {
  const parent = path.dirname(filePath);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, filePath);
}

function readActiveRevision() {
  const filePath = path.join(storeRoot(), ACTIVE_FILE);
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!parsed || typeof parsed !== "object" || typeof (parsed as { revision?: unknown }).revision !== "string") return null;
    const revision = (parsed as { revision: string }).revision;
    if (!revisionPattern.test(revision)) return null;
    return revision;
  } catch {
    return null;
  }
}

function copyDeclaredFiles(proposal: ExactSelfEvolutionProposal, workspace: WorkspaceManifest, destination: string) {
  const declared = [
    ...proposal.evidence.changedFiles.map(file => ({ path: file.path, bytes: file.bytes, digest: file.digest, kind: "changed" as const })),
    ...proposal.evidence.artifacts.map(file => ({ path: file.path, bytes: file.bytes, digest: file.digest, kind: "artifact" as const })),
  ];
  if (!declared.length) throw new Error("Promotion requires at least one declared changed file or artifact.");
  const allowed = new Set(proposal.allowedPaths.map(validateWorkspaceRelativePath));
  const seen = new Set<string>();
  for (const file of declared) {
    const relative = validateWorkspaceRelativePath(file.path);
    if (seen.has(relative)) throw new Error("A declared promotion path appears more than once.");
    seen.add(relative);
    if (!allowed.has(relative)) throw new Error("Changed file is outside the approved promotion scope.");
    const source = assertInside(workspace.root, path.join(workspace.root, relative));
    const target = assertInside(destination, path.join(destination, relative));
    const stat = fs.lstatSync(source);
    if (!stat.isFile()) throw new Error("Promotion accepts regular declared files only.");
    if (stat.size !== file.bytes) throw new Error("Declared file size does not match the approved evidence.");
    const digest = crypto.createHash("sha256").update(fs.readFileSync(source)).digest("hex");
    if (digest !== file.digest) throw new Error("Declared file digest does not match the approved evidence.");
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(target, 0o600);
  }
}

export function createGovernedRevisionStoreAdapter(): GovernedPromotionAdapter {
  return {
    async promote({ proposal, workspace, checkpointId }) {
      const destination = revisionDirectory(proposal.workspaceRevision);
      if (fs.existsSync(destination)) throw new Error("The governed target revision already exists.");
      fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
      try {
        copyDeclaredFiles(proposal, workspace, destination);
        writeAtomic(path.join(destination, "revision-manifest.json"), { version: "governed-revision-v1", revision: proposal.workspaceRevision, proposalId: proposal.proposalId, checkpointId, files: [
          ...proposal.evidence.changedFiles.map(file => ({ path: file.path, bytes: file.bytes, digest: file.digest, kind: "changed" })),
          ...proposal.evidence.artifacts.map(file => ({ path: file.path, bytes: file.bytes, digest: file.digest, kind: "artifact", mediaType: file.mediaType })),
        ] });
        writeAtomic(path.join(storeRoot(), ACTIVE_FILE), { version: "governed-active-revision-v1", revision: proposal.workspaceRevision, proposalId: proposal.proposalId, checkpointId });
        return readActiveRevision() ?? "";
      } catch (error) {
        fs.rmSync(destination, { recursive: true, force: true });
        throw error;
      }
    },
    async restore({ activeRevision }) {
      const destination = revisionDirectory(activeRevision);
      if (!fs.existsSync(path.join(destination, "revision-manifest.json"))) throw new Error("The governed restore revision is not present in the managed revision store.");
      writeAtomic(path.join(storeRoot(), ACTIVE_FILE), { version: "governed-active-revision-v1", revision: activeRevision, restored: true });
      return readActiveRevision() ?? "";
    },
  };
}

export function readGovernedActiveRevision() {
  return readActiveRevision();
}

export function governedRevisionStoreRoot() {
  return storeRoot();
}

export async function createCandidateGovernedRevision(input: {
  proposal: ExactSelfEvolutionProposal;
  workspace: WorkspaceManifest;
  checkpointId: string;
  approvalId: string;
  proposalRecordId: string;
  taskId: string;
  snapshotId: string;
  snapshotHash: string;
  profile: WorkspaceManifest["profile"];
}) {
  const candidateId = `candidate_${crypto.createHash("sha256").update(`${input.proposal.proposalHash}:${input.checkpointId}:${input.approvalId}`).digest("hex")}`;
  const destination = revisionDirectory(candidateId);
  if (fs.existsSync(destination)) throw new Error("The governed candidate revision already exists and cannot be overwritten.");
  fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
  try {
    copyDeclaredFiles(input.proposal, input.workspace, destination);
    const manifest = {
      version: "governed-candidate-revision-v1",
      candidateId,
      taskId: input.taskId,
      proposalRecordId: input.proposalRecordId,
      proposalId: input.proposal.proposalId,
      proposalHash: input.proposal.proposalHash,
      approvalId: input.approvalId,
      checkpointId: input.checkpointId,
      snapshotId: input.snapshotId,
      snapshotHash: input.snapshotHash,
      workspaceId: input.workspace.workspaceId,
      workspaceManifestHash: crypto.createHash("sha256").update(JSON.stringify(input.workspace)).digest("hex"),
      profile: input.profile,
      files: [...input.proposal.evidence.changedFiles.map(file => ({ ...file, kind: "changed" })), ...input.proposal.evidence.artifacts.map(file => ({ ...file, kind: "artifact" }))],
      activePointerModified: false,
    };
    writeAtomic(path.join(destination, "candidate-manifest.json"), manifest);
    return { candidateId, candidatePath: destination, verified: true as const, manifest };
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

export function promoteApprovedProposalToLocalRevisionStore(input: Omit<Parameters<typeof promoteApprovedGovernedProposal>[0], "adapter">) {
  return promoteApprovedGovernedProposal({ ...input, adapter: createGovernedRevisionStoreAdapter() });
}

export type CandidateRevisionFile = { path: string; bytes: number; digest: string; kind: "changed" | "artifact"; mediaType?: string };
export type CandidateRevisionManifest = {
  version: "governed-candidate-revision-v1";
  candidateId: string;
  taskId: string;
  proposalRecordId: string;
  proposalId: string;
  proposalHash: string;
  approvalId: string;
  checkpointId: string;
  snapshotId: string;
  snapshotHash: string;
  workspaceId: string;
  workspaceManifestHash: string;
  profile: string;
  files: CandidateRevisionFile[];
  activePointerModified: false;
};

const candidatePattern = /^candidate_[a-f0-9]{64}$/;
const digestPattern = /^[a-f0-9]{64}$/;

export function candidateRevisionDirectory(candidateId: string) {
  if (!candidatePattern.test(candidateId)) throw new Error("Invalid candidate revision identifier.");
  return revisionDirectory(candidateId);
}

/** Read and fully verify a candidate revision manifest and every declared file. */
export function readCandidateRevisionManifest(candidateId: string): { manifest: CandidateRevisionManifest; directory: string } {
  const directory = candidateRevisionDirectory(candidateId);
  const manifestPath = path.join(directory, "candidate-manifest.json");
  const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as CandidateRevisionManifest;
  if (!parsed || parsed.version !== "governed-candidate-revision-v1" || parsed.candidateId !== candidateId) throw new Error("The candidate revision manifest is invalid.");
  if (typeof parsed.proposalRecordId !== "string" || !/^[A-Za-z0-9_-]{8,120}$/.test(parsed.proposalRecordId)) throw new Error("The candidate manifest proposal record is invalid.");
  if (parsed.activePointerModified !== false) throw new Error("The candidate manifest claims an active pointer change.");
  for (const key of ["proposalHash", "snapshotHash", "workspaceManifestHash"] as const) if (!digestPattern.test(parsed[key])) throw new Error(`The candidate manifest ${key} is invalid.`);
  if (!Array.isArray(parsed.files) || parsed.files.length === 0 || parsed.files.length > 256) throw new Error("The candidate manifest declares no bounded files.");
  for (const file of parsed.files) {
    const relative = validateWorkspaceRelativePath(file.path);
    const absolute = assertInside(directory, path.join(directory, relative));
    const stat = fs.lstatSync(absolute);
    if (!stat.isFile()) throw new Error("Candidate files must be regular files.");
    if (stat.size !== file.bytes) throw new Error("Candidate file size does not match its manifest.");
    if (crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex") !== file.digest) throw new Error("Candidate file digest does not match its manifest.");
  }
  return { manifest: parsed, directory };
}

/** Copy a verified candidate into the managed revision store and switch the active pointer. */
export function promoteVerifiedCandidateRevision(manifest: CandidateRevisionManifest, sourceDirectory: string) {
  const revision = `candidate-${crypto.createHash("sha256").update(JSON.stringify(manifest.files.map(file => [file.path, file.digest]))).digest("hex").slice(0, 24)}`;
  const destination = revisionDirectory(revision);
  if (fs.existsSync(destination)) throw new Error("The governed target revision already exists.");
  fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
  try {
    for (const file of manifest.files) {
      const relative = validateWorkspaceRelativePath(file.path);
      const source = assertInside(sourceDirectory, path.join(sourceDirectory, relative));
      const target = assertInside(destination, path.join(destination, relative));
      const bytes = fs.readFileSync(source);
      if (bytes.length !== file.bytes || crypto.createHash("sha256").update(bytes).digest("hex") !== file.digest) throw new Error("Candidate file changed during promotion.");
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, bytes, { mode: 0o600, flag: "wx" });
    }
    writeAtomic(path.join(destination, "revision-manifest.json"), { version: "governed-revision-v1", revision, proposalId: manifest.proposalId, candidateId: manifest.candidateId, checkpointId: manifest.checkpointId, approvalId: manifest.approvalId, files: manifest.files });
    return { revision, destination };
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

export function verifyManagedRevision(revision: string) {
  if (!revisionPattern.test(revision)) throw new Error("Invalid revision.");
  const directory = revisionDirectory(revision);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, "revision-manifest.json"), "utf8")) as { revision: string; files: CandidateRevisionFile[] };
  if (manifest.revision !== revision) throw new Error("The managed revision manifest does not match the requested revision.");
  for (const file of manifest.files) {
    const absolute = assertInside(directory, path.join(directory, validateWorkspaceRelativePath(file.path)));
    if (crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex") !== file.digest) throw new Error("A managed revision file failed post-promotion verification.");
  }
  return manifest;
}

export function switchActiveRevision(revision: string | null, extra: Record<string, unknown> = {}) {
  if (revision === null) {
    fs.rmSync(path.join(storeRoot(), ACTIVE_FILE), { force: true });
    return null;
  }
  if (!revisionPattern.test(revision)) throw new Error("Revision is outside the governed store boundary.");
  writeAtomic(path.join(storeRoot(), ACTIVE_FILE), { version: "governed-active-revision-v1", revision, ...extra });
  return readActiveRevision();
}

export function removeManagedRevision(revision: string) {
  const directory = revisionDirectory(revision);
  if (readActiveRevision() === revision) throw new Error("The active revision cannot be removed.");
  fs.rmSync(directory, { recursive: true, force: true });
}
