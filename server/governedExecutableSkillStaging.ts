import crypto from "node:crypto";

export type ExecutableSkillStageRequest = {
  ownerScope: string;
  skillId: string;
  revision: string;
  contentHash: string;
  requestedPermissions: string[];
  dependencies: string[];
  sourceCatalog: "ecc" | "public";
  sourceItemId: string;
  allowedPaths: string[];
};

export type ExecutableSkillSandbox = {
  mechanism: "appcontainer" | "broker" | "container";
  providerEgress: string[];
  descendantCoverage: "verified";
  filesystemIsolation: "verified";
  evaluate: (input: { stageId: string; request: ExecutableSkillStageRequest; signal: AbortSignal }) => Promise<{ passed: boolean; evidence: string }>;
};

export type ExecutableSkillStageResult = {
  stageId: string;
  status: "evaluated" | "blocked";
  activation: "disabled";
  execution: "sandboxed";
  evidenceDigest: string;
  reason: string;
};

function digest(value: unknown) { return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function assertBoundedId(value: string, label: string) { if (!/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new Error(`${label} is invalid.`); }

export async function stageExecutableSkill(input: { request: ExecutableSkillStageRequest; sandbox?: ExecutableSkillSandbox; signal?: AbortSignal }): Promise<ExecutableSkillStageResult> {
  const request = input.request;
  if (!/^owner:\d+$/.test(request.ownerScope)) throw new Error("Executable skill staging requires an owner scope.");
  assertBoundedId(request.skillId, "skill id");
  assertBoundedId(request.revision, "skill revision");
  if (!/^[a-f0-9]{64}$/i.test(request.contentHash)) throw new Error("Executable skill content hash is invalid.");
  if (request.requestedPermissions.some(permission => permission !== "L0_READ")) throw new Error("Executable skill staging cannot grant permissions; requested effects require a separately governed adapter.");
  if (request.dependencies.length > 32 || request.allowedPaths.length > 8 || request.allowedPaths.some(path => path.startsWith("/") || path.includes(".."))) throw new Error("Executable skill staging scope is invalid or too broad.");
  const stageId = `skill_stage_${crypto.randomBytes(12).toString("base64url")}`;
  if (!input.sandbox) {
    return { stageId, status: "blocked", activation: "disabled", execution: "sandboxed", evidenceDigest: digest({ stageId, request, status: "blocked" }), reason: "No independently verified OS sandbox is provisioned; executable skill evaluation and activation remain fail-closed." };
  }
  if (input.sandbox.descendantCoverage !== "verified" || input.sandbox.filesystemIsolation !== "verified" || !input.sandbox.providerEgress.length) throw new Error("Executable skill sandbox is not independently verified for descendants, filesystem, and provider egress.");
  const result = await input.sandbox.evaluate({ stageId, request, signal: input.signal ?? new AbortController().signal });
  const status = result.passed ? "evaluated" : "blocked" as const;
  return { stageId, status, activation: "disabled", execution: "sandboxed", evidenceDigest: digest({ stageId, request, result: { passed: result.passed, evidence: result.evidence } }), reason: result.passed ? "Executable skill was evaluated in the verified sandbox; owner approval and a separate activation adapter are still required." : "Executable skill evaluation failed; no activation or permission grant was performed." };
}
