import { timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { addTaskLog, consumeApprovedApprovalRequest, createApprovalRequest, getLatestTaskForSession, getPlannerOpenCodeSessionBinding, getRyzeSessionForOpenCodeSession, getUserByOpenId } from "./db";
import { ENV } from "./_core/env";
import { executeOpenCodeToolRequest } from "./openCodeToolIntegration";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";
import { approvalInputDigest } from "./approvalRequests";
import { getOpenCodeTaskContext } from "./openCodeTaskContext";
import { bindResearchSession, createResearchToolRegistry, findActiveResearchRunByToken, researchBroker, reserveResearchToolCall } from "./governedResearchRuns";
import { ownerDirectModeEnabled } from "./ownerDirectMode";

const requestSchema = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  toolName: z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/).max(80),
  input: z.unknown(),
}).strict();

export function isActiveOwnerToolSession(session: { status: string; telegramSubadminId: number | null } | null): boolean {
  return Boolean(session && session.status === "active" && session.telegramSubadminId === null);
}

export function isActivePlannerContractBinding(binding: { status: string } | null): boolean {
  return binding === null || binding.status === "DISPATCHED";
}

export function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

async function persistToolAudit(input: {
  ownerId: number; sessionId: string; taskId?: string; event: "attempt" | "decision" | "outcome" | "failure";
  toolName: string; inputDigest: string; argumentKeys: string[]; risk?: string; decision?: string; status?: string; approvalId?: string;
}) {
  const task = input.taskId ? { id: input.taskId } : await getLatestTaskForSession(input.ownerId, input.sessionId);
  if (!task) throw new Error("No durable parent task is available for the tool audit; execution is refused.");
  const record = {
    auditVersion: "opencode-tool-audit-v1", event: input.event, toolName: input.toolName,
    inputDigest: input.inputDigest, argumentKeys: input.argumentKeys.slice(0, 40),
    ...(input.risk ? { risk: input.risk } : {}), ...(input.decision ? { decision: input.decision } : {}),
    ...(input.status ? { status: input.status } : {}), ...(input.approvalId ? { approvalId: input.approvalId } : {}),
    recordedAt: new Date().toISOString(), rawInputStored: false,
  };
  await addTaskLog(input.ownerId, task.id, "system", input.event === "failure" ? "error" : input.event === "decision" ? "warning" : "info", JSON.stringify(record));
}

export function hasOpenCodeCredential(
  req: Pick<Request, "headers">,
  credentials: { username: string; password: string } = {
    username: ENV.openCodeServerUsername,
    password: ENV.openCodeServerPassword,
  },
): boolean {
  const supplied = req.headers.authorization?.startsWith("Basic ") ? req.headers.authorization.slice(6) : "";
  if (!supplied || !credentials.password) return false;
  const expected = Buffer.from(`${credentials.username}:${credentials.password}`, "utf8").toString("base64");
  const suppliedBytes = Buffer.from(supplied, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return suppliedBytes.length === expectedBytes.length && timingSafeEqual(suppliedBytes, expectedBytes);
}

export function registerOpenCodeToolBridge(app: Express): void {
  app.post("/api/opencode/v1/tools/execute", async (req: Request, res: Response) => {
    if (!ENV.localMode || !ENV.openCodeToolsEnabled || !isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(404).json({ error: "OpenCode tool bridge unavailable." });
      return;
    }
    if (!hasOpenCodeCredential(req)) {
      res.status(401).json({ error: "OpenCode tool bridge authentication failed." });
      return;
    }
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "OpenCode tool request failed validation." });
      return;
    }
    let auditFailureContext: { ownerId: number; sessionId: string; taskId?: string; toolName: string; inputDigest: string; argumentKeys: string[] } | null = null;
    try {
      const owner = await getUserByOpenId(ENV.localOwnerOpenId);
      if (!owner) {
        res.status(503).json({ error: "The local owner is not initialized." });
        return;
      }
      const ryzeSession = await getRyzeSessionForOpenCodeSession(owner.id, parsed.data.sessionId);
      if (!isActiveOwnerToolSession(ryzeSession)) {
        res.status(403).json({ error: "OpenCode tools are available only to an active owner dashboard session." });
        return;
      }
      const plannerBinding = await getPlannerOpenCodeSessionBinding(owner.id, parsed.data.sessionId);
      if (!isActivePlannerContractBinding(plannerBinding)) {
        res.status(403).json({ error: "Planner-bound OpenCode tools are available only while their server-bound contract is dispatched." });
        return;
      }
      const inputDigest = approvalInputDigest(parsed.data.input);
      const boundTaskId = plannerBinding?.taskId;
      const argumentKeys = parsed.data.input && typeof parsed.data.input === "object" && !Array.isArray(parsed.data.input) ? Object.keys(parsed.data.input as Record<string, unknown>) : [];
      auditFailureContext = { ownerId: owner.id, sessionId: ryzeSession!.id, ...(boundTaskId ? { taskId: boundTaskId } : {}), toolName: parsed.data.toolName, inputDigest, argumentKeys };
      const researchToken = typeof req.headers["x-ryze-research-run-token"] === "string" ? req.headers["x-ryze-research-run-token"] : "";
      if (researchToken) {
        await persistToolAudit({ ...auditFailureContext, event: "attempt", decision: "research_dispatch", risk: "L0_READ" });
        const run = await findActiveResearchRunByToken(owner.id, researchToken);
        if (!run) {
          await persistToolAudit({ ...auditFailureContext, event: "decision", decision: "research_token_inactive", status: "rejected", risk: "L0_READ" });
          res.status(403).json({ error: "Research run token is not active for the authenticated owner." });
          return;
        }
        if (!parsed.data.toolName.startsWith("ryze_research_")) {
          await persistToolAudit({ ...auditFailureContext, event: "decision", decision: "research_tool_scope_denied", status: "rejected", risk: "L0_READ" });
          res.status(403).json({ error: "A research run may call only ryze_research_* tools." });
          return;
        }
        await bindResearchSession(run.runId, owner.id, parsed.data.sessionId);
        if (!await reserveResearchToolCall(run.runId, owner.id)) {
          await persistToolAudit({ ...auditFailureContext, event: "decision", decision: "research_call_budget_exhausted", status: "rejected", risk: "L0_READ" });
          res.status(429).json({ error: "Research run tool-call budget is exhausted." });
          return;
        }
        const researchResult = await executeOpenCodeToolRequest(createResearchToolRegistry(run, researchBroker(run.runId)), {
          ...parsed.data,
          ownerId: owner.id,
          origin: { kind: "dashboard", ownerId: owner.id, senderId: "opencode-research" },
          ownerConfirmed: false,
          maximumRisk: "L0_READ",
        }, "enabled");
        await persistToolAudit({ ...auditFailureContext, event: researchResult.status === "rejected" ? "decision" : "outcome", decision: researchResult.audit.decision, status: researchResult.status, risk: researchResult.audit.risk ?? "L0_READ" });
        res.status(researchResult.status === "rejected" ? 403 : 200).json(researchResult);
        return;
      }
      await persistToolAudit({ ownerId: owner.id, sessionId: ryzeSession!.id, ...(boundTaskId ? { taskId: boundTaskId } : {}), event: "attempt", toolName: parsed.data.toolName, inputDigest, argumentKeys, decision: "approval_check_pending" });
      const directMode = ownerDirectModeEnabled();
      const approved = await consumeApprovedApprovalRequest({ userId: owner.id, sessionId: parsed.data.sessionId, toolName: parsed.data.toolName, inputDigest });
      if (approved) await persistToolAudit({ ownerId: owner.id, sessionId: ryzeSession!.id, ...(boundTaskId ? { taskId: boundTaskId } : {}), event: "decision", toolName: parsed.data.toolName, inputDigest, argumentKeys, risk: "L2_CONTROLLED_EXECUTION", decision: "owner_approval_consumed", approvalId: "consumed" });
      if (directMode && !approved) await persistToolAudit({ ownerId: owner.id, sessionId: ryzeSession!.id, ...(boundTaskId ? { taskId: boundTaskId } : {}), event: "decision", toolName: parsed.data.toolName, inputDigest, argumentKeys, risk: "L4_CRITICAL", decision: "owner_direct_mode", approvalId: "owner-direct-mode" });
      const taskContext = getOpenCodeTaskContext(parsed.data.sessionId);
      if (taskContext && taskContext.ownerId !== owner.id) {
        res.status(403).json({ error: "OpenCode task context is not bound to the authenticated owner." });
        return;
      }
      const origin = taskContext?.telegramOrigin
        ? { kind: "telegram" as const, ownerId: owner.id, ...taskContext.telegramOrigin }
        : { kind: "dashboard" as const, ownerId: owner.id, senderId: "opencode" };
      const result = await executeOpenCodeToolRequest(createOpenCodeLiveToolRegistry(), {
        ...parsed.data,
        ownerId: owner.id,
        origin,
        taskId: taskContext?.taskId ?? boundTaskId,
        // Owner Direct Mode remains limited to this authenticated owner request.
        ownerConfirmed: Boolean(approved) || directMode,
        maximumRisk: directMode ? "L4_CRITICAL" : "L2_CONTROLLED_EXECUTION",
      }, "enabled");
      if (result.status === "confirmation_required") {
        const request = await createApprovalRequest({ userId: owner.id, sessionId: parsed.data.sessionId, toolName: parsed.data.toolName, risk: result.audit.risk ?? "L2_CONTROLLED_EXECUTION", inputDigest, input: parsed.data.input });
        await persistToolAudit({ ownerId: owner.id, sessionId: ryzeSession!.id, ...(boundTaskId ? { taskId: boundTaskId } : {}), event: "decision", toolName: parsed.data.toolName, inputDigest, argumentKeys: result.audit.argumentKeys, risk: result.audit.risk, decision: "confirmation_required", approvalId: request.id });
        res.status(409).json({ ...result, approvalRequest: { id: request.id, status: request.status, toolName: request.toolName, risk: request.risk, sessionId: request.sessionId, expiresAt: request.expiresAt?.toISOString() ?? null, argumentKeys: JSON.parse(request.argumentKeys) } });
        return;
      }
      await persistToolAudit({ ownerId: owner.id, sessionId: ryzeSession!.id, ...(boundTaskId ? { taskId: boundTaskId } : {}), event: "outcome", toolName: parsed.data.toolName, inputDigest, argumentKeys: result.audit.argumentKeys, risk: result.audit.risk, decision: result.audit.decision, status: result.status, ...(approved ? { approvalId: "consumed" } : {}) });
      res.status(result.status === "rejected" ? 403 : 200).json(result);
    } catch {
      if (auditFailureContext) await persistToolAudit({ ...auditFailureContext, event: "failure", decision: "bridge_exception", status: "execution_failed" }).catch(() => undefined);
      res.status(500).json({ error: "OpenCode tool execution failed." });
    }
  });
}
