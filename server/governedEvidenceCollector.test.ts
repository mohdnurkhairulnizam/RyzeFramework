import { describe, expect, it } from "vitest";
import { collectGovernedEvidence, evidenceDigestMatches } from "./governedEvidenceCollector";

const digest = "a".repeat(64);
const base = {
  jobId: "job_evidence_1",
  proposalId: "proposal_evidence_1",
  ownerScope: "owner:1",
  baselineRevision: "sha256:baseline",
  workspaceRevision: "sha256:workspace",
  exactDiff: "diff --git a/skills/cat.ts b/skills/cat.ts\n+safe change",
  changedFiles: [{ path: "skills/cat.ts", change: "added" as const, bytes: 42, digest }],
  reports: [{ kind: "test_report" as const, name: "focused tests", status: "passed" as const, command: "pnpm vitest run", summary: "1 test passed", durationMs: 20 }],
  artifacts: [{ path: "artifacts/cat.svg", bytes: 80, digest, mediaType: "image/svg+xml" }],
  sanitizedLogs: ["runner completed"],
  watchdogIncidentRefs: ["incident:abc123"],
};

describe("governed evidence collector", () => {
  it("collects typed evidence and verifies its deterministic digest", () => {
    const first = collectGovernedEvidence(base);
    const second = collectGovernedEvidence({ ...base, changedFiles: [...base.changedFiles].reverse() });
    expect(first.exactDiffDigest).toHaveLength(64);
    expect(first.evidenceDigest).toBe(second.evidenceDigest);
    expect(evidenceDigestMatches(first)).toBe(true);
  });

  it("redacts sensitive log values and keeps the incident reference", () => {
    const evidence = collectGovernedEvidence({ ...base, sanitizedLogs: ["Authorization: Bearer hidden-value password=secret-value"] });
    expect(evidence.sanitizedLogs[0]).not.toContain("hidden-value");
    expect(evidence.sanitizedLogs[0]).not.toContain("secret-value");
    expect(evidence.watchdogIncidentRefs).toEqual(["incident:abc123"]);
  });

  it("rejects protected paths, malformed digests, and invalid incident references", () => {
    expect(() => collectGovernedEvidence({ ...base, changedFiles: [{ ...base.changedFiles[0], path: ".env/file" }] })).toThrow();
    expect(() => collectGovernedEvidence({ ...base, artifacts: [{ ...base.artifacts[0], digest: "bad" }] })).toThrow();
    expect(() => collectGovernedEvidence({ ...base, watchdogIncidentRefs: ["../private"] })).toThrow();
  });

  it("rejects an oversized report collection", () => {
    const reports = Array.from({ length: 65 }, (_, index) => ({ ...base.reports[0], name: `report-${index}` }));
    expect(() => collectGovernedEvidence({ ...base, reports })).toThrow(/exceeds the governed limit/);
  });
});
