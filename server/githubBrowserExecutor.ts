import { z } from "zod";
import { consumeApprovedApprovalRequest, createApprovalRequest } from "./db";
import { approvalInputDigest } from "./approvalRequests";
import { browserVerificationHandoff, type BrowserVerificationContinuation } from "./ownerContinuation";

export const GITHUB_BROWSER_OPERATIONS = [
  "inspect_repository",
  "create_branch",
  "push_branch",
  "open_pull_request",
  "merge_pull_request",
  "create_release",
] as const;
export type GitHubBrowserOperation = (typeof GITHUB_BROWSER_OPERATIONS)[number];

const repositoryPart = z.string().trim().regex(/^[A-Za-z0-9_.-]{1,100}$/);
const branchName = z.string().trim().regex(/^[A-Za-z0-9._/-]{1,160}$/).refine(value => !value.startsWith("/") && !value.includes(".."), "Branch name is invalid.");
const githubOperationInput = z.object({
  owner: repositoryPart,
  repo: repositoryPart,
  operation: z.enum(GITHUB_BROWSER_OPERATIONS),
  branch: branchName.optional(),
  baseBranch: branchName.optional(),
  releaseTag: z.string().trim().regex(/^v?[0-9A-Za-z][0-9A-Za-z._-]{0,80}$/).optional(),
}).strict();

export type GitHubBrowserOperationInput = z.infer<typeof githubOperationInput>;
export type GitHubBrowserPlan = {
  version: "github-browser-v1";
  input: GitHubBrowserOperationInput;
  repository: string;
  fixedOrigin: "https://github.com";
  browserUrl: string;
  risk: "read_only" | "external_write" | "irreversible";
  requiresOwnerApproval: boolean;
  requiresBrowserVerification: true;
  allowedSideEffects: string[];
};

const WRITE_OPERATIONS = new Set<GitHubBrowserOperation>(["create_branch", "push_branch", "open_pull_request"]);
const IRREVERSIBLE_OPERATIONS = new Set<GitHubBrowserOperation>(["merge_pull_request", "create_release"]);

export function parseGitHubBrowserOperation(input: unknown): GitHubBrowserOperationInput {
  const parsed = githubOperationInput.safeParse(input);
  if (!parsed.success) throw new Error("GitHub browser operation is not in the bounded allowlist.");
  const { operation } = parsed.data;
  if (operation !== "inspect_repository" && !parsed.data.branch && operation !== "create_release") {
    throw new Error("This GitHub operation requires an explicit branch.");
  }
  if (operation === "open_pull_request" && !parsed.data.baseBranch) throw new Error("Opening a pull request requires an explicit base branch.");
  if (operation === "create_release" && !parsed.data.releaseTag) throw new Error("Creating a release requires an explicit release tag.");
  return parsed.data;
}

export function planGitHubBrowserOperation(input: unknown): GitHubBrowserPlan {
  const parsed = parseGitHubBrowserOperation(input);
  const repository = `${parsed.owner}/${parsed.repo}`;
  const path = parsed.operation === "inspect_repository"
    ? `/${repository}`
    : parsed.operation === "create_release"
      ? `/${repository}/releases/new?tag=${encodeURIComponent(parsed.releaseTag!)}`
      : `/${repository}/tree/${encodeURIComponent(parsed.branch ?? parsed.baseBranch ?? "main")}`;
  const risk = IRREVERSIBLE_OPERATIONS.has(parsed.operation) ? "irreversible" : WRITE_OPERATIONS.has(parsed.operation) ? "external_write" : "read_only";
  return {
    version: "github-browser-v1",
    input: parsed,
    repository,
    fixedOrigin: "https://github.com",
    browserUrl: `https://github.com${path}`,
    risk,
    requiresOwnerApproval: risk !== "read_only",
    requiresBrowserVerification: true,
    allowedSideEffects: risk === "read_only" ? ["read repository metadata"] : [`${parsed.operation} on ${repository}`],
  };
}

export type BrowserVerificationHandoffRequester = (input: {
  userId: number;
  taskId: string;
  sessionId: string;
  workerId: string;
  chatId: string;
  senderId: string;
  sourceMessageId: string;
  checkpoint: string;
  ownerPrompt: string;
  expiresAt?: Date;
}) => Promise<{ continuation: unknown; replyQueued: boolean }>;

export class GitHubBrowserExecutorAdapter {
  constructor(private readonly requestHandoff: BrowserVerificationHandoffRequester) {}

  private async queueHandoff(input: {
    userId: number;
    sessionId: string;
    taskId: string;
    workerId: string;
    chatId: string;
    senderId: string;
    sourceMessageId: string;
    operation: GitHubBrowserOperationInput;
  }) {
    const plan = planGitHubBrowserOperation(input.operation);
    const handoff: BrowserVerificationContinuation = browserVerificationHandoff({
      checkpoint: `github:${plan.input.operation}`,
      ownerPrompt: `Open ${plan.browserUrl} in the authorized browser and complete GitHub owner verification. Ryze will not receive credentials or verification answers.`,
    });
    const queued = await this.requestHandoff({
      userId: input.userId,
      taskId: input.taskId,
      sessionId: input.sessionId,
      workerId: input.workerId,
      chatId: input.chatId,
      senderId: input.senderId,
      sourceMessageId: input.sourceMessageId,
      checkpoint: handoff.checkpoint,
      ownerPrompt: handoff.ownerPrompt,
      expiresAt: handoff.expiresAt,
    });
    return queued;
  }

  async requestExecution(input: {
    userId: number;
    sessionId: string;
    taskId: string;
    workerId: string;
    chatId: string;
    senderId: string;
    sourceMessageId: string;
    operation: unknown;
  }) {
    const plan = planGitHubBrowserOperation(input.operation);
    if (plan.requiresOwnerApproval) {
      const approval = await createApprovalRequest({
        userId: input.userId,
        sessionId: input.sessionId,
        toolName: `github_browser:${plan.input.operation}`,
        risk: plan.risk,
        input: plan.input,
        inputDigest: approvalInputDigest(plan.input),
      });
      return { status: "waiting_for_owner_approval" as const, plan, approval, handoff: null };
    }
    return { status: "waiting_for_browser_verification" as const, plan, approval: null, handoff: await this.queueHandoff({ ...input, operation: plan.input }) };
  }

  async executeApproved(input: {
    userId: number;
    sessionId: string;
    taskId: string;
    workerId: string;
    chatId: string;
    senderId: string;
    sourceMessageId: string;
    operation: unknown;
  }) {
    const plan = planGitHubBrowserOperation(input.operation);
    if (!plan.requiresOwnerApproval) return this.requestExecution(input);
    const approval = await consumeApprovedApprovalRequest({ userId: input.userId, sessionId: input.sessionId, toolName: `github_browser:${plan.input.operation}`, inputDigest: approvalInputDigest(plan.input) });
    if (!approval) return { status: "waiting_for_owner_approval" as const, plan, approval: null, handoff: null };
    return { status: "waiting_for_browser_verification" as const, plan, approval, handoff: await this.queueHandoff({ ...input, operation: plan.input }) };
  }
}
