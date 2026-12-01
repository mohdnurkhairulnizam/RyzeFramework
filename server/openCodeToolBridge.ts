import { timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { getUserByOpenId } from "./db";
import { ENV } from "./_core/env";
import { executeOpenCodeToolRequest } from "./openCodeToolIntegration";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";

const requestSchema = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  toolName: z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/).max(80),
  input: z.unknown(),
}).strict();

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
      const result = await executeOpenCodeToolRequest(createOpenCodeLiveToolRegistry(), {
        ...parsed.data,
        ownerId: owner.id,
        origin: { kind: "dashboard", ownerId: owner.id, senderId: "opencode" },
        ownerConfirmed: false,
        maximumRisk: "L1_LOCAL_WRITE",
      }, "enabled");
      res.status(result.status === "rejected" ? 403 : result.status === "confirmation_required" ? 409 : 200).json(result);
    } catch {
      res.status(500).json({ error: "OpenCode tool execution failed." });
    }
  });
}
