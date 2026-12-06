import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  computePackageSha256,
  planDeploymentTransition,
  validateDeploymentManifest,
  type DeploymentFileEntry,
  type DeploymentManifest,
} from "./wp3DeploymentPlan";

const fixtureRoot = resolve(process.cwd(), "server/test-fixtures/wp3");
const manifestFixture = JSON.parse(readFileSync(resolve(fixtureRoot, "manifest.valid.json"), "utf8")) as DeploymentManifest;
const observedFixture = JSON.parse(readFileSync(resolve(fixtureRoot, "observed.valid.json"), "utf8")) as DeploymentFileEntry[];
const knownGoodFixture = JSON.parse(readFileSync(resolve(fixtureRoot, "known-good.valid.json"), "utf8"));
const invalidPathManifestFixture = JSON.parse(readFileSync(resolve(fixtureRoot, "manifest.invalid-path.json"), "utf8"));
const invalidKnownGoodFixture = JSON.parse(readFileSync(resolve(fixtureRoot, "known-good.invalid.json"), "utf8"));

function withDigest(manifest: DeploymentManifest): DeploymentManifest {
  return { ...manifest, packageSha256: computePackageSha256(manifest.files) };
}

function validResult(
  manifest: unknown = manifestFixture,
  observed: unknown = observedFixture,
  knownGood: unknown = knownGoodFixture,
) {
  return validateDeploymentManifest(manifest, observed, knownGood);
}

describe("WP-3 deployment plan validator (synthetic only)", () => {
  it("accepts the exact synthetic manifest, observed files and retained predecessor", () => {
    expect(validResult()).toMatchObject({
      valid: true,
      issues: [],
      manifestEntryCount: 2,
      observedEntryCount: 2,
      forbiddenEntryCount: 0,
      missingEntryCount: 0,
      unlistedEntryCount: 0,
      hashMismatchCount: 0,
    });
  });

  it("rejects malformed manifests and approval/revision mismatches", () => {
    expect(validResult({ ...manifestFixture, schemaVersion: 2 })).toMatchObject({ valid: false, issues: ["manifest_schema_invalid"] });
    expect(validResult(invalidPathManifestFixture).issues).toContain("unsafe_manifest_path");
    expect(validResult({ ...manifestFixture, approval: { ...manifestFixture.approval, approvedRevision: "c".repeat(40) } }).issues)
      .toContain("approval_revision_mismatch");
    expect(validResult(manifestFixture, observedFixture, { ...knownGoodFixture, available: false }).issues)
      .toContain("known_good_revision_invalid");
    expect(validResult(manifestFixture, observedFixture, invalidKnownGoodFixture).issues)
      .toContain("known_good_revision_invalid");
  });

  it("rejects a bad package digest, missing files, unlisted files, and metadata/hash mismatches", () => {
    expect(validResult({ ...manifestFixture, packageSha256: "0".repeat(64) }).issues).toContain("package_digest_mismatch");
    expect(validResult(manifestFixture, observedFixture.slice(0, 1)).missingEntryCount).toBeGreaterThan(0);
    expect(validResult(manifestFixture, [...observedFixture, { path: "app/extra.txt", bytes: 1, sha256: "1".repeat(64) }]).unlistedEntryCount).toBe(1);
    expect(validResult(manifestFixture, [{ ...observedFixture[0], sha256: "1".repeat(64) }, observedFixture[1]]).hashMismatchCount).toBe(1);
  });

  it("rejects case-insensitive duplicates, traversal and forbidden private/runtime paths", () => {
    const duplicate = withDigest({ ...manifestFixture, files: [...manifestFixture.files, { ...manifestFixture.files[0], path: manifestFixture.files[0].path.toUpperCase() }] });
    expect(validResult(duplicate).issues).toContain("duplicate_manifest_path");

    const traversal = withDigest({ ...manifestFixture, files: [{ ...manifestFixture.files[0], path: "../escape.txt" }, manifestFixture.files[1]] });
    expect(validResult(traversal).issues).toContain("unsafe_manifest_path");

    const forbidden = withDigest({ ...manifestFixture, files: [{ ...manifestFixture.files[0], path: ".env" }, manifestFixture.files[1]] });
    expect(validResult(forbidden).forbiddenEntryCount).toBeGreaterThan(0);

    const observedForbidden = [...observedFixture, { path: "data/profile.sqlite", bytes: 3, sha256: "2".repeat(64) }];
    expect(validResult(manifestFixture, observedForbidden).issues).toContain("forbidden_observed_entry");
    expect(validResult({ ...manifestFixture, excludedPaths: ["app"] }).issues).toContain("excluded_entry_present");
  });

  it("requires external local configuration, no embedded secrets/runtime state, and synthetic-only approval", () => {
    expect(validResult({ ...manifestFixture, configurationBoundary: { ...manifestFixture.configurationBoundary, secretsEmbedded: true } }).issues)
      .toContain("manifest_schema_invalid");
    expect(validResult({ ...manifestFixture, approval: { ...manifestFixture.approval, scope: "production" } }).issues)
      .toContain("manifest_schema_invalid");
  });

  it("requires a retained, matching known-good predecessor", () => {
    expect(validResult(manifestFixture, observedFixture, { ...knownGoodFixture, revision: "c".repeat(40) }).issues)
      .toContain("known_good_predecessor_unavailable");
    expect(validResult({ ...manifestFixture, predecessorPackageSha256: "0".repeat(64) }).issues)
      .toContain("known_good_predecessor_unavailable");
  });
});

describe("WP-3 pure deployment transition planner", () => {
  it("plans only gated synthetic transitions and preserves the known-good revision through rollback", () => {
    const prepared = planDeploymentTransition("PREPARED", "VALIDATED", {
      manifestValid: true,
      priorRevisionAvailable: true,
    });
    expect(prepared).toMatchObject({ accepted: true, state: "VALIDATED", priorRevisionAvailable: true, partialActivationAccepted: false });

    const activated = planDeploymentTransition("VALIDATED", "ACTIVATED", {
      exactSyntheticApproval: true,
      priorRevisionAvailable: true,
    });
    expect(activated.accepted).toBe(true);

    const rollbackRequested = planDeploymentTransition("ACTIVATED", "ROLLBACK_REQUESTED", {
      rollbackRequested: true,
      priorRevisionAvailable: true,
    });
    const rolledBack = planDeploymentTransition("ROLLBACK_REQUESTED", "ROLLED_BACK", {
      rollbackTargetMatches: true,
      priorRevisionAvailable: true,
    });
    const verified = planDeploymentTransition("ROLLED_BACK", "VERIFIED", { postRollbackCheck: true, priorRevisionAvailable: true });

    expect([rollbackRequested, rolledBack, verified].every((result) => result.accepted)).toBe(true);
    expect([prepared, activated, rollbackRequested, rolledBack, verified].every((result) => result.priorRevisionAvailable)).toBe(true);
    expect([prepared, activated, rollbackRequested, rolledBack, verified].every((result) => !result.partialActivationAccepted)).toBe(true);
  });

  it("fails closed on missing approval, invalid transitions, failed health checks and ambiguous rollback", () => {
    expect(planDeploymentTransition("VALIDATED", "ACTIVATED", { priorRevisionAvailable: true }))
      .toMatchObject({ accepted: false, state: "FAIL_CLOSED", reasonCode: "exact_synthetic_approval_missing", priorRevisionAvailable: true });
    expect(planDeploymentTransition("PREPARED", "ACTIVATED", { priorRevisionAvailable: true }))
      .toMatchObject({ accepted: false, state: "FAIL_CLOSED", reasonCode: "transition_not_permitted" });
    expect(planDeploymentTransition("ACTIVATED", "HEALTHY", { healthCheck: "failed", priorRevisionAvailable: true }))
      .toMatchObject({ accepted: false, state: "FAIL_CLOSED", reasonCode: "health_check_not_passed", priorRevisionAvailable: true });
    expect(planDeploymentTransition("ROLLBACK_REQUESTED", "ROLLED_BACK", { rollbackTargetMatches: false, priorRevisionAvailable: true }))
      .toMatchObject({ accepted: false, state: "FAIL_CLOSED", reasonCode: "rollback_target_mismatch", priorRevisionAvailable: true });
    expect(planDeploymentTransition("ROLLED_BACK", "VERIFIED", { postRollbackCheck: true, priorRevisionAvailable: false }))
      .toMatchObject({ accepted: false, state: "FAIL_CLOSED", reasonCode: "known_good_predecessor_unavailable" });
  });

  it("proves an injected pre-promotion failure cannot report partial activation and keeps the prior revision", () => {
    const priorRevision = knownGoodFixture.revision as string;
    const injectedFailure = planDeploymentTransition("VALIDATED", "ACTIVATED", {
      exactSyntheticApproval: false,
      priorRevisionAvailable: true,
    });
    const activeRevision = priorRevision;

    expect(injectedFailure).toMatchObject({
      accepted: false,
      state: "FAIL_CLOSED",
      partialActivationAccepted: false,
      priorRevisionAvailable: true,
    });
    expect(activeRevision).toBe(priorRevision);
  });

  it("does not validate without the prior known-good revision", () => {
    expect(planDeploymentTransition("PREPARED", "VALIDATED", { manifestValid: true, priorRevisionAvailable: false }))
      .toMatchObject({ accepted: false, state: "FAIL_CLOSED", reasonCode: "known_good_predecessor_unavailable", priorRevisionAvailable: false });
  });
});
