import crypto from "node:crypto";
import { validateWorkspaceRelativePath, sanitizeEvidence } from "./governedOpenCodeWorkspace";

export const EVIDENCE_KINDS = [
  "exact_diff",
  "changed_files",
  "test_report",
  "type_check_report",
  "build_report",
  "artifact_manifest",
  "sanitized_log",
  "watchdog_incident",
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export type EvidenceStatus = "passed" | "failed" | "not_run" | "blocked";

const MAX_DIFF_BYTES = 512 * 1024;
const MAX_FILES = 256;
const MAX_REPORTS = 64;
const MAX_ARTIFACTS = 128;
const MAX_LOGS = 64;
const MAX_WATCHDOG_REFS = 64;
const MAX_TEXT_BYTES = 16 * 1024;
const digestPattern = /^[a-f0-9]{64}$/;
const referencePattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;

export type EvidenceFile = {
  path: string;
  change: "added" | "modified" | "deleted";
  bytes: number;
  digest: string;
};

export type EvidenceReport = {
  kind: Extract<EvidenceKind, "test_report" | "type_check_report" | "build_report">;
  name: string;
  status: EvidenceStatus;
  command: string;
  summary: string;
  durationMs: number;
};

export type EvidenceArtifact = {
  path: string;
  bytes: number;
  digest: string;
  mediaType: string;
};

export type GovernedEvidenceInput = {
  jobId: string;
  proposalId: string;
  ownerScope: string;
  baselineRevision: string;
  workspaceRevision: string;
  exactDiff?: string;
  changedFiles: EvidenceFile[];
  reports?: EvidenceReport[];
  artifacts?: EvidenceArtifact[];
  sanitizedLogs?: string[];
  watchdogIncidentRefs?: string[];
};

export type GovernedEvidence = {
  version: "governed-evidence-v1";
  jobId: string;
  proposalId: string;
  ownerScope: string;
  baselineRevision: string;
  workspaceRevision: string;
  exactDiff: string | null;
  exactDiffDigest: string | null;
  changedFiles: EvidenceFile[];
  reports: EvidenceReport[];
  artifacts: EvidenceArtifact[];
  sanitizedLogs: string[];
  watchdogIncidentRefs: string[];
  evidenceDigest: string;
};

function boundedText(value: string, label: string, maxBytes = MAX_TEXT_BYTES) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required.`);
  const sanitized = sanitizeEvidence(value, maxBytes);
  if (Buffer.byteLength(sanitized, "utf8") > maxBytes) throw new Error(`${label} exceeds the governed limit.`);
  return sanitized;
}

function digest(value: unknown) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function assertDigest(value: string, label: string) {
  if (!digestPattern.test(value)) throw new Error(`${label} must be a SHA-256 digest.`);
}

function assertCount(value: number, max: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) throw new Error(`${label} exceeds the governed limit.`);
}

function normalizeFile(file: EvidenceFile): EvidenceFile {
  if (!file || !["added", "modified", "deleted"].includes(file.change)) throw new Error("Invalid changed-file record.");
  const normalizedPath = validateWorkspaceRelativePath(file.path);
  if (!Number.isSafeInteger(file.bytes) || file.bytes < 0) throw new Error("Changed-file byte count is invalid.");
  assertDigest(file.digest, "Changed-file digest");
  return { path: normalizedPath, change: file.change, bytes: file.bytes, digest: file.digest };
}

function normalizeReport(report: EvidenceReport): EvidenceReport {
  if (!report || !["test_report", "type_check_report", "build_report"].includes(report.kind)) throw new Error("Invalid evidence report kind.");
  if (!["passed", "failed", "not_run", "blocked"].includes(report.status)) throw new Error("Invalid evidence report status.");
  if (!Number.isSafeInteger(report.durationMs) || report.durationMs < 0) throw new Error("Evidence report duration is invalid.");
  return {
    kind: report.kind,
    name: boundedText(report.name, "Evidence report name", 256),
    status: report.status,
    command: boundedText(report.command, "Evidence report command", 1024),
    summary: boundedText(report.summary, "Evidence report summary"),
    durationMs: report.durationMs,
  };
}

function normalizeArtifact(artifact: EvidenceArtifact): EvidenceArtifact {
  const normalizedPath = validateWorkspaceRelativePath(artifact.path);
  if (!Number.isSafeInteger(artifact.bytes) || artifact.bytes < 0) throw new Error("Artifact byte count is invalid.");
  assertDigest(artifact.digest, "Artifact digest");
  return { path: normalizedPath, bytes: artifact.bytes, digest: artifact.digest, mediaType: boundedText(artifact.mediaType, "Artifact media type", 128) };
}

export function collectGovernedEvidence(input: GovernedEvidenceInput): GovernedEvidence {
  const changedFiles = [...input.changedFiles].map(normalizeFile).sort((a, b) => a.path.localeCompare(b.path));
  const reports = [...(input.reports ?? [])].map(normalizeReport).sort((a, b) => `${a.kind}:${a.name}`.localeCompare(`${b.kind}:${b.name}`));
  const artifacts = [...(input.artifacts ?? [])].map(normalizeArtifact).sort((a, b) => a.path.localeCompare(b.path));
  assertCount(changedFiles.length, MAX_FILES, "Changed-file evidence");
  assertCount(reports.length, MAX_REPORTS, "Report evidence");
  assertCount(artifacts.length, MAX_ARTIFACTS, "Artifact evidence");

  const exactDiff = input.exactDiff === undefined ? null : sanitizeEvidence(input.exactDiff, MAX_DIFF_BYTES);
  if (exactDiff !== null && !exactDiff.trim()) throw new Error("Exact diff cannot be empty when provided.");
  const sanitizedLogs = (input.sanitizedLogs ?? []).map((value, index) => boundedText(value, `Sanitized log ${index + 1}`));
  const watchdogIncidentRefs = Array.from(new Set(input.watchdogIncidentRefs ?? []));
  assertCount(sanitizedLogs.length, MAX_LOGS, "Sanitized log evidence");
  assertCount(watchdogIncidentRefs.length, MAX_WATCHDOG_REFS, "Watchdog incident evidence");
  if (watchdogIncidentRefs.some(ref => !referencePattern.test(ref))) throw new Error("Invalid watchdog incident reference.");

  const evidence: Omit<GovernedEvidence, "evidenceDigest"> = {
    version: "governed-evidence-v1",
    jobId: boundedText(input.jobId, "Job identifier", 120),
    proposalId: boundedText(input.proposalId, "Proposal identifier", 120),
    ownerScope: boundedText(input.ownerScope, "Owner scope", 80),
    baselineRevision: boundedText(input.baselineRevision, "Baseline revision", 256),
    workspaceRevision: boundedText(input.workspaceRevision, "Workspace revision", 256),
    exactDiff,
    exactDiffDigest: exactDiff === null ? null : digest(exactDiff),
    changedFiles: changedFiles,
    reports,
    artifacts,
    sanitizedLogs,
    watchdogIncidentRefs: watchdogIncidentRefs.sort(),
  };
  return { ...evidence, evidenceDigest: digest(evidence) };
}

export function evidenceDigestMatches(evidence: GovernedEvidence) {
  const { evidenceDigest: _, ...payload } = evidence;
  return digest(payload) === evidence.evidenceDigest;
}
