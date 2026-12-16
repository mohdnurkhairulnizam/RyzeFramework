import {
  activateExecutableSkill, getExecutableSkillStatus, rollbackExecutableSkill,
  runActiveExecutableSkill, stageExecutableSkill,
  type ExecutableSkillOptions, type VerifyExecutableSkillApproval,
} from "./governedExecutableSkills";
import { requestExecutableSkillActivationApproval, resolveExecutableSkillActivationApproval } from "./executableSkillApproval";

export type ExecutableSkillTelegramCommand =
  | { action: "status" }
  | { action: "stage"; sourcePath: string; catalogSource?: "ecc" | "public"; catalogItemId?: string }
  | { action: "request"; revisionId: string }
  | { action: "approve"; approvalId: string }
  | { action: "deny"; approvalId: string }
  | { action: "activate"; revisionId: string; approvalId: string }
  | { action: "rollback"; skillId?: string; targetRevisionId?: string }
  | { action: "run"; skillId: string; input: Record<string, unknown> };
const skillIdPattern = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;
const revisionPattern = /^skill_revision_[A-Za-z0-9_-]{8,80}$/;
const approvalPattern = /^[A-Za-z0-9_.:@-]{1,160}$/;
const usage = "Use /skills executable status | stage <local-path> | request <revisionId> | approve <approvalId> | deny <approvalId> | activate <revisionId> <approvalId> | rollback [skillId] [targetRevisionId] | run <skillId> [--input <JSON-object>]. Stage supports --catalog ecc|public --item <exact-id>. No URLs, package installation, auto-approval, or network grant.";

function splitBounded(value: string): string[] | null {
  if (value.length > 9000) return null;
  const parts: string[] = []; let current = ""; let quote: string | null = null;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (quote) {
      if (character === quote) { quote = null; continue; }
      if (character === "\\" && (value[index + 1] === quote || value[index + 1] === "\\")) { current += value[++index]; continue; }
      current += character;
      continue;
    }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (/\s/.test(character)) { if (current) { parts.push(current); current = ""; } continue; }
    if (/[\0\r\n]/.test(character)) return null;
    current += character;
  }
  if (quote) return null;
  if (current) parts.push(current);
  return parts.slice(0, 32);
}
export function parseExecutableSkillTelegramCommand(text: string): ExecutableSkillTelegramCommand | null {
  if (text.length > 9000) return null;
  const match = /^\/skills(?:@[A-Za-z0-9_]{5,32})?\s+executable(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return null;
  const parts = splitBounded(match[1] ?? "");
  if (!parts || !parts.length) return null;
  const [action, ...args] = parts;
  if (action === "status" && !args.length) return { action };
  if (action === "stage" && args.length && args[0].length <= 4096 && !args[0].includes("://") && !/[;&|<>]/.test(args[0])) {
    const command: ExecutableSkillTelegramCommand = { action: "stage", sourcePath: args[0] };
    for (let index = 1; index < args.length; index += 2) {
      const flag = args[index]; const value = args[index + 1];
      if (!value) return null;
      if (flag === "--catalog" && (value === "ecc" || value === "public") && !command.catalogSource) command.catalogSource = value;
      else if (flag === "--item" && value.length <= 240 && /^(?:ecc|public):[a-z0-9:._/-]+$/i.test(value) && !command.catalogItemId) command.catalogItemId = value;
      else return null;
    }
    if ((command.catalogSource && !command.catalogItemId) || (command.catalogItemId && !command.catalogSource)) return null;
    return command;
  }
  if (action === "request" && args.length === 1 && revisionPattern.test(args[0])) return { action, revisionId: args[0] };
  if ((action === "approve" || action === "deny") && args.length === 1 && args[0].startsWith("approval_") && approvalPattern.test(args[0])) return { action, approvalId: args[0] };
  if (action === "activate" && args.length === 2 && revisionPattern.test(args[0]) && approvalPattern.test(args[1])) return { action, revisionId: args[0], approvalId: args[1] };
  if (action === "rollback") {
    if (!args.length) return { action };
    if (!skillIdPattern.test(args[0]) || args[0].length > 80 || args.length > 2 || (args[1] && !revisionPattern.test(args[1]))) return null;
    return { action, skillId: args[0], ...(args[1] ? { targetRevisionId: args[1] } : {}) };
  }
  if (action === "run" && args.length >= 1 && skillIdPattern.test(args[0]) && args[0].length <= 80) {
    let input: Record<string, unknown> = {};
    if (args.length > 1) {
      if (args.length !== 3 || args[1] !== "--input") return null;
      try {
        const parsed: unknown = JSON.parse(args[2]);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || JSON.stringify(parsed).length > 16_384) return null;
        input = parsed as Record<string, unknown>;
      } catch { return null; }
    }
    return { action, skillId: args[0], input };
  }
  return null;
}
export function isExecutableSkillTelegramCommand(text: string) { return /^\/skills(?:@[A-Za-z0-9_]{5,32})?\s+executable(?:\s|$)/i.test(text.trim()); }
function clip(value: string, max: number) { const normalized = value.replace(/[\r\n\t]+/g, " ").replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, ""); return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1)}…`; }
function reply(text: string) { return text.slice(0, 3500); }

export async function handleExecutableSkillTelegramCommand(input: {
  userId: number;
  ownerScope: string;
  text: string;
  verifyApproval?: VerifyExecutableSkillApproval;
  options?: ExecutableSkillOptions & { signal?: AbortSignal };
}): Promise<{ reply: string; status: "completed" | "blocked" | "failed" | "rejected" | "cancelled" }> {
  if (!Number.isSafeInteger(input.userId) || input.userId < 1 || input.ownerScope !== `owner:${input.userId}`) throw new Error("Executable skill commands require the same authenticated owner scope. Group/sub-admin/timer callers must not enter this handler.");
  const command = parseExecutableSkillTelegramCommand(input.text);
  if (!command) return { reply: usage, status: "rejected" };
  if (input.options?.signal?.aborted) return { reply: "Executable skill command was cancelled before dispatch; no process was started.", status: "cancelled" };
  if (command.action === "status") {
    const result = await getExecutableSkillStatus(input.userId, undefined, input.options);
    const skills = result.skills.slice(0, 5).map(skill => {
      const current = skill.activeRevisionId ? skill.revisions.find(revision => revision.revisionId === skill.activeRevisionId) : undefined;
      const tested = skill.revisions.filter(revision => revision.status === "TESTED" || revision.status === "AWAITING_APPROVAL").slice(-2);
      return `${skill.skillId}: ${current?.status ?? "inactive"} revision=${current?.revisionId ?? "none"}\npermissions=${skill.approvedPermissions.join(",") || "none approved"}\n${tested.map(revision => `${revision.revisionId} ${revision.status}; digest=${revision.contentDigest.slice(0, 12)}; evidence=${revision.evidenceDigest?.slice(0, 12) ?? "none"}`).join("\n")}`;
    });
    return { reply: reply(`Executable skill lifecycle: ${result.lifecycleImplementation}\nSandbox: ${result.sandbox.status}; ${result.sandbox.mechanism}; provider=${result.sandbox.provider}\nActivation: ${result.activationAvailability}\nNo auto-approval. Network is never granted. Replayed run/activation requests fail closed.\n${skills.length ? skills.join("\n\n") : "No owner executable-skill revisions. Use /skills executable stage <owner-local-path>."}\nLinux runtime evidence is distinct from Windows AppContainer CI evidence.`), status: "completed" };
  }
  if (command.action === "stage") {
    const result = await stageExecutableSkill({ ownerId: input.userId, sourcePath: command.sourcePath, authorizeTestExecution: true, signal: input.options?.signal, options: input.options, ...(command.catalogSource && command.catalogItemId ? { catalogSource: command.catalogSource, catalogItemId: command.catalogItemId } : {}) });
    const approval = result.approvalRequirement ? `\nApproval binding: owner=${result.approvalRequirement.ownerId}; skill=${result.approvalRequirement.skillId}; revision=${result.approvalRequirement.revisionId}; content=${result.approvalRequirement.contentDigest}; permissions=${result.approvalRequirement.permissionsDigest}; findings=${result.approvalRequirement.findingsDigest}; evidence=${result.approvalRequirement.evidenceDigest}.\nAfter a fresh owner approval record is created, use /skills executable activate ${result.approvalRequirement.revisionId} <approvalId>. TESTED is not ACTIVE.` : "";
    return { reply: reply(`${result.reason}\nStage=${result.stageId}; revision=${result.revisionId ?? "none"}; skill=${result.skillId ?? "none"}; status=${result.revisionStatus ?? "none"}\nRisk=${result.riskVerdict}; findings=${result.findings.map(finding => `${finding.code}:${finding.severity}`).join(",") || "none"}\nEvidence digest=${result.evidenceDigest ?? "none"}${approval}`), status: result.status === "rejected" ? "rejected" : result.status === "tested" ? "completed" : "blocked" };
  }
  if (command.action === "request") {
    const result = await requestExecutableSkillActivationApproval(input.userId, command.revisionId);
    return { reply: reply(`Activation approval requested for ${command.revisionId}.\nApproval id: ${result.approvalId}\nBound digest: ${result.digest}\nNothing is active yet. As owner, reply "/skills executable approve ${result.approvalId}" to approve, or "... deny ${result.approvalId}" to reject. Then "/skills executable activate ${command.revisionId} ${result.approvalId}".`), status: "completed" };
  }
  if (command.action === "approve" || command.action === "deny") {
    const ok = await resolveExecutableSkillActivationApproval(input.userId, command.approvalId, command.action === "approve" ? "approved" : "denied", `telegram_owner:${input.userId}:${input.ownerScope}`);
    if (!ok) return { reply: `No pending executable-skill approval ${command.approvalId} for this owner (already resolved or unknown).`, status: "rejected" };
    return { reply: command.action === "approve" ? `Approval ${command.approvalId} recorded. Nothing is active yet; run "/skills executable activate <revisionId> ${command.approvalId}" to activate the exact tested revision. Approval is single-use and bound to the tested digests.` : `Approval ${command.approvalId} denied. No skill was activated.`, status: "completed" };
  }
  if (command.action === "activate") {
    if (!input.verifyApproval) return { reply: "Activation blocked: the canonical owner-approval verifier is not configured. No auto-approval was performed.", status: "blocked" };
    const result = await activateExecutableSkill(input.userId, command.revisionId, command.approvalId, input.verifyApproval, input.options);
    return { reply: reply(`Activated ${result.skillId} ${result.revisionId}.\nEvidence=${result.evidenceDigest}\nApproved permissions=${result.permissions.join(",")}; network=none.\nPrevious stable revision retained=${result.previousActiveRevisionId ?? "none"}.`), status: "completed" };
  }
  if (command.action === "rollback") {
    const skillId = command.skillId ?? (await getExecutableSkillStatus(input.userId, undefined, input.options)).skills.find(skill => skill.activeRevisionId)?.skillId;
    if (!skillId) return { reply: "No active executable skill to roll back.", status: "blocked" };
    const result = await rollbackExecutableSkill(input.userId, skillId, command.targetRevisionId, input.options);
    return { reply: reply(`Rollback complete for ${result.skillId}. Active=${result.activeRevisionId}; previous=${result.rolledBackFrom}.\nBoth revisions retained. Rollback audited; evidence=${result.evidenceDigest ?? "none"}.`), status: "completed" };
  }
  const result = await runActiveExecutableSkill(input.userId, command.skillId, command.input, input.options);
  return { reply: reply(`Executable skill ${result.skillId} ${result.status}. Revision=${result.revisionId}; journal=${result.journalId}; evidence=${result.evidenceDigest}.\n${clip(result.reason, 300)}\n${result.output === null ? "Output=none." : `Validated JSON output: ${clip(JSON.stringify(result.output), 2400)}`}`), status: result.status === "completed" ? "completed" : result.status === "blocked" ? "blocked" : "failed" };
}
export const EXECUTABLE_SKILL_TELEGRAM_USAGE = usage;
