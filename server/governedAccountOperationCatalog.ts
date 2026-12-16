import { z } from "zod";
import { accountProviderSchema, AccountServiceError, type AccountProvider } from "./governedAccountTypes";

export type AccountOperationDefinition = {
  provider: AccountProvider; name: string; readOnly: boolean; requiresApproval: boolean;
  requiredScopes: string[]; parametersSchema: z.ZodType<Record<string, unknown>>;
};
const empty = z.object({}).strict();
const repository = z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/);
const pagination = { page: z.number().int().min(1).max(100).default(1), perPage: z.number().int().min(1).max(100).default(20) };
const number = z.number().int().min(1).max(1_000_000_000);
const repositoryRead = z.object({ owner: repository, ...pagination }).strict();
const repositoryList = z.object({ visibility: z.enum(["public", "private", "all"]).default("public"), ...pagination }).strict();
const itemRead = z.object({ owner: repository, number, maxChars: z.number().int().min(200).max(16_000).default(8_000) }).strict();
const issueCreate = z.object({ owner: repository, title: z.string().trim().min(1).max(200).refine(value => !/[\u0000-\u001f\u007f]/.test(value)), body: z.string().max(16_000).default(""), labels: z.array(z.string().regex(/^[A-Za-z0-9_. -]{1,64}$/)).max(10).default([]) }).strict();
const issueComment = z.object({ owner: repository, number, body: z.string().trim().min(1).max(16_000).refine(value => !/[\u0000\r\u0008\u000b\u000c\u001a\u007f]/.test(value)) }).strict();
const issueState = z.object({ owner: repository, number, state: z.enum(["open", "closed"]), stateReason: z.enum(["completed", "not_planned", "reopened"]).optional() }).strict();
const gistCreate = z.object({ description: z.string().max(500).default(""), filename: z.string().regex(/^[A-Za-z0-9_.-]{1,100}\.txt$/), content: z.string().max(16_000), public: z.literal(false).default(false) }).strict();
const gmailList = z.object({ query: z.string().trim().max(160).default(""), page: z.literal(1).default(1), perPage: pagination.perPage }).strict();
const gmailGet = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/), maxChars: z.number().int().min(200).max(16_000).default(8_000) }).strict();
const driveList = z.object({ query: z.string().trim().max(160).default(""), page: z.literal(1).default(1), perPage: pagination.perPage }).strict();
const email = z.string().trim().toLowerCase().email().max(254);
const mailSend = z.object({ recipients: z.array(email).min(1).max(8), subject: z.string().trim().min(1).max(160).refine(value => !/[\u0000\r\n]/.test(value)), text: z.string().trim().min(1).max(16_000).refine(value => !value.includes("\u0000")) }).strict();
function define(provider: AccountProvider, name: string, readOnly: boolean, requiredScopes: string[], parametersSchema: z.ZodType<Record<string, unknown>>): AccountOperationDefinition {
  return { provider, name, readOnly, requiresApproval: !readOnly, requiredScopes, parametersSchema };
}
export const ACCOUNT_OPERATION_CATALOG: Record<AccountProvider, AccountOperationDefinition[]> = {
  github: [
    define("github", "repository.list", true, [], repositoryList),
    define("github", "repository.issue.list", true, [], repositoryRead),
    define("github", "repository.pull.list", true, [], repositoryRead),
    define("github", "repository.issue.get", true, [], itemRead),
    define("github", "repository.pull.get", true, [], itemRead),
    define("github", "repository.file.get", true, [], z.object({ owner: repository, path: z.string().trim().min(1).max(500).refine(value => !value.startsWith("/") && !value.split("/").includes("..") && !/[\u0000\r\n\\?#]/.test(value)), ref: z.string().regex(/^[A-Za-z0-9_./-]{1,200}$/).default("HEAD") }).strict()),
    define("github", "repository.issue.search", true, [], z.object({ owner: repository.optional(), query: z.string().trim().min(2).max(160), ...pagination }).strict()),
    define("github", "notification.list", true, ["notifications"], z.object({ all: z.boolean().default(false), ...pagination }).strict()),
    define("github", "repository.issue.create", false, ["repo"], issueCreate),
    define("github", "repository.issue.comment.create", false, ["repo"], issueComment),
    define("github", "repository.issue.state.set", false, ["repo"], issueState),
    define("github", "gist.create", false, ["gist"], gistCreate),
  ],
  google: [
    define("google", "gmail.message.list", true, ["gmail.readonly"], gmailList),
    define("google", "gmail.message.get", true, ["gmail.readonly"], gmailGet),
    define("google", "drive.readonly.file.list", true, ["drive.readonly"], driveList),
    define("google", "drive.file.file.list", true, ["drive.file"], driveList),
    define("google", "gmail.message.send", false, ["gmail.send"], mailSend),
  ],
  smtp: [define("smtp", "email.send", false, ["smtp:send"], mailSend)],
};
export function getAccountOperation(provider: AccountProvider, operation: string): AccountOperationDefinition {
  accountProviderSchema.parse(provider);
  const definition = ACCOUNT_OPERATION_CATALOG[provider].find(item => item.name === operation);
  if (!definition) throw new AccountServiceError("unknown_operation", "Unknown account operation.");
  return definition;
}
export function parseAccountOperationParameters(provider: AccountProvider, operation: string, raw: unknown): Record<string, unknown> {
  const definition = getAccountOperation(provider, operation);
  const parsed = definition.parametersSchema.safeParse(raw);
  if (!parsed.success) throw new AccountServiceError("invalid_parameters", "Account operation parameters failed validation.");
  return parsed.data;
}
