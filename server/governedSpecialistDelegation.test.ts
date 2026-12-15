import { describe, expect, it } from "vitest";
import { assertSpecialistPlanBinding, coordinateSpecialistPlans, createSpecialistDelegationPlan, executeSpecialistPlan } from "./governedSpecialistDelegation";

describe("governed WS6 specialist delegation", () => {
  const base = {
    delegationId: "delegation_1234",
    ownerScope: "owner:73",
    parentTaskId: "task_parent_1234",
    specialist: "implementer" as const,
    goal: "Repair the bounded parser and run its tests.",
    workspaceId: "workspace_1234",
    workspaceProfile: "repair" as const,
    allowedPaths: ["src/parser.ts", "test/parser.test.ts"],
    permissions: ["L0_READ", "L1_WRITE_GOVERNED_WORKSPACE", "L2_EXECUTE_GOVERNED_TESTS"] as const,
  };

  it("creates an owner-bound plan without permission inheritance or external effects", () => {
    const plan = createSpecialistDelegationPlan(base);
    expect(plan).toMatchObject({ version: "ws6-specialist-delegation-v1", ownerScope: "owner:73", inheritedPermissions: [], externalSideEffects: false, requiresOwnerApproval: true });
    expect(plan.allowedPaths).toEqual(["src/parser.ts", "test/parser.test.ts"]);
    expect(plan.inputDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(assertSpecialistPlanBinding(plan, { ownerScope: "owner:73", parentTaskId: "task_parent_1234", workspaceId: "workspace_1234" })).toBe(true);
  });

  it("never lets a researcher receive mutation or execution permission", () => {
    expect(() => createSpecialistDelegationPlan({ ...base, specialist: "researcher", permissions: ["L0_READ"] })).not.toThrow();
    expect(() => createSpecialistDelegationPlan({ ...base, specialist: "researcher", permissions: ["L0_READ", "L1_WRITE_GOVERNED_WORKSPACE"] })).toThrow(/read-only/);
  });

  it("rejects scope traversal and cross-owner or cross-task binding", () => {
    expect(() => createSpecialistDelegationPlan({ ...base, allowedPaths: ["../secrets.txt"] })).toThrow();
    const plan = createSpecialistDelegationPlan(base);
    expect(() => assertSpecialistPlanBinding(plan, { ownerScope: "owner:74", parentTaskId: base.parentTaskId, workspaceId: base.workspaceId })).toThrow(/binding mismatch/);
    expect(() => assertSpecialistPlanBinding(plan, { ownerScope: base.ownerScope, parentTaskId: "task_other_1234", workspaceId: base.workspaceId })).toThrow(/binding mismatch/);
  });

  it("returns bounded owner-bound evidence only from the injected governed runner", async () => {
    const plan = createSpecialistDelegationPlan(base);
    const report = await executeSpecialistPlan({
      plan,
      ownerScope: base.ownerScope,
      parentTaskId: base.parentTaskId,
      workspaceId: base.workspaceId,
      run: async received => ({ summary: `Completed ${received.specialist} work.`, evidence: { files: ["src/parser.ts"], network: false } }),
    });
    expect(report).toMatchObject({ delegationId: plan.delegationId, ownerScope: base.ownerScope, workspaceId: base.workspaceId, status: "completed" });
    expect(report.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("coordinates multiple fixed rounds and stops with a structured blocked result", async () => {
    const researcher = createSpecialistDelegationPlan({
      ...base,
      delegationId: "delegation_research",
      specialist: "researcher",
      workspaceProfile: "inspect",
      permissions: ["L0_READ"],
      goal: "Inspect the bounded parser safely.",
    });
    const implementer = createSpecialistDelegationPlan({ ...base, delegationId: "delegation_implement" });
    const result = await coordinateSpecialistPlans({
      plans: [researcher, implementer],
      ownerScope: base.ownerScope,
      parentTaskId: base.parentTaskId,
      workspaceId: base.workspaceId,
      run: async (plan, round) => {
        if (round === 2) throw new Error(`Runner rejected ${plan.specialist} round.`);
        return { summary: "Research evidence collected.", evidence: { round, network: false } };
      },
    });
    expect(result.status).toBe("blocked");
    expect(result.rounds).toHaveLength(2);
    expect(result.rounds[0]).toMatchObject({ status: "completed", parentTaskId: base.parentTaskId });
    expect(result.rounds[1]).toMatchObject({ status: "blocked", parentTaskId: base.parentTaskId });
    expect(result.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects more plans than the hard specialist round limit", async () => {
    const plans = [1, 2, 3, 4].map(index => createSpecialistDelegationPlan({ ...base, delegationId: `delegation_${index}234567` }));
    await expect(coordinateSpecialistPlans({ plans, ownerScope: base.ownerScope, parentTaskId: base.parentTaskId, workspaceId: base.workspaceId, run: async () => ({ summary: "ok", evidence: {} }) })).rejects.toThrow(/round limit/);
  });
});
