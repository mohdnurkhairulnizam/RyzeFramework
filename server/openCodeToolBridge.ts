import { timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { consumeApprovedApprovalRequest, createApprovalRequest, getPlannerOpenCodeSessionBinding, getRyzeSessionForOpenCodeSession, getUserByOpenId } from "./db";
import { ENV } from "./_core/env";
import { executeOpenCodeToolRequest } from "./openCodeToolIntegration";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";
import { approvalInputDigest } from "./approvalRequests";
import { bindResearchSession, createResearchToolRegistry, findActiveResearchRunByToken, researchBroker, reserveResearchToolCall } from "./governedResearchRuns";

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
      const researchToken = typeof req.headers["x-ryze-research-run-token"] === "string" ? req.headers["x-ryze-research-run-token"] : "";
      if (researchToken) {
        const run = await findActiveResearchRunByToken(owner.id, researchToken);
        if (!run) {
          res.status(403).json({ error: "Research run token is not active for the authenticated owner." });
          return;
        }
        if (!parsed.data.toolName.startsWith("ryze_research_")) {
          res.status(403).json({ error: "A research run may call only ryze_research_* tools." });
          return;
        }
        await bindResearchSession(run.runId, owner.id, parsed.data.sessionId);
        if (!await reserveResearchToolCall(run.runId, owner.id)) {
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
        res.status(researchResult.status === "rejected" ? 403 : 200).json(researchResult);
        return;
      }
      const inputDigest = approvalInputDigest(parsed.data.input);
      const approved = await consumeApprovedApprovalRequest({ userId: owner.id, sessionId: parsed.data.sessionId, toolName: parsed.data.toolName, inputDigest });
      const result = await executeOpenCodeToolRequest(createOpenCodeLiveToolRegistry(), {
        ...parsed.data,
        ownerId: owner.id,
        origin: { kind: "dashboard", ownerId: owner.id, senderId: "opencode" },
        ownerConfirmed: Boolean(approved),
        maximumRisk: "L2_CONTROLLED_EXECUTION",
      }, "enabled");
      if (result.status === "confirmation_required") {
        const request = await createApprovalRequest({ userId: owner.id, sessionId: parsed.data.sessionId, toolName: parsed.data.toolName, risk: result.audit.risk ?? "L2_CONTROLLED_EXECUTION", inputDigest, input: parsed.data.input });
        res.status(409).json({ ...result, approvalRequest: { id: request.id, status: request.status, toolName: request.toolName, risk: request.risk, sessionId: request.sessionId, expiresAt: request.expiresAt?.toISOString() ?? null, argumentKeys: JSON.parse(request.argumentKeys) } });
        return;
      }
      res.status(result.status === "rejected" ? 403 : 200).json(result);
    } catch {
      res.status(500).json({ error: "OpenCode tool execution failed." });
    }
  });
}
