import { createHash } from "node:crypto";
import { z } from "zod";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const revisionSchema = z.string().regex(/^[a-f0-9]{40,64}$/);
const relativePathSchema = z.string().min(1).max(240);

const fileEntrySchema = z.object({
  path: relativePathSchema,
  bytes: z.number().int().nonnegative(),
  sha256: sha256Schema,
}).strict();

const manifestSchema = z.object({
  schemaVersion: z.literal(1),
  packageId: z.string().regex(/^[a-z0-9][a-z0-9._-]{2,119}$/),
  sourceRevision: revisionSchema,
  predecessorRevision: revisionSchema,
  predecessorPackageSha256: sha256Schema,
  hashAlgorithm: z.literal("sha256"),
  packageSha256: sha256Schema,
  approval: z.object({
    approvalId: z.string().regex(/^SYNTHETIC-[A-Z0-9-]{4,72}$/),
    approvedRevision: revisionSchema,
    approvedAt: z.string().datetime({ offset: true }),
    scope: z.literal("synthetic-only"),
  }).strict(),
  configurationBoundary: z.object({
    localConfigurationExternal: z.literal(true),
    secretsEmbedded: z.literal(false),
    runtimeStateEmbedded: z.literal(false),
  }).strict(),
  requiredPaths: z.array(relativePathSchema).min(1),
  excludedPaths: z.array(relativePathSchema),
  files: z.array(fileEntrySchema).min(1),
}).strict();

const observedEntrySchema = z.object({
  path: relativePathSchema,
  bytes: z.number().int().nonnegative(),
  sha256: sha256Schema,
}).strict();

const knownGoodSchema = z.object({
  revision: revisionSchema,
  packageSha256: sha256Schema,
  status: z.literal("retained"),
  available: z.literal(true),
}).strict();

export type DeploymentManifest = z.infer<typeof manifestSchema>;
export type DeploymentFileEntry = z.infer<typeof fileEntrySchema>;
export type KnownGoodRevision = z.infer<typeof knownGoodSchema>;

export interface DeploymentValidationResult {
  valid: boolean;
  issues: string[];
  manifestEntryCount: number;
  observedEntryCount: number;
  forbiddenEntryCount: number;
  missingEntryCount: number;
  unlistedEntryCount: number;
  hashMismatchCount: number;
}

const unsafePathComponent = /(^|\/)(?:\.\.?)(?:\/|$)/;
const forbiddenPathComponent = /(^|\/)(?:\.env(?:\..*)?|\.git|node_modules|dist|build|backups?|telegram|sessions?)(?:\/|$)/i;
const forbiddenDatabaseExtension = /\.(?:db|sqlite|sqlite3)(?:-wal|-shm)?$/i;

function normalizedPath(value: string): string {
  return value.replace(/\\/g, "/").toLowerCase();
}

function isSafeRelativePath(value: string): boolean {
  if (value.length === 0 || value.includes("\\") || value.includes(":")) return false;
  if (value.startsWith("/") || value.startsWith("//") || unsafePathComponent.test(value)) return false;
  return value.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}

function isForbiddenPath(value: string): boolean {
  const normalized = normalizedPath(value);
  return forbiddenPathComponent.test(normalized) || forbiddenDatabaseExtension.test(normalized);
}

function matchesExcludedPath(candidate: string, excludedKeys: ReadonlySet<string>): boolean {
  for (const excluded of Array.from(excludedKeys)) {
    if (candidate === excluded || candidate.startsWith(`${excluded}/`)) return true;
  }
  return false;
}

/** Stable Windows-independent digest over sorted relative file metadata. */
export function computePackageSha256(entries: readonly DeploymentFileEntry[]): string {
  const canonical = [...entries]
    .sort((left, right) => {
      const a = normalizedPath(left.path);
      const b = normalizedPath(right.path);
      return a < b ? -1 : a > b ? 1 : 0;
    })
    .map((entry) => `${normalizedPath(entry.path)}\0${entry.bytes}\0${entry.sha256}\n`)
    .join("");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function addIssue(issues: Set<string>, code: string): void {
  issues.add(code);
}

/**
 * Pure manifest/preflight validator. It consumes caller-supplied metadata only;
 * it does not read files, touch SQLite, or perform any deployment mutation.
 */
export function validateDeploymentManifest(
  rawManifest: unknown,
  rawObservedEntries: unknown,
  rawKnownGood: unknown,
): DeploymentValidationResult {
  const issues = new Set<string>();
  const parsedManifest = manifestSchema.safeParse(rawManifest);
  const parsedObserved = z.array(observedEntrySchema).safeParse(rawObservedEntries);
  const parsedKnownGood = knownGoodSchema.safeParse(rawKnownGood);

  if (!parsedManifest.success) addIssue(issues, "manifest_schema_invalid");
  if (!parsedObserved.success) addIssue(issues, "observed_entries_invalid");
  if (!parsedKnownGood.success) addIssue(issues, "known_good_revision_invalid");

  if (!parsedManifest.success || !parsedObserved.success || !parsedKnownGood.success) {
    return {
      valid: false,
      issues: Array.from(issues),
      manifestEntryCount: parsedManifest.success ? parsedManifest.data.files.length : 0,
      observedEntryCount: parsedObserved.success ? parsedObserved.data.length : 0,
      forbiddenEntryCount: 0,
      missingEntryCount: 0,
      unlistedEntryCount: 0,
      hashMismatchCount: 0,
    };
  }

  const manifest = parsedManifest.data;
  const observed = parsedObserved.data;
  const knownGood = parsedKnownGood.data;
  let forbiddenEntryCount = 0;
  let missingEntryCount = 0;
  let unlistedEntryCount = 0;
  let hashMismatchCount = 0;

  if (manifest.approval.approvedRevision !== manifest.sourceRevision) {
    addIssue(issues, "approval_revision_mismatch");
  }
  if (manifest.predecessorRevision !== knownGood.revision ||
      manifest.predecessorPackageSha256 !== knownGood.packageSha256 ||
      !knownGood.available || knownGood.status !== "retained") {
    addIssue(issues, "known_good_predecessor_unavailable");
  }
  if (manifest.packageSha256 !== computePackageSha256(manifest.files)) {
    addIssue(issues, "package_digest_mismatch");
  }

  const manifestPaths = new Map<string, DeploymentFileEntry>();
  for (const entry of manifest.files) {
    const key = normalizedPath(entry.path);
    if (!isSafeRelativePath(entry.path)) addIssue(issues, "unsafe_manifest_path");
    if (isForbiddenPath(entry.path)) {
      forbiddenEntryCount += 1;
      addIssue(issues, "forbidden_manifest_entry");
    }
    if (manifestPaths.has(key)) addIssue(issues, "duplicate_manifest_path");
    else manifestPaths.set(key, entry);
  }

  const observedPaths = new Map<string, DeploymentFileEntry>();
  for (const entry of observed) {
    const key = normalizedPath(entry.path);
    if (!isSafeRelativePath(entry.path)) addIssue(issues, "unsafe_observed_path");
    if (isForbiddenPath(entry.path)) {
      forbiddenEntryCount += 1;
      addIssue(issues, "forbidden_observed_entry");
    }
    if (observedPaths.has(key)) addIssue(issues, "duplicate_observed_path");
    else observedPaths.set(key, entry);
  }

  const requiredKeys = new Set<string>();
  for (const requiredPath of manifest.requiredPaths) {
    if (!isSafeRelativePath(requiredPath)) addIssue(issues, "unsafe_required_path");
    const key = normalizedPath(requiredPath);
    if (requiredKeys.has(key)) addIssue(issues, "duplicate_required_path");
    requiredKeys.add(key);
    if (!manifestPaths.has(key)) {
      missingEntryCount += 1;
      addIssue(issues, "required_entry_missing_from_manifest");
    }
    if (!observedPaths.has(key)) {
      missingEntryCount += 1;
      addIssue(issues, "required_entry_missing_from_observation");
    }
  }

  const excludedKeys = new Set<string>();
  for (const excludedPath of manifest.excludedPaths) {
    if (!isSafeRelativePath(excludedPath)) addIssue(issues, "unsafe_excluded_path");
    const key = normalizedPath(excludedPath);
    if (excludedKeys.has(key)) addIssue(issues, "duplicate_excluded_path");
    excludedKeys.add(key);
    if (manifestPaths.has(key) || observedPaths.has(key)) addIssue(issues, "excluded_entry_present");
  }
  for (const key of Array.from(manifestPaths.keys())) {
    if (matchesExcludedPath(key, excludedKeys)) addIssue(issues, "excluded_entry_present");
  }
  for (const key of Array.from(observedPaths.keys())) {
    if (matchesExcludedPath(key, excludedKeys)) addIssue(issues, "excluded_entry_present");
  }

  for (const [key, expected] of Array.from(manifestPaths.entries())) {
    const actual = observedPaths.get(key);
    if (!actual) {
      missingEntryCount += 1;
      addIssue(issues, "manifest_entry_missing_from_observation");
      continue;
    }
    if (expected.bytes !== actual.bytes || expected.sha256 !== actual.sha256) {
      hashMismatchCount += 1;
      addIssue(issues, "entry_metadata_mismatch");
    }
  }
  for (const key of Array.from(observedPaths.keys())) {
    if (!manifestPaths.has(key)) {
      unlistedEntryCount += 1;
      addIssue(issues, "unlisted_observed_entry");
    }
  }

  return {
    valid: issues.size === 0,
    issues: Array.from(issues),
    manifestEntryCount: manifest.files.length,
    observedEntryCount: observed.length,
    forbiddenEntryCount,
    missingEntryCount,
    unlistedEntryCount,
    hashMismatchCount,
  };
}

export const DEPLOYMENT_STATES = [
  "PREPARED",
  "VALIDATED",
  "ACTIVATED",
  "HEALTHY",
  "RETAINED",
  "ROLLBACK_REQUESTED",
  "ROLLED_BACK",
  "VERIFIED",
  "FAIL_CLOSED",
] as const;

export type DeploymentState = (typeof DEPLOYMENT_STATES)[number];
export type HealthCheck = "passed" | "failed" | "not-run";

export interface TransitionChecks {
  manifestValid?: boolean;
  priorRevisionAvailable?: boolean;
  exactSyntheticApproval?: boolean;
  healthCheck?: HealthCheck;
  rollbackRequested?: boolean;
  rollbackTargetMatches?: boolean;
  postRollbackCheck?: boolean;
}

export interface DeploymentTransitionResult {
  accepted: boolean;
  state: DeploymentState;
  reasonCode: string;
  priorRevisionAvailable: boolean;
  partialActivationAccepted: false;
}

const legalTransitions: Partial<Record<DeploymentState, readonly DeploymentState[]>> = {
  PREPARED: ["VALIDATED"],
  VALIDATED: ["ACTIVATED", "ROLLBACK_REQUESTED"],
  ACTIVATED: ["HEALTHY", "ROLLBACK_REQUESTED"],
  HEALTHY: ["RETAINED", "ROLLBACK_REQUESTED"],
  ROLLBACK_REQUESTED: ["ROLLED_BACK"],
  ROLLED_BACK: ["VERIFIED"],
};

/**
 * Pure transition planner for synthetic tests only. The result is a plan, not
 * an instruction to activate software or mutate a deployment target.
 */
export function planDeploymentTransition(
  currentState: DeploymentState,
  requestedState: DeploymentState,
  checks: TransitionChecks = {},
): DeploymentTransitionResult {
  const priorRevisionAvailable = checks.priorRevisionAvailable === true;
  const fail = (reasonCode: string): DeploymentTransitionResult => ({
    accepted: false,
    state: "FAIL_CLOSED",
    reasonCode,
    priorRevisionAvailable,
    partialActivationAccepted: false,
  });

  if (!DEPLOYMENT_STATES.includes(currentState) || !DEPLOYMENT_STATES.includes(requestedState)) {
    return fail("unknown_state");
  }
  if (!legalTransitions[currentState]?.includes(requestedState)) return fail("transition_not_permitted");

  if (currentState === "PREPARED" && requestedState === "VALIDATED") {
    if (checks.manifestValid !== true) return fail("manifest_not_validated");
    if (!priorRevisionAvailable) return fail("known_good_predecessor_unavailable");
  }
  if (currentState === "VALIDATED" && requestedState === "ACTIVATED") {
    if (checks.exactSyntheticApproval !== true) return fail("exact_synthetic_approval_missing");
    if (!priorRevisionAvailable) return fail("known_good_predecessor_unavailable");
  }
  if (currentState === "ACTIVATED" && requestedState === "HEALTHY" && checks.healthCheck !== "passed") {
    return fail("health_check_not_passed");
  }
  if (currentState === "HEALTHY" && requestedState === "RETAINED" && !priorRevisionAvailable) {
    return fail("known_good_predecessor_unavailable");
  }
  if (["VALIDATED", "ACTIVATED", "HEALTHY"].includes(currentState) && requestedState === "ROLLBACK_REQUESTED") {
    if (checks.rollbackRequested !== true) return fail("rollback_request_missing");
    if (!priorRevisionAvailable) return fail("known_good_predecessor_unavailable");
  }
  if (currentState === "ROLLBACK_REQUESTED" && requestedState === "ROLLED_BACK") {
    if (checks.rollbackTargetMatches !== true) return fail("rollback_target_mismatch");
    if (!priorRevisionAvailable) return fail("known_good_predecessor_unavailable");
  }
  if (currentState === "ROLLED_BACK" && requestedState === "VERIFIED" && checks.postRollbackCheck !== true) {
    return fail("post_rollback_check_failed");
  }
  if (currentState === "ROLLED_BACK" && requestedState === "VERIFIED" && !priorRevisionAvailable) {
    return fail("known_good_predecessor_unavailable");
  }

  return {
    accepted: true,
    state: requestedState,
    reasonCode: "transition_planned",
    priorRevisionAvailable,
    partialActivationAccepted: false,
  };
}
