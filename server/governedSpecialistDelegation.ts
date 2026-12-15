import crypto from "node:crypto";
import { assertWorkspaceId, type WorkspaceProfile, validateWorkspaceRelativePath } from "./governedOpenCodeWorkspace";

export const SPECIALIST_ROLES = ["researcher", "implementer", "reviewer"] as const;
export type SpecialistRole = typeof SPECIALIST_ROLES[number];

export type SpecialistPermission = "L0_READ" | "L1_WRITE_GOVERNED_WORKSPACE" | "L2_EXECUTE_GOVERNED_TESTS";

export type SpecialistDelegationPlan = {
  version: "ws6-specialist-delegation-v1";
  delegationId: string;
  ownerScope: string;
  parentTaskId: string;
  specialist: SpecialistRole;
  goal: string;
  workspaceId: string;
  workspaceProfile: WorkspaceProfile;
  allowedPaths: string[];
  permissions: SpecialistPermission[];
  inheritedPermissions: [];
  externalSideEffects: false;
  requiresOwnerApproval: boolean;
  inputDigest: string;
  createdAt: string;
};

export type SpecialistExecutionReport = {
  delegationId: string;
  ownerScope: string;
  workspaceId: string;
  status: "completed" | "blocked";
  summary: string;
  evidenceDigest: string;
};

const idPattern = /^[A-Za-z0-9_-]{8,100}$/;
const ownerPattern = /^owner:[0-9]+$/;
const permissionSet = new Set<SpecialistPermission>(["L0_READ", "L1_WRITE_GOVERNED_WORKSPACE", "L2_EXECUTE_GOVERNED_TESTS"]);

function assertId(value: string, label: string) {
  if (!idPattern.test(value)) throw new Error(`Invalid ${label}.`);
  return value;
}

export function createSpecialistDelegationPlan(input: {
  delegationId: string;
  ownerScope: string;
  parentTaskId: string;
  specialist: SpecialistRole;
  goal: string;
  workspaceId: string;
  workspaceProfile: WorkspaceProfile;
  allowedPaths: string[];
  permissions: SpecialistPermission[];
  requiresOwnerApproval?: boolean;
}) : SpecialistDelegationPlan {
  assertId(input.delegationId, "delegation identifier");
  assertId(input.parentTaskId, "parent task identifier");
  assertWorkspaceId(input.workspaceId);
  if (!ownerPattern.test(input.ownerScope)) throw new Error("Invalid owner scope.");
  if (!SPECIALIST_ROLES.includes(input.specialist)) throw new Error("Unknown specialist role.");
  const goal = input.goal.trim().slice(0, 2000);
  if (goal.length < 8) throw new Error("A bounded specialist goal is required.");
  const allowedPaths = Array.from(new Set(input.allowedPaths.map(validateWorkspaceRelativePath))).sort();
  if (!allowedPaths.length) throw new Error("At least one allowed workspace path is required.");
  const permissions = Array.from(new Set(input.permissions));
  if (!permissions.length || permissions.some(permission => !permissionSet.has(permission))) throw new Error("Specialist permissions are not allowlisted.");
  if (input.specialist === "researcher" && permissions.some(permission => permission !== "L0_READ")) throw new Error("Researcher specialists are read-only.");
  if (input.workspaceProfile === "inspect" && permissions.some(permission => permission !== "L0_READ")) throw new Error("Inspect workspaces cannot receive mutation or execution permissions.");
  const binding = { ownerScope: input.ownerScope, parentTaskId: input.parentTaskId, specialist: input.specialist, goal, workspaceId: input.workspaceId, workspaceProfile: input.workspaceProfile, allowedPaths, permissions };
  return {
    version: "ws6-specialist-delegation-v1",
    delegationId: input.delegationId,
    ownerScope: input.ownerScope,
    parentTaskId: input.parentTaskId,
    specialist: input.specialist,
    goal,
    workspaceId: input.workspaceId,
    workspaceProfile: input.workspaceProfile,
    allowedPaths,
    permissions,
    inheritedPermissions: [],
    externalSideEffects: false,
    requiresOwnerApproval: input.requiresOwnerApproval ?? permissions.some(permission => permission !== "L0_READ"),
    inputDigest: crypto.createHash("sha256").update(JSON.stringify(binding)).digest("hex"),
    createdAt: new Date().toISOString(),
  };
}

export function assertSpecialistPlanBinding(plan: SpecialistDelegationPlan, input: { ownerScope: string; parentTaskId: string; workspaceId: string }) {
  if (plan.ownerScope !== input.ownerScope || plan.parentTaskId !== input.parentTaskId || plan.workspaceId !== input.workspaceId) {
    throw new Error("Specialist delegation binding mismatch.");
  }
  if (plan.inheritedPermissions.length !== 0 || plan.externalSideEffects !== false) throw new Error("Specialist plan contains forbidden inherited permissions or side effects.");
  return true;
}

export async function executeSpecialistPlan(input: {
  plan: SpecialistDelegationPlan;
  ownerScope: string;
  parentTaskId: string;
  workspaceId: string;
  run: (plan: SpecialistDelegationPlan) => Promise<{ summary: string; evidence: unknown }>;
}): Promise<SpecialistExecutionReport> {
  assertSpecialistPlanBinding(input.plan, input);
  const result = await input.run(input.plan);
  const summary = result.summary.trim().slice(0, 2000);
  if (!summary) throw new Error("Specialist execution returned no bounded summary.");
  return {
    delegationId: input.plan.delegationId,
    ownerScope: input.ownerScope,
    workspaceId: input.workspaceId,
    status: "completed",
    summary,
    evidenceDigest: crypto.createHash("sha256").update(JSON.stringify({ delegationId: input.plan.delegationId, evidence: result.evidence })).digest("hex"),
  };
}
