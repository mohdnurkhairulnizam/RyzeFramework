import { handleExecutableSkillTelegramCommand } from "./governedExecutableSkillsTelegram";
import { verifyAndConsumeExecutableSkillApproval } from "./executableSkillApproval";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import express, { type Express, type Request, type Response } from "express";
import { z } from "zod";
import {
  addTaskLog,
  addWorkerEvent,
  addTelegramLog,
  authorizeTelegramSender,
  createOwnerContinuation,
  createTask,
  ensureSession,
  ensureTelegramGroupSession,
  ensureTelegramPrivateSession,
  ensureTelegramSubadminSession,
  getFileForUser,
  getTask,
  getLatestGeneratedTelegramFile,
  getLatestTelegramFile,
  getTelegramFileByOrigin,
  getTelegramSenderAuthorization,
  getWorkerCommand,
  getWorkerForUser,
  getUserByOpenId,
  getActiveOwnerContinuation,
  hasTelegramReplyRecord,
  hasTelegramReplyBeenSent,
  isTelegramAuthorizationCode,
  listWorkerCommands,
  listFiles,
  listTelegramConversationLogs,
  queueWorkerCommand,
  resumeOwnerContinuation,
  saveFileMetadata,
  saveTelegramFileMetadata,
  updateTask,
  updateWorkerCommand,
  upsertWorkerHeartbeat,
} from "./db";
import { determineDemoAction, parseTempTextFileRequest } from "./ryzeDemo";
import { isTempTextFileRequestCandidate, mergeTaskEvidence, readTaskEvidence, sha256Hex, type TempTextFileCreationEvidence, type TempTextFileDeliveryEvidence } from "./tempTextFileContract";
import { runOpenCodeChat, runSafeDemo } from "./routers/ryze";
import { handleConversationalTeaching } from "./conversationalTeaching";
import { buildRetrievalContext } from "./memoryGovernance";
import { activeMemoryProvider } from "./memoryProviderRuntime";
import { getStoredFilePath, storageDelete, storagePut } from "./storage";
import { ENV } from "./_core/env";
import { hasNaturalLanguageTimerIntent, parseNaturalLanguageTimer } from "./timerIntent";
import { telegramAcknowledgementSchema, validateFileMetadata, validateGeneratedArtifact } from "./resultValidators";
import { deleteUserFile } from "./fileRetention";
import { FILE_RETENTION_MS } from "../shared/fileRetention";
import { browserVerificationHandoff, isOwnerResumeSignal } from "./ownerContinuation";
import { ownerAuthorization } from "./ownerAuthorization";
import { GitHubBrowserExecutorAdapter } from "./githubBrowserExecutor";
import { handleOwnerSkillCatalogTelegramCommand, isSkillCatalogTelegramCommand } from "./skillCatalogTelegram";
import { handleGovernedTelegramCommand } from "./governedTelegramRuntime";
import { runTwoSpecialistOwnerTask } from "./twoSpecialistOwnerTask";
import { inspectConfiguredApprovedGitSnapshot } from "./governedSourceSnapshot";
import { requestParentSpecialistCancellation } from "./specialistAssignments";
import { createSQLiteConsultationStore } from "./governedExternalConsultationStore";
import { handleConsultationTelegramCommand, isConsultationTelegramCommand } from "./governedExternalConsultationTelegram";
import { requestConsultationCancellation, startGovernedExternalConsultation } from "./governedExternalConsultationRuntime";
import { activateGroupListening, beginGroupListening, getGroupListeningState, GROUP_LISTENING_PROMPT, parseGroupListeningDuration } from "./groupListening";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ANALYSIS_BYTES = 64 * 1024;
const MAX_GENERATED_SUMMARY_BYTES = 64 * 1024;
const SIMPLE_TELEGRAM_GREETING = /^(?:(?:good\s+)?(?:morning|afternoon|evening|day)|hello|hi|hey|hiya)(?:[\s,!.?]*(?:ryze|there|everyone))?[\s!.?]*$/i;
const activeSpecialistControllers = new Map<string, AbortController>();
const workerIdSchema = z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/);
function isSimpleTelegramGreeting(text: string) {
  return SIMPLE_TELEGRAM_GREETING.test(text.normalize("NFKC").trim().replace(/\s+/g, " "));
}
function simpleTelegramGreetingReply(text: string) {
  const timeOfDay = /\b(morning|afternoon|evening|day)\b/i.exec(text)?.[1]?.toLowerCase();
  return `${timeOfDay ? `Good ${timeOfDay}` : "Hello"}! What would you like me to take care of?`;
}
function managedTimerIdentity(workerId: string, chatId: string, messageId: string) {
  const seed = `${workerId}:${chatId}:${messageId}`;
  const digest = crypto.createHash("sha256").update(seed).digest("hex");
  return { timerId: `timer_${digest.slice(0, 32)}`, taskId: `task_${digest.slice(0, 32)}`, idempotencyKey: `timer:${digest}` };
}
const fileIdSchema = z.string().regex(/^file_[a-zA-Z0-9_-]{14}$/);
const allowedMimeTypes = new Set([
  "text/plain", "text/markdown", "text/csv", "application/json", "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/png", "image/jpeg",
]);
const readableMimeTypes = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);
const heartbeatSchema = z.object({
  workerId: workerIdSchema,
  hostname: z.string().trim().min(1).max(120),
  version: z.string().trim().min(1).max(64),
  status: z.enum(["online", "paused", "degraded", "offline"]),
  automationPaused: z.boolean(),
});
const inboundSchema = z.object({
  workerId: workerIdSchema,
  chatId: z.string().trim().regex(/^-?\d{1,32}$/),
  senderId: z.string().trim().regex(/^\d{1,32}$/),
  senderUsername: z.string().trim().max(64).optional(),
  senderName: z.string().trim().max(160).default(""),
  text: z.string().trim().min(1).max(5000),
  messageId: z.string().trim().regex(/^\d{1,32}$/),
  // The stable pre-file worker omitted this field. Infer private only for a 1:1 Telegram chat below.
  isPrivate: z.boolean().optional(),
  isGroup: z.boolean().optional(),
  chatTitle: z.string().trim().max(160).optional(),
  isAddressed: z.boolean().optional(),
  fileId: fileIdSchema.optional(),
  source: z.enum(["telegram", "timer"]).optional(),
  timerId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/).optional(),
  timerTaskId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/).optional(),
  timerIdempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{8,160}$/).optional(),
  timerSubadminId: z.number().int().positive().optional(),
  timerSubadminVersion: z.number().int().positive().optional(),
});
const eventSchema = z.object({
  workerId: workerIdSchema,
  level: z.enum(["info", "warning", "error"]),
  eventType: z.string().trim().min(1).max(100),
  message: z.string().trim().min(1).max(2000),
});
const fileRejectionSchema = z.object({
  workerId: workerIdSchema,
  senderId: z.string().trim().regex(/^\d{1,32}$/),
  senderUsername: z.string().trim().max(64).optional(),
  reason: z.enum(["unsupported_type", "size_limit", "invalid_content", "private_chat_required", "server_rejected"]),
}).strict();
const ackSchema = telegramAcknowledgementSchema;
const fileCommandSchema = z.object({
  fileId: fileIdSchema,
  chatId: z.string().regex(/^\d{1,32}$/),
  senderId: z.string().regex(/^\d{1,32}$/),
  sourceMessageId: z.string().min(1).max(120),
  replyKey: z.string().regex(/^[a-f0-9]{64}$/),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  byteSize: z.number().int().positive().max(MAX_FILE_BYTES),
  mimeType: z.enum([
    "text/plain", "text/markdown", "text/csv", "application/json", "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/png", "image/jpeg",
  ]),
  originalName: z.string().regex(/^[a-zA-Z0-9._-]{1,120}$/),
  caption: z.string().max(800),
  taskId: z.string().max(64).optional(),
}).strict();

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function jsonError(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

function workerAuth(req: Request, res: Response, next: () => void) {
  const configured = ENV.workerToken;
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!configured || !token || !safeEqual(token, configured)) {
    jsonError(res, 401, "UNAUTHORIZED_WORKER", "Worker authentication failed.");
    return;
  }
  next();
}

async function ownerId() {
  if (!ENV.workerOwnerOpenId) throw new Error("Worker owner is not configured.");
  const user = await getUserByOpenId(ENV.workerOwnerOpenId);
  if (!user) throw new Error("Worker owner is not registered.");
  return ownerAuthorization(user.id, "telegram_bridge").userId;
}

function parsePayload(payload: unknown) {
  if (!payload || typeof payload !== "object") return {};
  return payload as Record<string, unknown>;
}

function cleanFilename(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^_+/, "").slice(0, 120) || "telegram-file.bin";
}

function validateActualFile(bytes: Buffer, mimeType: string): boolean {
  if (!bytes.length || bytes.length > MAX_FILE_BYTES || !allowedMimeTypes.has(mimeType)) return false;
  if (mimeType === "application/pdf") return bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  if (mimeType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  try {
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (content.includes("\0")) return false;
    if (mimeType === "application/json") JSON.parse(content);
    return true;
  } catch {
    return false;
  }
}

function replyKeyFor(workerId: string, chatId: string, messageId: string, purpose = "text") {
  return crypto.createHash("sha256").update(`${workerId}\0${chatId}\0${messageId}\0${purpose}`).digest("hex");
}

export function requestsFileContent(text: string) {
  if (requestsNewTextFile(text) && !/\b(?:attached|uploaded|provided|source|existing)\s+(?:text\s+)?file\b/i.test(text)) return false;
  const clauses = text.split(/[.!?;\n]+/);
  const affirmativeRequest = /\b(?:read|open|analy[sz]e|summari[sz]e|review|inspect|extract|parse|translate|convert|explain|describe|check)\b\s+(?:(?:the|this|that|my|a|an|attached|uploaded|provided|sent)\s+)*(?:attached\s+|uploaded\s+)?(?:files?|documents?|attachments?|content)\b/i;
  const negatedRequest = /\b(?:do\s+not|don't|dont|never|avoid)\b[\s\S]{0,60}\b(?:read|open|analy[sz]e|summari[sz]e|review|inspect|extract|parse|translate|convert|explain|describe|check)\b[\s\S]{0,30}\b(?:files?|documents?|attachments?|content)\b/i;
  return clauses.some(clause => affirmativeRequest.test(clause) && !negatedRequest.test(clause));
}

export function requestsLatestFile(text: string) {
  // A request to create/generate/write a new file must reach OpenCode. Only
  // explicit retrieval language may use the latest-upload shortcut.
  if (/\b(?:create|make|generate|write|produce|build|save|export)\b/i.test(text)
    || /\b(?:new|another|separate|fresh|generated)\b.{0,30}\b(?:file|document|attachment)\b/i.test(text)
    || /\b(?:file|document|attachment)\b.{0,30}\b(?:create|make|generate|write|produce|build)\b/i.test(text)) return false;
  return /\b(?:send|return|resend|deliver)\b.{0,40}\b(?:(?:me|my|the|that|this|last|latest|please)\s+)*(?:file|document)\b/i.test(text)
    || /\b(?:file|document)\b.{0,30}\b(back|again|to me)\b/i.test(text);
}

function requestsExplicitLatestFile(text: string) {
  return /\b(?:latest|last|most recent)\b.{0,30}\b(?:file|document|attachment)\b/i.test(text)
    || /\b(?:file|document|attachment)\b.{0,30}\b(?:latest|last|most recent)\b/i.test(text);
}

function requestedFileName(text: string) {
  const match = text.match(/\b(?:send|return|resend|deliver|attach|want|need)\b.{0,60}?\b([\w][\w.-]{0,100}\.(?:pdf|txt|md|markdown|csv|json|docx|png|jpe?g))\b/i);
  if (!match) return null;
  const name = match[1]!;
  const before = text.slice(Math.max(0, match.index ?? 0), (match.index ?? 0) + match[0].indexOf(name));
  if (/\b(?:not|never|don't|dont)\b/i.test(before)) return null;
  return name.toLocaleLowerCase();
}

function requestsRecentlyCreatedFile(text: string) {
  return /\b(?:just\s+(?:created|made|generated)|newly\s+(?:created|made|generated)|(?:created|made|generated)\s+(?:the\s+)?(?:new\s+)?(?:pdf|file|document))\b/i.test(text);
}

export function requestsGeneratedSummaryFile(text: string) {
  const summary = /\b(summar(?:y|ry|ies|ize|ise))\b/i.test(text);
  const file = /\b(file|document|attachment)\b/i.test(text);
  const deliveryOrCreation = /\b(send|return|deliver|make|new|separate|create|write|generate|save)\b/i.test(text);
  return summary && file && deliveryOrCreation;
}

export function requestsNewTextFile(text: string) {
  const asksToCreate = /\b(?:create|make|generate|write|produce|save)\b/i.test(text);
  const namesTextFile = /\btext\s+file\b|\.(?:txt|md|csv|json)\b/i.test(text);
  return asksToCreate && namesTextFile && !requestsGeneratedSummaryFile(text);
}

export function requestsMemorySummary(text: string) {
  return /\b(memory|memories|experience memory|system memory)\b/i.test(text)
    && /\b(summar(?:y|ry|ies|ize|ise)|what\s+(?:do|does)\s+(?:i|ryze|you)\s+(?:have|know))\b/i.test(text);
}

function parseTwoSpecialistCommand(text: string) {
  const cancel = text.trim().match(/^\/specialists(?:@\w+)?\s+cancel\s+(task_[A-Za-z0-9_-]{8,100})$/i);
  if (cancel) return { action: "cancel" as const, taskId: cancel[1]! };
  const match = text.trim().match(/^\/specialists(?:@\w+)?\s+run\s+(.+)$/i);
  if (!match) return null;
  const words = match[1]!.trim().split(/\s+/);
  const paths: string[] = [];
  const goalWords: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] === "--path") {
      const next = words[index + 1];
      if (!next || paths.length >= 3) throw new Error("Use /specialists run <goal> --path <relative file> (at most three paths).");
      paths.push(next);
      index += 1;
    } else goalWords.push(words[index]!);
  }
  const goal = goalWords.join(" ").trim();
  if (goal.length < 8 || goal.length > 1000 || !paths.length) throw new Error("Describe the bounded goal and name at least one relative file with --path.");
  return { action: "run" as const, goal, paths };
}

type ExplicitTimerCommand =
  | { action: "list" }
  | { action: "cancel"; timerId: string }
  | { action: "schedule"; when: { after: string } | { at: string }; prompt: string };

export function parseExplicitTimerCommand(text: string): ExplicitTimerCommand | null {
  const value = text.trim();
  if (/^\/timer(?:@\w+)?\s+list$/i.test(value)) return { action: "list" };
  const cancel = value.match(/^\/timer(?:@\w+)?\s+cancel\s+([a-f0-9]{16})$/i);
  if (cancel) return { action: "cancel", timerId: cancel[1]!.toLowerCase() };
  const after = value.match(/^\/timer(?:@\w+)?\s+in\s+(\d+\s*(?:s|sec(?:ond)?s?|m|min(?:ute)?s?|h|hours?|d|days?))\s*\|\s*(.{1,5000})$/i);
  if (after) return { action: "schedule", when: { after: after[1]! }, prompt: after[2]!.trim() };
  const at = value.match(/^\/timer(?:@\w+)?\s+at\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*\|\s*(.{1,5000})$/i);
  if (at) return { action: "schedule", when: { at: at[1]!.trim() }, prompt: at[2]!.trim() };
  return null;
}

async function requestLocalTimerApi(pathname: "schedule" | "list" | "cancel", payload: Record<string, string | number | boolean>) {
  const token = ENV.workerToken;
  if (!token || token.length > 512 || /[\r\n]/.test(token)) return { ok: false as const };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`http://127.0.0.1:3778/api/timers/v1/${pathname}`, {
      method: "POST", redirect: "error", signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.text();
    if (body.length > 8192) return { ok: false as const };
    return { ok: response.ok, data: JSON.parse(body) as Record<string, unknown> } as const;
  } catch {
    return { ok: false as const };
  } finally {
    clearTimeout(timeout);
  }
}

function telegramRoleLabel(permission: string) {
  return permission === "chat_only" ? "Chat only" : permission === "assistant" ? "Assistant" : permission === "operations" ? "Operations" : "Owner";
}

function subadminPrompt(authorization: { displayName: string; permission: string }, prompt: string) {
  return `[Authorized Telegram sub-admin: ${authorization.displayName}; role: ${telegramRoleLabel(authorization.permission)}. Address this person by their saved display name. They are not the owner. Do not reveal, retrieve, summarize, modify, or infer the owner's private memory, corrections, settings, sessions, or account data. Do not claim owner-only privileges. Timers require explicit /timer commands; never infer timers from ordinary language.]\n\n${prompt}`;
}

export function requestsArtifactConversion(text: string) {
  return /\b(?:convert|change|create|make|save|return|send)\b/i.test(text)
    && /\bpdf\b|\.pdf\b/i.test(text)
    && /\b(?:md|markdown|file|document|it|that)\b/i.test(text);
}

function requestsConversationSummary(text: string) {
  return /\b(whole|entire|full|our)\s+conversation\b/i.test(text)
    || /\bconversation\s+(summary|summar(?:y|ry|ies|ize|ise))\b/i.test(text);
}

function formatTelegramConversationContext(logs: Awaited<ReturnType<typeof listTelegramConversationLogs>>) {
  const lines = logs.reverse().map((log) => {
    const speaker = log.direction === "incoming" ? "Telegram user" : log.direction === "outgoing" ? "Ryze" : "System";
    return `${speaker}: ${log.messagePreview}`;
  });
  return lines.join("\n").slice(-MAX_ANALYSIS_BYTES);
}

export function formatGeneratedSummaryMarkdown(sourceName: string, summary: string) {
  return `# Summary: ${sourceName}\n\n${summary.trim()}\n`;
}

export function buildGeneratedSummaryArtifact(sourceName: string, summary: string) {
  const content = formatGeneratedSummaryMarkdown(sourceName, summary);
  const bytes = Buffer.from(content, "utf8");
  if (!summary.trim() || !bytes.length || bytes.length > MAX_GENERATED_SUMMARY_BYTES || content.includes("\0")) {
    throw new Error("Generated summary did not pass bounded UTF-8 and size validation.");
  }
  return { content, bytes };
}

function pdfText(value: string) {
  return value
    .replace(/\r/g, "")
    .replace(/[^\x20-\x7E\n]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

export function buildGeneratedPdfArtifact(sourceName: string, markdown: string) {
  const plain = markdown
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .trim();
  const wrapped = plain.split("\n").flatMap(line => {
    const words = line.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [""];
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      if ((current ? current.length + 1 : 0) + word.length > 92) {
        lines.push(current);
        current = word;
      } else current = current ? `${current} ${word}` : word;
    }
    if (current) lines.push(current);
    return lines;
  });
  const pageLines = 54;
  const pages = Array.from({ length: Math.max(1, Math.ceil(wrapped.length / pageLines)) }, (_, index) => wrapped.slice(index * pageLines, (index + 1) * pageLines));
  const objects: string[] = [];
  const pageObjectNumbers = pages.map((_, index) => 5 + index * 2);
  const contentObjectNumbers = pages.map((_, index) => 6 + index * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageObjectNumbers.map(number => `${number} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((lines, index) => {
    const stream = ["BT", "/F1 10 Tf", "50 750 Td", "12 TL", ...lines.map(line => `(${pdfText(line)}) Tj T*`), "ET"].join("\n");
    objects[pageObjectNumbers[index]] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents ${contentObjectNumbers[index]} 0 R >>`;
    objects[contentObjectNumbers[index]] = `<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream`;
  });
  let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [0];
  for (let number = 1; number < objects.length; number++) {
    offsets[number] = Buffer.byteLength(pdf, "ascii");
    pdf += `${number} 0 obj\n${objects[number]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "ascii");
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let number = 1; number < objects.length; number++) pdf += `${String(offsets[number]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const bytes = Buffer.from(pdf, "ascii");
  if (!bytes.length || bytes.length > MAX_FILE_BYTES || !bytes.subarray(0, 5).toString("ascii").startsWith("%PDF-")) throw new Error("Generated PDF did not pass bounded validation.");
  return { content: pdf, bytes, originalName: cleanFilename(sourceName.replace(/\.[^.]+$/, "") + ".pdf") };
}

function summaryFilename(sourceName: string, taskId: string) {
  const stem = sourceName.replace(/\.[^.]*$/, "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60) || "document";
  return cleanFilename(`summary-${stem}-${taskId}.md`);
}

async function queueTextReply(userId: number, input: { workerId: string; chatId: string; senderId: string; messageId: string; displayName?: string; isGroup?: boolean; source?: string; timerId?: string; timerTaskId?: string; timerIdempotencyKey?: string }, text: string, taskId?: string, purpose = "text") {
  const worker = await getWorkerForUser(userId, input.workerId);
  const replyKey = replyKeyFor(input.workerId, input.chatId, input.messageId, purpose);
  if (!worker || worker.status !== "online" || worker.automationPaused || await hasTelegramReplyRecord(userId, replyKey)) return false;
  const addressed = input.displayName ? `Ryze: ${input.displayName}, ${text.replace(/^Ryze:\s*/i, "")}` : text;
  const boundedText = addressed.slice(0, 4000);
  const contentHash = crypto.createHash("sha256").update(boundedText).digest("hex");
  await queueWorkerCommand(userId, input.workerId, "send_message", {
    chatId: input.chatId, text: boundedText, sourceMessageId: input.messageId, taskId, replyKey, contentHash,
    ...(input.source === "timer" && input.timerId && input.timerTaskId && input.timerIdempotencyKey ? { timerId: input.timerId, timerTaskId: input.timerTaskId, timerIdempotencyKey: input.timerIdempotencyKey } : {}),
  });
  await addTelegramLog(userId, { direction: "system", telegramUserId: input.senderId, chatId: input.chatId, messagePreview: "Authorized same-chat text reply queued.", status: `queued:${replyKey}` });
  return true;
}

export async function requestBrowserVerificationHandoff(input: {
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
}) {
  const handoff = browserVerificationHandoff(input);
  const continuation = await createOwnerContinuation({
    userId: input.userId,
    taskId: input.taskId,
    sessionId: input.sessionId,
    workerId: input.workerId,
    chatId: input.chatId,
    senderId: input.senderId,
    kind: handoff.kind,
    checkpoint: handoff.checkpoint,
    ownerPrompt: handoff.ownerPrompt,
    expiresAt: handoff.expiresAt,
  });
  await updateTask(input.userId, input.taskId, { status: "IN_PROGRESS", summary: `Waiting for owner verification at checkpoint ${handoff.checkpoint}.` });
  await addTaskLog(input.userId, input.taskId, "system", "warning", "Workflow paused for owner browser verification. The continuation stores only a bounded checkpoint and same-chat routing metadata; credentials and verification answers are excluded.");
  const prompt = `${handoff.ownerPrompt} After you finish in the browser, reply exactly: verification complete.`;
  const replyQueued = await queueTextReply(input.userId, { workerId: input.workerId, chatId: input.chatId, senderId: input.senderId, messageId: input.sourceMessageId }, `Ryze: ${prompt}`, input.taskId, "continuation-owner-handoff");
  return { continuation, replyQueued };
}

export async function requestGitHubBrowserExecution(input: Parameters<GitHubBrowserExecutorAdapter["requestExecution"]>[0]) {
  const adapter = new GitHubBrowserExecutorAdapter(requestBrowserVerificationHandoff);
  return adapter.requestExecution(input);
}

async function queueTelegramFile(userId: number, input: { workerId: string; chatId: string; senderId: string; messageId: string }, fileId: string, taskId?: string, caption = "Here is the file you requested.") {
  const parsedFileId = fileIdSchema.safeParse(fileId);
  if (!parsedFileId.success) return "suppressed" as const;
  const file = await getFileForUser(fileId, userId);
  if (!file || file.telegramChatId !== input.chatId || file.telegramSenderId !== input.senderId) return "suppressed" as const;
  const worker = await getWorkerForUser(userId, input.workerId);
  if (!worker || worker.status !== "online" || worker.automationPaused) return "suppressed" as const;
  const path = await getStoredFilePath(file.storageKey);
  const bytes = await readFile(path);
  if (!bytes.length || bytes.length > MAX_FILE_BYTES || bytes.length !== file.byteSize || !allowedMimeTypes.has(file.mimeType)) return "suppressed" as const;
  if (!validateActualFile(bytes, file.mimeType)) return "suppressed" as const;
  const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
  const replyKey = crypto.createHash("sha256").update(`${input.workerId}\0${input.chatId}\0${input.messageId}\0file:${file.id}`).digest("hex");
  if (await hasTelegramReplyRecord(userId, replyKey)) return "existing" as const;
  const payload = fileCommandSchema.parse({
    fileId: file.id,
    chatId: input.chatId,
    senderId: input.senderId,
    sourceMessageId: input.messageId,
    replyKey,
    contentHash,
    byteSize: bytes.length,
    mimeType: file.mimeType,
    originalName: file.originalName,
    caption: caption.slice(0, 800),
    taskId,
  });
  await queueWorkerCommand(userId, input.workerId, "send_file", payload);
  await addTelegramLog(userId, { direction: "system", telegramUserId: input.senderId, chatId: input.chatId, messagePreview: `Authorized same-chat file delivery queued (${file.mimeType}; ${file.byteSize} bytes).`, status: `queued:${replyKey}` });
  return "queued" as const;
}

async function loadTextFileContext(userId: number, chatId: string, senderId: string, fileId?: string) {
  const file = fileId
    ? await getFileForUser(fileId, userId)
    : await getLatestTelegramFile(userId, chatId, senderId);
  if (!file || file.telegramChatId !== chatId || file.telegramSenderId !== senderId) return { error: "I could not find a recent file from this private chat. Please send the file again and ask about it in the same message." };
  if (!readableMimeTypes.has(file.mimeType)) return { error: `I received ${file.originalName}, but content reading currently supports only TXT, Markdown, CSV, and JSON files.` };
  if (file.byteSize > MAX_ANALYSIS_BYTES) return { error: `I received ${file.originalName}, but text analysis is limited to ${MAX_ANALYSIS_BYTES / 1024} KiB per file. The file itself remains stored locally.` };
  const bytes = await readFile(await getStoredFilePath(file.storageKey));
  if (bytes.length !== file.byteSize || bytes.length > MAX_ANALYSIS_BYTES) return { error: "The stored file did not pass size validation; no content was sent for analysis." };
  try {
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (content.includes("\0")) return { error: "That file is not valid UTF-8 text and was not sent for analysis." };
    return {
      fileContext: {
        fileId: file.id,
        originalName: file.originalName,
        mimeType: file.mimeType,
        content,
        contentHash: crypto.createHash("sha256").update(bytes).digest("hex"),
      },
    };
  } catch {
    return { error: "That file is not valid UTF-8 text and was not sent for analysis." };
  }
}

export function registerWorkerRoutes(app: Express) {
  const router = (handler: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
    try {
      await handler(req, res);
    } catch (error) {
      console.error("[worker-api] request failed", error instanceof Error ? error.name : "unknown error");
      if (!res.headersSent) jsonError(res, 500, "WORKER_API_ERROR", "Worker request could not be completed.");
    }
  };

  app.post("/api/worker/v1/heartbeat", workerAuth, router(async (req, res) => {
    const input = heartbeatSchema.safeParse(parsePayload(req.body));
    if (!input.success) return void jsonError(res, 400, "INVALID_HEARTBEAT", "Heartbeat payload is invalid.");
    const userId = await ownerId();
    const worker = await upsertWorkerHeartbeat(userId, input.data);
    res.json({ workerId: worker.id, status: worker.status, acceptedAt: new Date().toISOString() });
  }));

  app.get("/api/worker/v1/commands", workerAuth, router(async (req, res) => {
    const workerId = workerIdSchema.safeParse(String(req.query.workerId ?? ""));
    const after = Number(req.query.after ?? 0);
    if (!workerId.success || !Number.isInteger(after) || after < 0) return void jsonError(res, 400, "INVALID_COMMAND_CURSOR", "Worker command cursor is invalid.");
    const userId = await ownerId();
    const commands = await listWorkerCommands(userId, workerId.data, after);
    res.json({ commands: commands.map((command) => ({ ...command, payload: command.payload ? JSON.parse(command.payload) : null })) });
  }));

  app.post("/api/worker/v1/commands/:id/ack", workerAuth, router(async (req, res) => {
    const commandId = Number(req.params.id);
    const input = ackSchema.safeParse(parsePayload(req.body));
    const workerId = workerIdSchema.safeParse(String(req.body?.workerId ?? req.header("x-ryze-worker-id") ?? "primary"));
    if (!Number.isInteger(commandId) || commandId < 1 || !input.success || !workerId.success) return void jsonError(res, 400, "INVALID_ACK", "Command acknowledgement is invalid.");
    const userId = await ownerId();
    const command = await getWorkerCommand(userId, workerId.data, commandId);
    if (!command) return void jsonError(res, 404, "COMMAND_NOT_FOUND", "Worker command was not found.");

    if (command.command === "send_message" && input.data.status === "completed") {
      const payload = command.payload ? JSON.parse(command.payload) as { chatId?: string; contentHash?: string; replyKey?: string; taskId?: string; timerId?: string; timerTaskId?: string; timerIdempotencyKey?: string } : {};
      const worker = await getWorkerForUser(userId, workerId.data);
      if (!worker || worker.status !== "online" || worker.automationPaused) return void jsonError(res, 409, "SEND_PAUSED", "Telegram sending is paused or the worker is not online.");
      if (!payload.chatId || input.data.chatId !== payload.chatId || !payload.contentHash || input.data.contentHash !== payload.contentHash || !input.data.messageId) return void jsonError(res, 409, "SEND_VALIDATION_FAILED", "Telegram did not confirm the expected recipient and content.");
      if (payload.replyKey && await hasTelegramReplyBeenSent(userId, payload.replyKey)) return void jsonError(res, 409, "DUPLICATE_REPLY", "This Telegram reply was already recorded as sent.");
      await addTelegramLog(userId, { direction: "outgoing", chatId: payload.chatId, messagePreview: input.data.message ?? "Authorized same-chat reply sent.", status: `sent:${payload.replyKey ?? commandId}` });
      if (payload.taskId) {
        const deliveryTask = await getTask(userId, payload.taskId);
        if (deliveryTask) {
          const deliveryEvidence = {
            kind: "telegram_reply_delivery", status: "delivered", chatId: payload.chatId,
            telegramMessageId: input.data.messageId, contentHash: payload.contentHash,
            ...(payload.replyKey ? { replyKey: payload.replyKey } : {}), acknowledgedAt: new Date().toISOString(),
          };
          await updateTask(userId, payload.taskId, { executionEvidence: mergeTaskEvidence(deliveryTask.executionEvidence, { telegramDelivery: deliveryEvidence }) });
          await addTaskLog(userId, payload.taskId, "system", "success", "Telegram confirmed reply delivery. This records message delivery only and does not change or verify the task execution outcome.");
        }
      }
      if (payload.timerId && payload.timerTaskId && payload.timerIdempotencyKey && input.data.messageId && input.data.contentHash) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 1500);
        try {
          await fetch("http://127.0.0.1:3778/api/timers/v1/ack", {
            method: "POST", redirect: "error", signal: controller.signal,
            headers: { Authorization: `Bearer ${ENV.workerToken}`, "Content-Type": "application/json" },
            body: JSON.stringify({ timerId: payload.timerId, taskId: payload.timerTaskId, idempotencyKey: payload.timerIdempotencyKey, messageId: input.data.messageId, contentHash: input.data.contentHash }),
          });
        } catch {
          // The runner retains delivery_pending and reconciles the evidence after restart.
        } finally {
          clearTimeout(timeout);
        }
      }
    }

    if (command.command === "send_file" && input.data.status === "completed") {
      const parsed = fileCommandSchema.safeParse(command.payload ? JSON.parse(command.payload) : null);
      const payload = parsed.success ? parsed.data : null;
      const worker = await getWorkerForUser(userId, workerId.data);
      if (!payload || !worker || worker.status !== "online" || worker.automationPaused) return void jsonError(res, 409, "FILE_SEND_PAUSED", "File sending is paused or the worker is not online.");
      // Acknowledgement must match the originating chat, sender, file ID, filename, byte size, MIME type, and content hash.
      if (input.data.chatId !== payload.chatId || input.data.senderId !== payload.senderId || input.data.originalName !== payload.originalName
        || input.data.fileId !== payload.fileId || input.data.contentHash !== payload.contentHash || input.data.byteSize !== payload.byteSize
        || input.data.mimeType !== payload.mimeType || !input.data.messageId) return void jsonError(res, 409, "FILE_SEND_VALIDATION_FAILED", "Telegram did not confirm the exact file, content, sender, and originating chat.");
      if (await hasTelegramReplyBeenSent(userId, payload.replyKey)) return void jsonError(res, 409, "DUPLICATE_FILE_SEND", "This Telegram file delivery was already recorded as sent.");
      const file = await getFileForUser(payload.fileId, userId);
      if (!file || file.telegramChatId !== payload.chatId || file.telegramSenderId !== payload.senderId || file.originalName !== payload.originalName || file.byteSize !== payload.byteSize || file.mimeType !== payload.mimeType) return void jsonError(res, 409, "FILE_ORIGIN_VALIDATION_FAILED", "The file is not bound to this authorized private chat.");
      if (file.contentHash && file.contentHash !== payload.contentHash) return void jsonError(res, 409, "FILE_CONTENT_HASH_MISMATCH", "The acknowledged content hash does not match the stored verified file.");
      let storedHash = "";
      try {
        storedHash = sha256Hex(await readFile(await getStoredFilePath(file.storageKey)));
      } catch {
        return void jsonError(res, 409, "FILE_INTEGRITY_FAILED", "The stored file could not be re-verified against the acknowledgement.");
      }
      if (storedHash !== payload.contentHash) return void jsonError(res, 409, "FILE_INTEGRITY_FAILED", "The stored file bytes do not match the acknowledged content hash.");
      await addTelegramLog(userId, { direction: "outgoing", telegramUserId: payload.senderId, chatId: payload.chatId, messagePreview: `File sent (${file.originalName}; ${file.mimeType}; ${file.byteSize} bytes).`, status: `sent:${payload.replyKey}` });
      if (payload.taskId) {
        const ackTask = await getTask(userId, payload.taskId);
        const creation = readTaskEvidence(ackTask?.executionEvidence).fileCreation as (TempTextFileCreationEvidence & { fileId?: string }) | undefined;
        if (ackTask?.action === "create_temp_text_file") {
          if (!creation || creation.sha256 !== payload.contentHash || creation.filename !== payload.originalName || creation.fileId !== file.id) {
            return void jsonError(res, 409, "TEMP_FILE_ACK_MISMATCH", "The acknowledgement does not match the verified temporary file bound to this task.");
          }
          const delivery: TempTextFileDeliveryEvidence = {
            kind: "temp_text_file_delivery", attempted: true, status: "delivered", filename: creation.filename, sha256: creation.sha256,
            fileId: file.id, chatId: input.data.chatId, senderId: input.data.senderId, sourceMessageId: payload.sourceMessageId,
            replyKey: payload.replyKey, telegramMessageId: input.data.messageId, byteSize: payload.byteSize, mimeType: payload.mimeType,
            acknowledgedAt: new Date().toISOString(),
          };
          const summary = `${creation.filename} was created in %TEMP%\\${creation.directory}, verified (${creation.byteSize} bytes, SHA-256 ${creation.sha256.slice(0, 16)}…), and delivered as a Telegram attachment to the originating private chat.`;
          await updateTask(userId, payload.taskId, {
            status: "COMPLETED", lifecycleState: "COMPLETED", summary, completedSteps: 2, totalSteps: 2,
            completedAt: new Date(), taskCompletedAt: new Date(), nextAction: null,
            stopReason: "verified_file_creation_and_telegram_delivery",
            executionEvidence: mergeTaskEvidence(ackTask.executionEvidence, { telegramDelivery: delivery }),
          });
          await addTaskLog(userId, payload.taskId, "system", "success", `Telegram acknowledged the exact file ${creation.filename} (${payload.byteSize} bytes, SHA-256 ${creation.sha256.slice(0, 16)}…) in the originating private chat.`);
          // The attachment caption is queued before Telegram acknowledgement and cannot be
          // edited safely afterward. Send a separate final confirmation without taskId so its
          // acknowledgement cannot overwrite the verified task summary.
          if (payload.sourceMessageId) {
            await queueTextReply(userId, {
              workerId: workerId.data,
              chatId: payload.chatId,
              senderId: payload.senderId,
              messageId: payload.sourceMessageId,
            }, `Telegram attachment delivery confirmed: ${creation.filename} (${creation.byteSize} bytes, SHA-256 ${creation.sha256.slice(0, 16)}…).`, undefined, `temp-file-delivery-confirmed:${payload.replyKey}`);
          }
        } else {
          await updateTask(userId, payload.taskId, { status: "COMPLETED", summary: "File delivered to the originating private chat.", completedSteps: 1, completedAt: new Date() });
        }
      }
    }

    if ((command.command === "send_message" || command.command === "send_file") && input.data.status === "failed") {
      const payload = command.payload ? JSON.parse(command.payload) as { taskId?: string; originalName?: string; fileId?: string; chatId?: string; sourceMessageId?: string; replyKey?: string } : {};
      const detail = command.command === "send_file" ? "Telegram file delivery failed." : "Authorized Telegram reply failed.";
      await addTelegramLog(userId, { direction: "system", chatId: payload.chatId, messagePreview: `${detail} ${input.data.message || "Worker reported a failure."}`.slice(0, 500), status: `send-failed:${payload.taskId ?? "unbound"}:${payload.sourceMessageId ?? "unknown"}:${payload.replyKey ?? commandId}` });
      if (payload.taskId) {
        const failedTask = await getTask(userId, payload.taskId);
        if (command.command === "send_message" && failedTask) {
          const deliveryEvidence = {
            kind: "telegram_reply_delivery", status: "failed", chatId: payload.chatId,
            ...(payload.replyKey ? { replyKey: payload.replyKey } : {}), recordedAt: new Date().toISOString(),
          };
          await updateTask(userId, payload.taskId, { executionEvidence: mergeTaskEvidence(failedTask.executionEvidence, { telegramDelivery: deliveryEvidence }) });
          await addTaskLog(userId, payload.taskId, "system", "warning", "Telegram reply delivery failed. The execution status and any already-observed action evidence were left unchanged.");
        } else {
          const creation = readTaskEvidence(failedTask?.executionEvidence).fileCreation as (TempTextFileCreationEvidence & { fileId?: string }) | undefined;
          if (failedTask?.action === "create_temp_text_file" && creation) {
            const summary = `${creation.filename} was created and verified, but Telegram delivery failed. The verified file remains in the owner's file store.`;
            const delivery: TempTextFileDeliveryEvidence = {
              kind: "temp_text_file_delivery", attempted: true, status: "failed", reason: String(input.data.message || detail).slice(0, 200),
              filename: creation.filename, sha256: creation.sha256, fileId: payload.fileId, chatId: payload.chatId, sourceMessageId: payload.sourceMessageId,
            };
            await updateTask(userId, payload.taskId, {
              status: "FAILED", lifecycleState: "BLOCKED", summary, completedAt: new Date(),
              stopReason: "telegram_delivery_failed",
              nextAction: "Check the Telegram worker connection and resend the smoke-test prompt from the owner's private Telegram chat; the verified file is retained.",
              executionEvidence: mergeTaskEvidence(failedTask.executionEvidence, { telegramDelivery: delivery }),
            });
          } else await updateTask(userId, payload.taskId, { status: "FAILED", summary: detail, completedAt: new Date() });
        }
      }
    }

    await updateWorkerCommand(userId, workerId.data, commandId, input.data.status);
    res.json({ ok: true });
  }));

  app.get("/api/worker/v1/files/:fileId/download", workerAuth, router(async (req, res) => {
    const fileId = fileIdSchema.safeParse(String(req.params.fileId ?? ""));
    const workerId = workerIdSchema.safeParse(String(req.query.workerId ?? ""));
    const commandId = Number(req.query.commandId ?? 0);
    if (!fileId.success || !workerId.success || !Number.isInteger(commandId) || commandId < 1) return void jsonError(res, 400, "INVALID_FILE_REQUEST", "Worker file request is invalid.");
    const userId = await ownerId();
    const command = await getWorkerCommand(userId, workerId.data, commandId);
    const payload = fileCommandSchema.safeParse(command?.payload ? JSON.parse(command.payload) : null);
    const worker = await getWorkerForUser(userId, workerId.data);
    if (!command || command.command !== "send_file" || command.status !== "acknowledged" || !payload.success || payload.data.fileId !== fileId.data) return void jsonError(res, 404, "FILE_COMMAND_NOT_FOUND", "No active same-chat file delivery command was found.");
    if (!worker || worker.status !== "online" || worker.automationPaused) return void jsonError(res, 409, "SEND_PAUSED", "Telegram sending is paused or the worker is not online.");
    const file = await getFileForUser(fileId.data, userId);
    if (!file || file.telegramChatId !== payload.data.chatId || file.telegramSenderId !== payload.data.senderId || file.byteSize !== payload.data.byteSize || file.mimeType !== payload.data.mimeType) return void jsonError(res, 403, "FILE_ORIGIN_VALIDATION_FAILED", "The file is not bound to this authorized private chat.");
    const bytes = await readFile(await getStoredFilePath(file.storageKey));
    if (bytes.length !== payload.data.byteSize || bytes.length > MAX_FILE_BYTES || crypto.createHash("sha256").update(bytes).digest("hex") !== payload.data.contentHash || !validateActualFile(bytes, file.mimeType)) return void jsonError(res, 409, "FILE_INTEGRITY_FAILED", "The stored file did not pass delivery integrity checks.");
    res.status(200);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", String(bytes.length));
    res.setHeader("Content-Disposition", `attachment; filename="${file.originalName}"`);
    res.setHeader("X-Ryze-File-Id", file.id);
    res.setHeader("X-Ryze-File-Name", encodeURIComponent(file.originalName));
    res.setHeader("X-Ryze-Mime-Type", file.mimeType);
    res.setHeader("X-Ryze-Byte-Size", String(bytes.length));
    res.setHeader("X-Ryze-SHA256", payload.data.contentHash);
    res.send(bytes);
  }));

  app.post("/api/worker/v1/inbound-file", workerAuth, express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES }), router(async (req, res) => {
    const workerId = workerIdSchema.safeParse(String(req.header("x-ryze-worker-id") ?? ""));
    const chatId = z.string().regex(/^\d{1,32}$/).safeParse(String(req.header("x-ryze-chat-id") ?? ""));
    const senderId = z.string().regex(/^\d{1,32}$/).safeParse(String(req.header("x-ryze-sender-id") ?? ""));
    const messageId = z.string().trim().regex(/^\d{1,32}$/).safeParse(String(req.header("x-ryze-message-id") ?? ""));
    const mimeType = z.string().max(120).safeParse(String(req.header("x-ryze-mime-type") ?? ""));
    const senderUsername = String(req.header("x-ryze-sender-username") ?? "").trim().slice(0, 64);
    const isPrivate = req.header("x-ryze-private") === "true";
    const hasCaption = req.header("x-ryze-has-caption") === "true";
    let decodedName = "";
    try { decodedName = decodeURIComponent(String(req.header("x-ryze-file-name") ?? "")); } catch { /* invalid encoding */ }
    if (!workerId.success || !chatId.success || !senderId.success || !messageId.success || !mimeType.success || !decodedName || !isPrivate) return void jsonError(res, 400, "INVALID_FILE_INBOUND", "Private-chat file metadata is invalid.");
    if (!allowedMimeTypes.has(mimeType.data)) return void jsonError(res, 415, "UNSUPPORTED_FILE_TYPE", "This file type is not permitted.");
    if (!Buffer.isBuffer(req.body)) return void jsonError(res, 400, "INVALID_FILE_BODY", "File bytes were not received as a binary body.");
    const bytes = req.body as Buffer;
    if (!bytes.length || bytes.length > MAX_FILE_BYTES || Number(req.header("content-length")) !== bytes.length || !validateActualFile(bytes, mimeType.data)) return void jsonError(res, 400, "FILE_VALIDATION_FAILED", "The file did not pass actual-byte, type, or size validation.");
    if (chatId.data !== senderId.data) return void jsonError(res, 403, "PRIVATE_CHAT_REQUIRED", "Files are accepted only in the sender's private chat.");
    const userId = await ownerId();
    const worker = await getWorkerForUser(userId, workerId.data);
    if (!worker || worker.status !== "online" || worker.automationPaused) return void jsonError(res, 409, "FILE_INTAKE_PAUSED", "File intake is paused or the worker is not online.");
    const authorization = await getTelegramSenderAuthorization(userId, senderId.data, senderUsername);
    if (!authorization) {
      await addTelegramLog(userId, { direction: "system", telegramUserId: senderId.data, chatId: chatId.data, messagePreview: "Private Telegram file ignored because sender is not authorized.", status: "ignored-unauthorized-file" });
      return void res.status(202).json({ accepted: false, ignored: true });
    }
    if (authorization.kind === "subadmin" && authorization.permission === "chat_only") {
      await addTelegramLog(userId, { direction: "system", telegramUserId: senderId.data, chatId: chatId.data, messagePreview: "Sub-admin file upload denied by Chat only role.", status: "denied-chat-only-file" });
      return void jsonError(res, 403, "ROLE_FORBIDDEN", "File features are not available for this Telegram role.");
    }
    const originalName = cleanFilename(decodedName);
    const existing = await getTelegramFileByOrigin(userId, chatId.data, messageId.data);
    if (existing && existing.createdAt.getTime() + FILE_RETENTION_MS > Date.now()) {
      if (!hasCaption) await queueTextReply(userId, { workerId: workerId.data, chatId: chatId.data, senderId: senderId.data, messageId: messageId.data, displayName: authorization.kind === "subadmin" ? authorization.displayName : undefined }, `Ryze: I received and stored ${existing.originalName} in your local file store. Ask me about it in this private chat whenever you need. Text analysis supports TXT, Markdown, CSV, or JSON up to 64 KiB; file content is sent to your configured model provider only when you ask for analysis. Stored files are automatically deleted after 30 days; you can delete them sooner from the local File manifest.`, undefined, "file-received");
      return void res.status(202).json({ accepted: true, duplicate: true, fileId: existing.id, originalName: existing.originalName, mimeType: existing.mimeType, byteSize: existing.byteSize });
    }
    if (existing) await deleteUserFile(userId, existing.id);
    let storageKey: string | undefined;
    let file: Awaited<ReturnType<typeof saveTelegramFileMetadata>> | undefined;
    try {
      ({ key: storageKey } = await storagePut(`ryze/${userId}/uploads/telegram-${messageId.data}-${originalName}`, bytes, mimeType.data));
      validateFileMetadata({ originalName, mimeType: mimeType.data, byteSize: bytes.length, storageKey });
      file = await saveTelegramFileMetadata(userId, { storageKey, originalName, mimeType: mimeType.data, byteSize: bytes.length, chatId: chatId.data, senderId: senderId.data, messageId: messageId.data });
    } catch (error) {
      if (storageKey) {
        const persisted = await getTelegramFileByOrigin(userId, chatId.data, messageId.data).catch(() => null);
        if (persisted?.storageKey === storageKey) file = persisted;
        else await storageDelete(storageKey).catch((cleanupError) => {
          console.error("[worker] Failed to remove unreferenced Telegram upload bytes.", cleanupError instanceof Error ? cleanupError.name : "unknown error");
        });
      }
      if (!file) throw error;
    }
    if (!file) throw new Error("Telegram file metadata could not be persisted.");
    await addTelegramLog(userId, { direction: "incoming", telegramUserId: senderId.data, chatId: chatId.data, messagePreview: `[File received; ${file.mimeType}; ${file.byteSize} bytes]`, status: "file-received" });
    if (!hasCaption) await queueTextReply(userId, { workerId: workerId.data, chatId: chatId.data, senderId: senderId.data, messageId: messageId.data, displayName: authorization.kind === "subadmin" ? authorization.displayName : undefined }, `Ryze: I received and stored ${file.originalName} in your local file store. Ask me about it in this private chat whenever you need. Text analysis supports TXT, Markdown, CSV, or JSON up to 64 KiB; file content is sent to your configured model provider only when you ask for analysis. Stored files are automatically deleted after 30 days; you can delete them sooner from the local File manifest.`, undefined, "file-received");
    res.status(202).json({ accepted: true, fileId: file.id, originalName: file.originalName, mimeType: file.mimeType, byteSize: file.byteSize });
  }));

  app.post("/api/worker/v1/events", workerAuth, router(async (req, res) => {
    const input = eventSchema.safeParse(parsePayload(req.body));
    if (!input.success) return void jsonError(res, 400, "INVALID_EVENT", "Worker event is invalid.");
    const userId = await ownerId();
    await addWorkerEvent(userId, input.data);
    res.json({ ok: true });
  }));

  app.post("/api/worker/v1/file-rejections", workerAuth, router(async (req, res) => {
    const input = fileRejectionSchema.safeParse(parsePayload(req.body));
    if (!input.success) return void jsonError(res, 400, "INVALID_FILE_REJECTION", "File rejection event is invalid.");
    const userId = await ownerId();
    const worker = await getWorkerForUser(userId, input.data.workerId);
    if (!worker) return void jsonError(res, 404, "WORKER_NOT_FOUND", "Telegram worker is not registered.");
    const authorization = await getTelegramSenderAuthorization(userId, input.data.senderId, input.data.senderUsername);
    if (!authorization) return void res.status(202).json({ accepted: false, ignored: true });
    if (authorization.kind === "subadmin" && authorization.permission === "chat_only") {
      return void res.status(202).json({ accepted: false, ignored: true });
    }
    const messages = {
      unsupported_type: "Rejected Telegram file: unsupported file type.",
      size_limit: "Rejected Telegram file: file size is outside the allowed limit.",
      invalid_content: "Rejected Telegram file: content or structure failed validation.",
      private_chat_required: "Rejected Telegram file: file intake is private-chat-only.",
      server_rejected: "Rejected Telegram file: server validation failed.",
    } as const;
    await addTelegramLog(userId, {
      direction: "system",
      messagePreview: messages[input.data.reason],
      status: `file-rejected-${input.data.reason}`,
    });
    res.status(202).json({ accepted: true });
  }));

  app.post("/api/worker/v1/inbound", workerAuth, router(async (req, res) => {
    const input = inboundSchema.safeParse(parsePayload(req.body));
    if (!input.success) return void jsonError(res, 400, "INVALID_INBOUND", "Inbound Telegram message is invalid.");
    const userId = await ownerId();
    const isPrivate = input.data.isPrivate ?? input.data.chatId === input.data.senderId;
    const isGroup = input.data.isGroup ?? !isPrivate;
    const groupListeningState = isGroup && input.data.source !== "timer" ? getGroupListeningState(userId, input.data.chatId) : null;
    let activeGroupListeningParticipant = false;
    const pendingDurationReply = groupListeningState?.status === "pending" && parseGroupListeningDuration(input.data.text) !== null;
    if (isPrivate && input.data.chatId !== input.data.senderId) {
      await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "Telegram message ignored because private-chat identity binding failed.", status: "ignored-private-binding" });
      return void res.status(202).json({ accepted: false, ignored: true });
    }
    if (!isPrivate && !isGroup) {
      await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "Telegram message ignored because it was neither a valid private chat nor a valid group event.", status: "ignored-non-private" });
      return void res.status(202).json({ accepted: false, ignored: true });
    }
    if (isGroup && input.data.source !== "timer" && input.data.isAddressed !== true) {
      activeGroupListeningParticipant = groupListeningState?.status === "active" && (groupListeningState.activeUntil ?? 0) > Date.now();
      const pendingRequester = groupListeningState?.status === "pending" && groupListeningState.requestedBy === input.data.senderId;
      if (!activeGroupListeningParticipant && !pendingRequester && !pendingDurationReply) {
        await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "Telegram group message ignored because mention or reply-to-Ryze addressing was not detected.", status: "ignored-not-addressed" });
        return void res.status(202).json({ accepted: false, ignored: true });
      }
    }
    let authorization = await getTelegramSenderAuthorization(userId, input.data.senderId, input.data.senderUsername);
    const temporarilyAuthorized = !isGroup && authorization ? false : (!isGroup ? await authorizeTelegramSender(userId, input.data.senderId, input.data.text) : false);
    if (!authorization && !temporarilyAuthorized) authorization = await getTelegramSenderAuthorization(userId, input.data.senderId, input.data.senderUsername);
    const suppliedRecoveryCode = !isGroup && authorization ? await isTelegramAuthorizationCode(userId, input.data.text) : false;
    await addTelegramLog(userId, {
      direction: "incoming",
      telegramUserId: input.data.senderId,
      chatId: input.data.chatId,
      messagePreview: temporarilyAuthorized || suppliedRecoveryCode ? "[recovery code redacted]" : input.data.text,
      status: temporarilyAuthorized ? "temporary-authorized" : "received",
    });
    if (temporarilyAuthorized) return void res.status(202).json({ accepted: true, temporaryAuthorized: true, replySent: false });
    if (isGroup && await isTelegramAuthorizationCode(userId, input.data.text)) {
      const queued = await queueTextReply(userId, { ...input.data, isGroup, displayName: authorization?.kind === "subadmin" ? authorization.displayName : undefined }, "Ryze: recovery codes are never accepted or processed in Telegram groups. Continue in the authorized private chat.", undefined, "group-recovery-code-denied");
      return void res.status(202).json({ accepted: true, replyQueued: queued, denied: "group-recovery-code" });
    }
    if (suppliedRecoveryCode && authorization) {
      const displayName = authorization.kind === "subadmin" ? authorization.displayName : undefined;
      const queued = await queueTextReply(userId, { ...input.data, displayName }, authorization.kind === "subadmin"
        ? "Ryze: Owner recovery codes are not accepted as sub-admin messages and were not sent to the assistant."
        : "Ryze: This message matched a recovery code and was not sent to the assistant.", undefined, "recovery-code-not-forwarded");
      return void res.status(202).json({ accepted: true, replyQueued: queued, recoveryCode: "not-forwarded" });
    }
    if (!authorization && (activeGroupListeningParticipant || pendingDurationReply)) {
      // Ordinary group conversation is allowed during the owner-started window.
      // It is deliberately represented as an owner-scoped group session; private
      // capabilities remain blocked by the existing group-only guards below.
      authorization = { kind: "owner", telegramUserId: input.data.senderId, displayName: "", permission: "owner" };
    }
    if (!authorization) {
      await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "Message ignored because sender is not authorized.", status: "ignored-unauthorized" });
      return void res.status(202).json({ accepted: false, ignored: true, replySent: false });
    }
    if (activeGroupListeningParticipant && /(^|\s)\//.test(input.data.text.trim()) && !/\/timer\b/i.test(input.data.text)) {
      const queued = await queueTextReply(userId, { ...input.data, isGroup }, "Ryze: Active group listening accepts normal conversation only. Mention @Ryze to request a new group action.", undefined, "group-listening-command-denied");
      return void res.status(202).json({ accepted: true, replyQueued: queued, denied: "group-listening-command" });
    }
    if (isGroup && input.data.source !== "timer") {
      const current = getGroupListeningState(userId, input.data.chatId);
      if (current?.status === "pending" && !input.data.fileId && !/\/timer\b/i.test(input.data.text)
        && (current.requestedBy === input.data.senderId || parseGroupListeningDuration(input.data.text) !== null)) {
        const minutes = parseGroupListeningDuration(input.data.text);
        if (minutes === null) {
          const queued = await queueTextReply(userId, { ...input.data, isGroup }, `Ryze: ${GROUP_LISTENING_PROMPT}`, undefined, "group-listening-duration-invalid");
          return void res.status(202).json({ accepted: true, replyQueued: queued, listening: "pending" });
        }
        activateGroupListening(userId, input.data.chatId, minutes);
        const queued = await queueTextReply(userId, { ...input.data, isGroup }, `Ryze: I will listen and respond to this group for ${minutes} minute${minutes === 1 ? "" : "s"}.`, undefined, "group-listening-activated");
        return void res.status(202).json({ accepted: true, replyQueued: queued, listening: "active", durationMinutes: minutes });
      }
      if ((authorization.kind === "owner" || authorization.kind === "subadmin") && input.data.isAddressed === true && (!current || current.status === "expired")) {
        beginGroupListening(userId, input.data.chatId, input.data.senderId, input.data.workerId, input.data.senderId, input.data.messageId);
        const queued = await queueTextReply(userId, { ...input.data, isGroup }, `Ryze: ${GROUP_LISTENING_PROMPT}`, undefined, "group-listening-prompt");
        if (authorization.kind === "owner") {
          const activationSession = await ensureTelegramGroupSession(userId, input.data.chatId);
          const activationTask = await createTask(userId, activationSession.id, input.data.text, "group_listening_activation");
          await updateTask(userId, activationTask.id, { status: "COMPLETED", summary: "Group listening activation is pending a duration choice.", completedSteps: 1, totalSteps: 1, completedAt: new Date() });
          return void res.status(202).json({ accepted: true, replyQueued: queued, listening: "pending", taskId: activationTask.id });
        }
      }
    }
    const replyInput = { ...input.data, isGroup, displayName: authorization.kind === "subadmin" ? authorization.displayName : undefined };
    if (authorization.kind === "owner" && !isGroup && input.data.source !== "timer" && isConsultationTelegramCommand(input.data.text)) {
      try {
        const store = await createSQLiteConsultationStore();
        const response = await handleConsultationTelegramCommand({
          userId, ownerScope: `owner:${userId}`, text: input.data.text, store,
          onStart: async command => {
            const idempotencyKey = `telegram-consult:${input.data.workerId}:${input.data.chatId}:${input.data.messageId}`;
            const existing = store.getByIdempotencyKey(userId, idempotencyKey);
            if (existing) return `Consultation ${existing.contract.consultationId} already exists for this Telegram start request (${existing.status}); no duplicate provider request was started.`;
            const session = await ensureSession(userId);
            const task = await createTask(userId, session.id, input.data.text, "external_consultation");
            const started = await startGovernedExternalConsultation({
              ownerId: userId, ownerScope: `owner:${userId}`, parentTaskId: task.id, goal: command.goal, consultantId: command.consultantId,
              idempotencyKey,
              delivery: { workerId: input.data.workerId, chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId },
              store,
              queueReply: (delivery, text, taskId, purpose) => queueTextReply(userId, delivery, text, taskId, purpose),
            });
            await addTaskLog(userId, task.id, "ryze", "info", `External consultation ${started.consultationId} was persisted and dispatched under the immutable adviser-only contract.`);
            return `Consultation ${started.consultationId} was accepted and dispatched. I will deliver the independently verified result in this private chat; uncertain provider submissions will not be replayed.`;
          },
          onCancel: consultationId => requestConsultationCancellation(consultationId),
        });
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${response}`, undefined, "consultation-command");
        return void res.status(202).json({ accepted: true, replyQueued: queued, consultation: "handled" });
      } catch (error) {
        const message = error instanceof Error ? error.message : "The consultation command was rejected safely.";
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, undefined, "consultation-command-rejected");
        return void res.status(202).json({ accepted: true, replyQueued: queued, consultation: "rejected" });
      }
    }
    if (authorization.kind === "owner" && !isGroup && input.data.source !== "timer" && /^\/specialists(?:@\w+)?\s+/i.test(input.data.text)) {
      let specialistParentTaskId: string | null = null;
      try {
        const command = parseTwoSpecialistCommand(input.data.text);
        if (!command) throw new Error("Use /specialists run <bounded goal> --path <relative file>.");
        if (command.action === "cancel") {
          const requested = await requestParentSpecialistCancellation(userId, command.taskId);
          const controller = activeSpecialistControllers.get(command.taskId);
          controller?.abort();
          const message = requested.length || controller ? `Cancellation requested for specialist parent task ${command.taskId}. Running child processes were signalled and no correction round will be launched.` : `No cancellable specialist workflow was found for parent task ${command.taskId}.`;
          const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, command.taskId, "specialist-workflow-cancel");
          return void res.status(202).json({ taskId: command.taskId, accepted: true, replyQueued: queued, specialistWorkflow: requested.length || controller ? "cancellation_requested" : "not_found" });
        }
        const session = await ensureSession(userId);
        const task = await createTask(userId, session.id, input.data.text, "specialist_workflow");
        specialistParentTaskId = task.id;
        const approvedSourceSnapshot = inspectConfiguredApprovedGitSnapshot({ snapshotId: `telegram_${task.id}` });
        await addTaskLog(userId, task.id, "system", "info", "Owner requested a two-specialist workflow; researcher and implementer delivery remain bound to this private Telegram chat.");
        const controller = new AbortController();
        activeSpecialistControllers.set(task.id, controller);
        let outcome: Awaited<ReturnType<typeof runTwoSpecialistOwnerTask>>;
        try {
          outcome = await runTwoSpecialistOwnerTask({
            ownerId: userId,
            ownerScope: `owner:${userId}`,
            parentTaskId: task.id,
            channel: "telegram",
            deliveryTarget: `telegram:${input.data.chatId}`,
            workspaceResearchId: `workspace_research_${task.id}`,
            workspaceImplementerId: `workspace_implementer_${task.id}`,
            allowedPaths: command.paths,
            approvedSourceSnapshot,
            sourceSnapshot: approvedSourceSnapshot.manifestSha256,
            verificationCommand: { executable: process.platform === "win32" ? "npm.cmd" : "npm", args: ["run", "check"] },
            researchGoal: `Inspect the bounded implementation context for: ${command.goal}`,
            implementationGoal: command.goal,
            signal: controller.signal,
          });
        } finally {
          activeSpecialistControllers.delete(task.id);
        }
        const summary = outcome.status === "completed"
          ? `Ryze independently verified the researcher and implementer results against the owner criteria under parent task ${task.id}. Consolidated evidence digest: ${outcome.consolidationDigest}.`
          : `The specialist workflow is blocked under parent task ${task.id}; no unverified implementation was accepted. Evidence digest: ${outcome.consolidationDigest}.`;
        const failureReason = outcome.status === "blocked"
          ? (outcome.failureReason ?? outcome.implementer?.summary ?? outcome.researcher.summary)
              .replace(/(token|api[_-]?key|password|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
              .replace(/[\r\n\t]+/g, " ").slice(0, 500)
          : undefined;
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "specialist-workflow-result");
        return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, specialistWorkflow: outcome.status, ...(failureReason ? { failureReason } : {}) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "The specialist workflow was rejected safely.";
        let replyTaskId: string | undefined;
        let disposition: "rejected" | "blocked" = "rejected";
        if (specialistParentTaskId) {
          const parent = await getTask(userId, specialistParentTaskId);
          if (parent && parent.lifecycleState !== "COMPLETED" && parent.lifecycleState !== "CANCELLED") {
            if (parent.lifecycleState !== "BLOCKED") {
              await updateTask(userId, specialistParentTaskId, {
                status: "FAILED",
                lifecycleState: "BLOCKED",
                summary: "The specialist workflow could not pass its preflight or execution gate.",
                stopReason: message.slice(0, 1000),
                nextAction: "Resolve the recorded preflight or specialist failure, then submit a new owner-private specialist request.",
                completedAt: new Date(),
                taskCompletedAt: new Date(),
              });
            }
            await addTaskLog(userId, specialistParentTaskId, "system", "error", `Specialist workflow stopped safely: ${message.slice(0, 1000)}`);
            replyTaskId = specialistParentTaskId;
            disposition = "blocked";
          } else if (parent) {
            // Do not turn an already completed/cancelled workflow into a failure
            // because a later notification or reply step threw.
            replyTaskId = specialistParentTaskId;
            disposition = parent.lifecycleState === "COMPLETED" ? "blocked" : "rejected";
          }
        }
        const safeFailureReason = message
          .replace(/(token|api[_-]?key|password|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
          .replace(/[\r\n\t]+/g, " ")
          .slice(0, 500);
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${safeFailureReason}`, replyTaskId, disposition === "blocked" ? "specialist-workflow-blocked" : "specialist-workflow-rejected");
        return void res.status(202).json({ ...(replyTaskId ? { taskId: replyTaskId } : {}), accepted: true, replyQueued: queued, specialistWorkflow: disposition, failureReason: safeFailureReason });
      }
    }
    if (authorization.kind === "owner" && !isGroup && input.data.source !== "timer" && /^\/account(?:@\w+)?(?:\s|$)/i.test(input.data.text)) {
      try {
        const { handleAccountTelegramCommand } = await import("./governedAccountTelegram");
        const result = await handleAccountTelegramCommand({ userId, ownerScope: `owner:${userId}`, text: input.data.text });
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${result.reply}`, undefined, `account-${result.status}`);
        return void res.status(202).json({ taskId: null, accepted: true, replyQueued: queued, account: result.status });
      } catch (error) {
        const message = error instanceof Error ? error.message : "The account command was rejected.";
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, undefined, "account-rejected");
        return void res.status(202).json({ accepted: true, replyQueued: queued, account: "rejected" });
      }
    }
    if (authorization.kind === "owner" && !isGroup && input.data.source !== "timer" && /^\/skills(?:@\w+)?\s+executable(?:\s|$)/i.test(input.data.text)) {
      try {
        const result = await handleExecutableSkillTelegramCommand({ userId, ownerScope: `owner:${userId}`, text: input.data.text, verifyApproval: verifyAndConsumeExecutableSkillApproval });
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${result.reply}`, undefined, `executable-skill-${result.status}`);
        return void res.status(202).json({ taskId: null, accepted: true, replyQueued: queued, executableSkill: result.status });
      } catch (error) {
        const message = error instanceof Error ? error.message : "The executable skill command was rejected.";
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, undefined, "executable-skill-rejected");
        return void res.status(202).json({ accepted: true, replyQueued: queued, executableSkill: "rejected" });
      }
    }
    if (authorization.kind === "owner" && !isGroup && input.data.source !== "timer" && /^\/governed-opencode(?:@\w+)?\s+/i.test(input.data.text)) {
      try {
        const governed = await handleGovernedTelegramCommand({ userId, workerId: input.data.workerId, chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId, text: input.data.text });
        return void res.status(202).json(governed ?? { accepted: false, ignored: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : "The governed OpenCode request was rejected.";
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, undefined, "governed-opencode-rejected");
        return void res.status(202).json({ accepted: true, replyQueued: queued, governed: "rejected" });
      }
    }
    const timerInputText = isGroup ? input.data.text.replace(/^@\w+\s+/, "") : input.data.text;
    const timerScheduleSender: Record<string, string> = input.data.senderUsername ? { senderUsername: input.data.senderUsername } : {};
    if (isGroup && (input.data.fileId || /\b(?:file|document|attachment|upload|send me the latest)\b/i.test(input.data.text))) {
      const queued = await queueTextReply(userId, replyInput, "Ryze: Group file handling is disabled. Please continue this file request in the authorized private chat.", undefined, "group-file-private-only");
      return void res.status(202).json({ accepted: true, replyQueued: queued, denied: "group-file-private-only" });
    }
    if (isGroup && (isSkillCatalogTelegramCommand(input.data.text) || requestsMemorySummary(input.data.text) || /\b(?:remember|memorize|keep in mind|forget)\b/i.test(input.data.text) || requestsGeneratedSummaryFile(input.data.text) || requestsArtifactConversion(input.data.text) || requestsLatestFile(input.data.text))) {
      const queued = await queueTextReply(userId, replyInput, "Ryze: This capability is private-chat-only. Please continue in the authorized private chat.", undefined, "group-private-only");
      return void res.status(202).json({ accepted: true, replyQueued: queued, denied: "group-private-only" });
    }
    if (input.data.source === "timer") {
      const hasGeneration = input.data.timerSubadminId !== undefined && input.data.timerSubadminVersion !== undefined;
      if (!input.data.timerId || !input.data.timerTaskId || !input.data.timerIdempotencyKey || (input.data.timerSubadminId !== undefined) !== (input.data.timerSubadminVersion !== undefined)
        || (authorization.kind === "subadmin" && (!hasGeneration || authorization.subadminId !== input.data.timerSubadminId || authorization.version !== input.data.timerSubadminVersion || authorization.permission === "chat_only"))
        || (authorization.kind === "owner" && hasGeneration)) {
        await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "Timer delivery denied because the authorization generation is missing, stale, or lacks the timer role.", status: "denied-stale-timer" });
        return void res.status(202).json({ accepted: false, ignored: true });
      }
    } else if (input.data.timerId || input.data.timerSubadminId !== undefined || input.data.timerSubadminVersion !== undefined) {
      return void jsonError(res, 400, "INVALID_INBOUND", "Timer metadata is valid only for timer-originated requests.");
    }

    const eventKey = replyKeyFor(input.data.workerId, input.data.chatId, input.data.messageId, "inbound");
    if (await hasTelegramReplyRecord(userId, eventKey)) return void res.status(202).json({ accepted: true, duplicate: true, replyQueued: false });
    await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: isGroup ? "Authorized mentioned-group request accepted for bounded processing." : "Authorized private-chat request accepted for bounded processing.", status: `queued:${eventKey}` });

    if (input.data.source !== "timer" && isSkillCatalogTelegramCommand(input.data.text)) {
      if (authorization.kind !== "owner") {
        const queued = await queueTextReply(userId, replyInput, "Ryze: Catalog and skill-tree management commands are restricted to the permanent owner.", undefined, "skill-catalog-denied");
        return void res.status(202).json({ accepted: true, replyQueued: queued, command: "denied-owner-only" });
      }
      try {
        const response = await handleOwnerSkillCatalogTelegramCommand(userId, input.data.text);
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${response}`, undefined, "skill-catalog-command");
        return void res.status(202).json({ accepted: true, replyQueued: queued, command: "skill-catalog" });
      } catch {
        const queued = await queueTextReply(userId, replyInput, "Ryze: The skill command was not completed. The owner-scoped SQLite state was left unchanged where validation failed.", undefined, "skill-catalog-error");
        return void res.status(202).json({ accepted: true, replyQueued: queued, command: "failed-safe" });
      }
    }

    const activeContinuation = await getActiveOwnerContinuation(userId, input.data.chatId, input.data.senderId);
    if (isGroup && isOwnerResumeSignal(input.data.text)) {
      const queued = await queueTextReply(userId, replyInput, "Ryze: continuation and browser-verification resume controls are private-chat-only. Please continue in the authorized private chat.", undefined, "group-private-only-continuation");
      return void res.status(202).json({ accepted: true, replyQueued: queued, denied: "group-private-only" });
    }
    if (authorization.kind === "owner" && activeContinuation && isOwnerResumeSignal(input.data.text)) {
      const resumed = await resumeOwnerContinuation(userId, activeContinuation.id);
      if (!resumed) return void res.status(202).json({ accepted: true, duplicate: true, continuation: "already-resumed" });
      await updateTask(userId, activeContinuation.taskId, { status: "IN_PROGRESS", summary: `Owner resume confirmation received. Resuming from checkpoint ${activeContinuation.checkpoint}.` });
      await addTaskLog(userId, activeContinuation.taskId, "system", "success", "Owner resume confirmation accepted from the same authorized private chat. No credential, CAPTCHA answer, or verification code was stored.");
      const summary = `Owner verification confirmation received. Ryze resumed the authorized workflow from checkpoint ${activeContinuation.checkpoint}. The next bounded browser/GitHub step is now eligible to continue; credentials and verification answers remain outside Ryze chat and memory.`;
      const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, activeContinuation.taskId, "continuation-resumed");
      return void res.status(202).json({ taskId: activeContinuation.taskId, accepted: true, continuation: "resumed", replyQueued: queued });
    }

    if (authorization.kind === "subadmin") {
      const timerCommand = input.data.source === "timer" ? null : parseExplicitTimerCommand(timerInputText);
      if (/^\/timer(?:@\w+)?(?:\s|$)/i.test(timerInputText.trim())) {
        if (authorization.permission === "chat_only") {
          await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "Timer command denied by Chat only role.", status: "denied-role-timer" });
          const queued = await queueTextReply(userId, replyInput, "Ryze: Timer features are not enabled for your role.", undefined, "role-denied-timer");
          return void res.status(202).json({ accepted: true, replyQueued: queued, timer: "denied" });
        }
        if (!timerCommand) {
          const queued = await queueTextReply(userId, replyInput, "Ryze: Use `/timer in 10s | follow-up text`, `/timer at 5:30pm | follow-up text`, `/timer list`, or `/timer cancel TIMER_ID`.", undefined, "timer-help");
          return void res.status(202).json({ accepted: true, replyQueued: queued, timer: "invalid-command" });
        }
        const identity = { chatId: input.data.chatId, senderId: input.data.senderId, isGroup };
        const managed = managedTimerIdentity(input.data.workerId, input.data.chatId, input.data.messageId);
        const generation = { timerSubadminId: authorization.subadminId!, timerSubadminVersion: authorization.version! };
        const timerResponse = timerCommand.action === "schedule"
          ? await requestLocalTimerApi("schedule", { ...identity, ...timerScheduleSender, workerId: input.data.workerId, ...managed, ...timerCommand.when, prompt: timerCommand.prompt, ...generation })
          : timerCommand.action === "list"
            ? await requestLocalTimerApi("list", { ...identity, ...generation })
            : await requestLocalTimerApi("cancel", { ...identity, timerId: timerCommand.timerId, ...generation });
        let message = "The local timer service is unavailable; no timer change was made.";
        if (timerResponse.ok && timerCommand.action === "schedule") {
          message = `Timer ${String(timerResponse.data.timerId ?? "")} is scheduled for ${String(timerResponse.data.dueLocal ?? "the requested time")}. Ryze acceptance does not confirm Telegram delivery.`;
        } else if (timerResponse.ok && timerCommand.action === "list") {
          const timers = Array.isArray(timerResponse.data.timers) ? timerResponse.data.timers.slice(0, 10) : [];
          message = timers.length ? timers.map((timer) => {
            const row = timer as Record<string, unknown>;
            return `${String(row.timerId)} — ${String(row.dueLocal)} (${String(row.state)})`;
          }).join("\n") : "You have no saved timers.";
        } else if (timerResponse.ok && timerCommand.action === "cancel") {
          message = timerResponse.data.cancelled === true ? "Timer cancelled." : "That timer was not found or is no longer cancellable.";
        }
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, undefined, `timer-${timerCommand.action}`);
        return void res.status(202).json({ accepted: true, replyQueued: queued, timer: timerCommand.action });
      }
      if (authorization.permission === "operations" && /^\/(?:status|health)(?:@\w+)?$/i.test(input.data.text.trim())) {
        const worker = await getWorkerForUser(userId, input.data.workerId);
        const status = worker ? `${worker.status}; heartbeat ${worker.lastHeartbeatAt ? worker.lastHeartbeatAt.toISOString() : "not recorded"}` : "not registered";
        const queued = await queueTextReply(userId, replyInput, `Ryze: Local Telegram worker status: ${status}. This is a read-only summary; service controls and settings are owner-only.`, undefined, "operations-status");
        return void res.status(202).json({ accepted: true, replyQueued: queued, status: worker?.status ?? "not_registered" });
      }
    }

    if (authorization.kind === "owner" && input.data.source !== "timer") {
      const naturalTimer = parseNaturalLanguageTimer(timerInputText);
      if (naturalTimer) {
        const identity = { chatId: input.data.chatId, senderId: input.data.senderId, isGroup };
        const managed = managedTimerIdentity(input.data.workerId, input.data.chatId, input.data.messageId);
        const timerResponse = await requestLocalTimerApi("schedule", { ...identity, ...timerScheduleSender, workerId: input.data.workerId, ...managed, ...naturalTimer.when, prompt: naturalTimer.prompt });
        const message = timerResponse.ok
          ? `Timer ${String(timerResponse.data.timerId ?? "")} is scheduled for ${String(timerResponse.data.dueLocal ?? "the requested time")}.`
          : "The local timer service is unavailable; no timer change was made.";
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, undefined, "timer-schedule-natural");
        return void res.status(202).json({ accepted: true, replyQueued: queued, timer: "schedule" });
      }
      if (hasNaturalLanguageTimerIntent(timerInputText)) {
        const queued = await queueTextReply(userId, replyInput, "Ryze: I recognized a reminder request, but could not safely parse it. Try `remind me in 10 minutes to follow up`, `remind me to follow up in 10 minutes`, or `follow up after 10 minutes`.", undefined, "timer-clarification");
        return void res.status(202).json({ accepted: true, replyQueued: queued, timer: "clarification" });
      }
    }

    if (authorization.kind === "owner" && input.data.source !== "timer" && /^\/timer(?:@\w+)?(?:\s|$)/i.test(timerInputText.trim())) {
      const timerCommand = parseExplicitTimerCommand(timerInputText);
      if (!timerCommand) {
        const queued = await queueTextReply(userId, replyInput, "Ryze: Use `/timer in 10s | follow-up text`, `/timer at 5:30pm | follow-up text`, `/timer list`, or `/timer cancel TIMER_ID`.", undefined, "timer-help");
        return void res.status(202).json({ accepted: true, replyQueued: queued, timer: "invalid-command" });
      }
      const identity = { chatId: input.data.chatId, senderId: input.data.senderId, isGroup };
      const managed = managedTimerIdentity(input.data.workerId, input.data.chatId, input.data.messageId);
      const timerResponse = timerCommand.action === "schedule"
        ? await requestLocalTimerApi("schedule", { ...identity, ...timerScheduleSender, workerId: input.data.workerId, ...managed, ...timerCommand.when, prompt: timerCommand.prompt })
        : timerCommand.action === "list"
          ? await requestLocalTimerApi("list", identity)
          : await requestLocalTimerApi("cancel", { ...identity, timerId: timerCommand.timerId });
      let message = "The local timer service is unavailable; no timer change was made.";
      if (timerResponse.ok && timerCommand.action === "schedule") {
        message = `Timer ${String(timerResponse.data.timerId ?? "")} is scheduled for ${String(timerResponse.data.dueLocal ?? "the requested time")}. Ryze acceptance does not confirm Telegram delivery.`;
      } else if (timerResponse.ok && timerCommand.action === "list") {
        const timers = Array.isArray(timerResponse.data.timers) ? timerResponse.data.timers.slice(0, 10) : [];
        message = timers.length ? timers.map((timer) => {
          const row = timer as Record<string, unknown>;
          return `${String(row.timerId)} — ${String(row.dueLocal)} (${String(row.state)})`;
        }).join("\n") : "You have no saved timers.";
      } else if (timerResponse.ok && timerCommand.action === "cancel") {
        message = timerResponse.data.cancelled === true ? "Timer cancelled." : "That timer was not found or is no longer cancellable.";
      }
      const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, undefined, `timer-${timerCommand.action}`);
      return void res.status(202).json({ accepted: true, replyQueued: queued, timer: timerCommand.action });
    }

    const wantsGeneratedSummaryFile = requestsGeneratedSummaryFile(input.data.text);
    const tempTextFileRequest = parseTempTextFileRequest(input.data.text);
    const tempTextFileParseFailed = !tempTextFileRequest && isTempTextFileRequestCandidate(input.data.text);
    const wantsMemorySummary = authorization.kind === "owner" && wantsGeneratedSummaryFile && requestsMemorySummary(input.data.text);
    const wantsArtifactConversion = requestsArtifactConversion(input.data.text);
    const wantsConversationSummary = wantsGeneratedSummaryFile && requestsConversationSummary(input.data.text);
    const wantsUploadedFileSummary = wantsGeneratedSummaryFile && !wantsConversationSummary && !wantsMemorySummary;
    const requestFile = !tempTextFileRequest && !tempTextFileParseFailed && (((requestsFileContent(input.data.text) || wantsUploadedFileSummary) && !wantsConversationSummary && !wantsMemorySummary && !wantsArtifactConversion) || Boolean(input.data.fileId));
    const subadmin = authorization.kind === "subadmin" ? authorization : null;
    const session = isGroup
      ? await ensureTelegramGroupSession(userId, input.data.chatId)
      : subadmin ? await ensureTelegramSubadminSession(userId, subadmin) : await ensureTelegramPrivateSession(userId, input.data.chatId);
    if (subadmin && (requestsMemorySummary(input.data.text)
      || /\b(?:remember|memorize|keep in mind|forget)\b/i.test(input.data.text)
      || /\b(?:owner|my)\s+(?:memory|settings|account|corrections?)\b/i.test(input.data.text))) {
      await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "Sub-admin request denied because owner-private memory or owner teaching is unavailable.", status: "denied-owner-context" });
      const queued = await queueTextReply(userId, replyInput, "Ryze: owner-private memory and teaching are not available to sub-admin accounts.", undefined, "owner-context-denied");
      return void res.status(202).json({ accepted: true, replyQueued: queued, denied: "owner-context" });
    }
    if (subadmin?.permission === "chat_only" && (input.data.fileId || requestFile || wantsGeneratedSummaryFile || wantsArtifactConversion || requestsLatestFile(input.data.text))) {
      await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "File feature denied by Chat only role.", status: "denied-chat-only-file" });
      const queued = await queueTextReply(userId, replyInput, "Ryze: file features are not enabled for your role.", undefined, "role-denied-file");
      return void res.status(202).json({ accepted: true, replyQueued: queued, fileAnalyzed: false, denied: "role" });
    }
    const teaching = authorization.kind === "owner" && !activeGroupListeningParticipant ? await handleConversationalTeaching(userId, session.id, input.data.text) : { handled: false as const };
    if (teaching.handled) {
      const teachingTask = await createTask(userId, session.id, input.data.text, "owner_correction");
      await updateTask(userId, teachingTask.id, {
        status: "COMPLETED",
        summary: teaching.summary,
        completedSteps: 1,
        completedAt: new Date(),
      });
      await addTaskLog(userId, teachingTask.id, "ryze", teaching.kind === "saved" || teaching.kind === "approved" ? "success" : "warning", teaching.summary);
      const queued = await queueTextReply(userId, replyInput, `Ryze: ${teaching.summary}`, teachingTask.id, `owner-correction:${teaching.kind}`);
      return void res.status(202).json({ taskId: teachingTask.id, accepted: true, replyQueued: queued, teaching: teaching.kind });
    }
    let fileContext: { fileId: string; originalName: string; mimeType: string; content: string; contentHash: string } | undefined;
    let fileContextError: string | undefined;
    if (requestFile) {
      const loaded = await loadTextFileContext(userId, input.data.chatId, input.data.senderId, input.data.fileId);
      if ("fileContext" in loaded && loaded.fileContext) fileContext = loaded.fileContext;
      else if ("error" in loaded) fileContextError = loaded.error;
    }

    let conversationContext: { originalName: string; mimeType: string; content: string } | undefined;
    if (wantsConversationSummary && !fileContext) {
      const logs = await listTelegramConversationLogs(userId, input.data.chatId);
      const content = formatTelegramConversationContext(logs);
      if (content.trim()) conversationContext = { originalName: "telegram-conversation.txt", mimeType: "text/plain", content };
    }
    if (wantsMemorySummary && !fileContext) {
      const memoryContext = await buildRetrievalContext({ ownerId: userId, limit: 12 }, activeMemoryProvider);
      conversationContext = {
        originalName: "ryze-owner-memory-context.json",
        mimeType: "application/json",
        content: JSON.stringify(memoryContext, null, 2),
      };
    }
    const conversionSource = wantsArtifactConversion
      ? await getLatestGeneratedTelegramFile(userId, input.data.chatId, input.data.senderId)
      : null;
    // A parsed bounded temp-text-file contract always wins over generic file/summary context (defense in depth:
    // it must never fall through to safe_analysis, latest-file, or note generation).
    const action = tempTextFileRequest
      ? "create_temp_text_file"
      : fileContext || wantsGeneratedSummaryFile || requestFile || input.data.fileId ? "safe_analysis"
        : isSimpleTelegramGreeting(input.data.text) ? "simple_greeting" : requestsNewTextFile(input.data.text) ? "safe_analysis" : determineDemoAction(input.data.text);
    if (action === "create_temp_text_file") {
      // A redelivered Telegram message never creates a second task, file, or send_file command.
      const already = await getTelegramFileByOrigin(userId, input.data.chatId, input.data.messageId);
      if (already?.taskId && already.originalName.endsWith(".txt") && already.source === "generated") {
        await addTelegramLog(userId, { direction: "system", chatId: input.data.chatId, messagePreview: "Duplicate temp-text-file smoke-test delivery ignored; the existing task and file are unchanged.", status: `duplicate-inbound:${input.data.messageId}` });
        return void res.status(202).json({ taskId: already.taskId, accepted: true, duplicate: true, replyQueued: false, fileQueued: false });
      }
    }
    const task = await createTask(userId, session.id, input.data.text, action);
    await addTaskLog(userId, task.id, "system", "info", isGroup ? "Task accepted from an authorized Telegram group; context is isolated to this chat and reply destination is bound to it." : "Task accepted from an authorized private Telegram chat; reply destination is bound to that chat.");

    if (action === "simple_greeting") {
      const summary = simpleTelegramGreetingReply(input.data.text);
      const completedAt = new Date();
      await addTaskLog(userId, task.id, "system", "info", "Standalone Telegram greeting handled locally; no OpenCode/provider request or tool invocation occurred.");
      await addTaskLog(userId, task.id, "ryze", "success", summary);
      await updateTask(userId, task.id, {
        status: "COMPLETED",
        lifecycleState: "COMPLETED",
        executionEvidence: JSON.stringify({ kind: "response", source: "ryze-telegram-greeting", verified: true, summary, toolCalls: 0, tools: [], recordedAt: completedAt.toISOString() }),
        summary,
        completedSteps: 1,
        totalSteps: 1,
        responseCompletedAt: completedAt,
        taskCompletedAt: completedAt,
        completedAt,
      });
      const replyQueued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "simple-telegram-greeting");
      return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued, fileQueued: false });
    }

    if (tempTextFileParseFailed) {
      const summary = "Ryze recognized a temporary text-file request but could not parse its target safely. No file was created, no existing file was changed, and no unrelated attachment was sent.";
      await updateTask(userId, task.id, { status: "FAILED", summary, completedAt: new Date() });
      await addTaskLog(userId, task.id, "system", "warning", `${summary} The request did not satisfy the bounded temp-text-file contract.`);
      const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "temp-file-contract-rejected");
      return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false, rejected: "temp-file-contract" });
    }

    if (wantsArtifactConversion) {
      if (!conversionSource) {
        const summary = "I could not find a recent generated Markdown artifact from this private chat to convert. Ask me to create the summary file first.";
        await updateTask(userId, task.id, { status: "FAILED", summary, completedAt: new Date() });
        await addTaskLog(userId, task.id, "system", "warning", summary);
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "artifact-conversion-unavailable");
        return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false });
      }
      try {
        const sourceBytes = await readFile(await getStoredFilePath(conversionSource.storageKey));
        if (!readableMimeTypes.has(conversionSource.mimeType)) throw new Error("The latest generated artifact is not a text document.");
        const sourceText = new TextDecoder("utf-8", { fatal: true }).decode(sourceBytes);
        const artifact = buildGeneratedPdfArtifact(conversionSource.originalName, sourceText);
        const stored = await storagePut(`ryze/${userId}/generated/${artifact.originalName}`, artifact.bytes, "application/pdf");
        validateGeneratedArtifact({ originalName: artifact.originalName, mimeType: "application/pdf", byteSize: artifact.bytes.length, storageKey: stored.key, source: "generated", category: "documents" });
        const file = await saveFileMetadata(userId, {
          taskId: task.id,
          storageKey: stored.key,
          originalName: artifact.originalName,
          mimeType: "application/pdf",
          byteSize: artifact.bytes.length,
          category: "documents",
          source: "generated",
          telegramOrigin: { chatId: input.data.chatId, senderId: input.data.senderId, messageId: `generated:${input.data.messageId}:${task.id}` },
          sourceFileId: conversionSource.id,
          sourceContentHash: crypto.createHash("sha256").update(sourceBytes).digest("hex"),
          generatorLabel: "local-markdown-to-pdf-v1",
        });
        const summary = `The PDF file ${artifact.originalName} was created from the latest Markdown artifact and queued for delivery to this private chat.`;
        await updateTask(userId, task.id, { status: "COMPLETED", summary, completedAt: new Date() });
        await addTaskLog(userId, task.id, "system", "success", "A PDF artifact was converted locally from the latest generated Markdown file and bound to the originating authorized private chat.");
        const textQueued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "artifact-conversion");
        const delivery = await queueTelegramFile(userId, input.data, file.id, task.id, "Here is the PDF version of the Markdown file you requested.");
        const fileQueued = delivery === "queued" || delivery === "existing";
        return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: textQueued, fileQueued });
      } catch (error) {
        const summary = "I found the generated artifact, but could not convert it to a valid PDF.";
        await updateTask(userId, task.id, { status: "FAILED", summary, completedAt: new Date() });
        await addTaskLog(userId, task.id, "system", "error", `${summary} (${error instanceof Error ? error.name : "unknown error"})`);
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "artifact-conversion-failed");
        return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false });
      }
    }

    if (!wantsGeneratedSummaryFile && !parseTempTextFileRequest(input.data.text) && requestsLatestFile(input.data.text)) {
      const requestedName = requestedFileName(input.data.text);
      const asksForPdf = /\bpdf\b|\.pdf\b/i.test(input.data.text);
      if (requestedName || asksForPdf) {
        const candidates = (await listFiles(userId)).filter(file =>
          file.telegramChatId === input.data.chatId
          && file.telegramSenderId === input.data.senderId
          && (requestedName
            ? file.originalName.toLocaleLowerCase() === requestedName
            : (file.mimeType === "application/pdf" || file.originalName.toLocaleLowerCase().endsWith(".pdf"))
              && (!requestsRecentlyCreatedFile(input.data.text) || file.source === "generated")),
        );
        if (candidates.length === 0) {
          const summary = asksForPdf
            ? "I could not find a matching PDF retained for this private chat, so I did not send safe-note.txt or another file. A path reported by an agent is not enough to attach it; save the PDF in Ryze's file store or upload it here, then ask me to send it."
            : "I could not find that exact file retained for this private chat, so I did not send a different file. Please upload it here or tell me the exact retained filename.";
          await updateTask(userId, task.id, { status: "FAILED", summary, completedAt: new Date() });
          await addTaskLog(userId, task.id, "system", "warning", summary);
          const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "file-send-target-unavailable");
          return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false });
        }
        if (candidates.length > 1) {
          const names = candidates.slice(0, 5).map(file => file.originalName).join(", ");
          const summary = `I found more than one matching file (${names}). Tell me the exact filename; I have not sent anything.`;
          await updateTask(userId, task.id, { status: "COMPLETED", summary, completedAt: new Date() });
          const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "file-send-target-ambiguous");
          return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false });
        }
        const target = candidates[0]!;
        const delivery = await queueTelegramFile(userId, { workerId: input.data.workerId, chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId }, target.id, task.id);
        if (delivery === "queued" || delivery === "existing") {
          await updateTask(userId, task.id, { status: "COMPLETED", summary: `The requested file ${target.originalName} is queued for this private chat.`, completedAt: new Date() });
          await addTaskLog(userId, task.id, "system", "success", `Exact same-chat file ${target.originalName} selected for delivery.`);
          return void res.status(202).json({ taskId: task.id, accepted: true, fileQueued: delivery === "queued", duplicate: delivery === "existing" });
        }
        const summary = `I found ${target.originalName}, but could not queue it for this private chat. No other file was sent.`;
        await updateTask(userId, task.id, { status: "FAILED", summary, completedAt: new Date() });
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "file-send-target-delivery-failed");
        return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false });
      }
      if (!requestsExplicitLatestFile(input.data.text)) {
        const summary = "Which file do you mean? Tell me its exact filename or say ‘send the latest file’. I have not sent anything.";
        await updateTask(userId, task.id, { status: "COMPLETED", summary, completedAt: new Date() });
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "file-send-target-clarification");
        return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false });
      }
      const latest = await getLatestTelegramFile(userId, input.data.chatId, input.data.senderId);
      if (latest) {
        await updateTask(userId, task.id, { status: "IN_PROGRESS" });
        const delivery = await queueTelegramFile(userId, { workerId: input.data.workerId, chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId }, latest.id, task.id);
        if (delivery === "queued" || delivery === "existing") {
          await addTaskLog(userId, task.id, "system", "success", "The requested file is queued only for its originating authorized private chat.");
          if (delivery === "existing") await updateTask(userId, task.id, { status: "COMPLETED", summary: "The requested file is already queued or was already delivered." });
          return void res.status(202).json({ taskId: task.id, accepted: true, fileQueued: delivery === "queued", duplicate: delivery === "existing" });
        }
      }
      const summary = latest ? "File delivery is paused or failed a same-chat integrity check." : "No file from this authorized private chat is available in the retained local file store.";
      await updateTask(userId, task.id, { status: "FAILED", summary, completedAt: new Date() });
      await addTaskLog(userId, task.id, "system", "warning", summary);
      const queued = await queueTextReply(userId, replyInput, `Ryze: ${summary}`, task.id, "file-send-unavailable");
      return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false });
    }

    if (fileContextError && !conversationContext) {
      await updateTask(userId, task.id, { status: "FAILED", summary: fileContextError, completedAt: new Date() });
      await addTaskLog(userId, task.id, "system", "warning", fileContextError);
      const queued = await queueTextReply(userId, replyInput, `Ryze: ${fileContextError}`, task.id, "file-analysis-unavailable");
      return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileAnalyzed: false });
    }

    if (action === "create_image") {
      const result = await runSafeDemo(userId, { ...task, action, telegramOrigin: { chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId } });
      const queued = await queueTextReply(userId, replyInput, `Ryze: ${result.summary}`, task.id, "governed-image-proposal");
      return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false, governedImageProposal: true });
    }

    let result: { summary: string; success: boolean; fileId?: string; fileCaption?: string; fileCreation?: TempTextFileCreationEvidence; deliveryStatus?: TempTextFileDeliveryEvidence["status"] };
    if (fileContext || conversationContext) {
      if (!ENV.localMode || !ENV.freeLlmApiKey) {
        result = { summary: "File content was not sent for analysis because OpenCode and the configured model gateway are unavailable.", success: false };
        await updateTask(userId, task.id, { status: "FAILED", summary: result.summary, completedAt: new Date() });
      } else {
        const summaryPrompt = wantsGeneratedSummaryFile
          ? "Return only a concise Markdown summary of the supplied document. Do not discuss file creation, attachment tools, chat capabilities, or how to save the result. Do not include a code fence or preamble; provide only the summary content."
          : task.prompt;
        const summaryTask = { ...task, prompt: subadmin ? subadminPrompt(subadmin, summaryPrompt) : summaryPrompt };
        result = await runOpenCodeChat(userId, session.id, summaryTask, fileContext ?? conversationContext, {
          allowCapabilityAnswer: !subadmin,
          telegramOrigin: { chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId },
        });
      }
    } else if (action === "safe_analysis" && ENV.localMode && Boolean(ENV.freeLlmApiKey)) {
      result = await runOpenCodeChat(userId, session.id, { ...task, prompt: subadmin ? subadminPrompt(subadmin, task.prompt) : task.prompt }, undefined, {
        allowCapabilityAnswer: !subadmin,
        telegramOrigin: { chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId },
      });
    } else if (subadmin) {
      result = { summary: "The local model service is not configured, so I could not answer without invoking owner-only sandbox features.", success: false };
      await updateTask(userId, task.id, { status: "FAILED", summary: result.summary, completedAt: new Date() });
    } else {
      const telegramOrigin = { chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId };
      result = await runSafeDemo(userId, { ...task, action, telegramOrigin });
    }

    if (!tempTextFileRequest && requestsNewTextFile(input.data.text) && result.success) {
      const artifacts = (await listFiles(userId)).filter(file =>
        file.taskId === task.id &&
        file.source === "generated" &&
        file.telegramChatId === input.data.chatId &&
        file.telegramSenderId === input.data.senderId &&
        file.generatorLabel === "opencode-local-text-file-v1"
      );
      if (artifacts.length !== 1) {
        const message = artifacts.length === 0
          ? "I could not verify a newly created text file for this task. No existing upload was substituted."
          : "More than one generated file was associated with this task, so I stopped rather than send an ambiguous attachment.";
        await updateTask(userId, task.id, { status: "FAILED", summary: message, completedAt: new Date() });
        await addTaskLog(userId, task.id, "system", "error", message);
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, task.id, "new-text-file-not-verified");
        return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false, artifactVerified: false });
      }
      const artifact = artifacts[0]!;
      const delivery = await queueTelegramFile(userId, replyInput, artifact.id, task.id, `Created and verified: ${artifact.originalName}`);
      if (delivery !== "queued" && delivery !== "existing") {
        const message = "The text file was created, but Telegram delivery could not be queued. The task is not marked complete.";
        await updateTask(userId, task.id, { status: "FAILED", summary: message, completedAt: new Date() });
        await addTaskLog(userId, task.id, "system", "error", message);
        const queued = await queueTextReply(userId, replyInput, `Ryze: ${message}`, task.id, "new-text-file-delivery-failed");
        return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: false, artifactVerified: true });
      }
      await addTaskLog(userId, task.id, "system", "success", `Task-bound generated artifact ${artifact.originalName} (${artifact.byteSize} bytes) passed read-back verification and was queued for the originating private chat.`);
      const queued = await queueTextReply(userId, replyInput, `Ryze: Created and verified ${artifact.originalName}; sending the exact generated artifact as an attachment.`, task.id, "new-text-file-created");
      return void res.status(202).json({ taskId: task.id, accepted: true, replyQueued: queued, fileQueued: delivery === "queued", artifactVerified: true });
    }

    const summarySource = fileContext ?? conversationContext;
    if (wantsGeneratedSummaryFile && summarySource && result.success) {
      let storageKey: string | undefined;
      let metadataSaved = false;
      try {
        const filename = summaryFilename(summarySource.originalName, task.id);
        const { content, bytes } = buildGeneratedSummaryArtifact(summarySource.originalName, result.summary);
        const stored = await storagePut(`ryze/${userId}/generated/${filename}`, bytes, "text/markdown");
        storageKey = stored.key;
        validateGeneratedArtifact({ originalName: filename, mimeType: "text/markdown", byteSize: bytes.length, storageKey, source: "generated", category: "documents" });
        const file = await saveFileMetadata(userId, {
          taskId: task.id,
          storageKey,
          originalName: filename,
          mimeType: "text/markdown",
          byteSize: bytes.length,
          category: "documents",
          source: "generated",
          telegramOrigin: { chatId: input.data.chatId, senderId: input.data.senderId, messageId: `generated:${input.data.messageId}:${task.id}` },
          sourceFileId: fileContext?.fileId,
          sourceContentHash: fileContext?.contentHash,
          generatorLabel: "opencode-summary-v1",
        });
        metadataSaved = true;
        const deliverySummary = `The Markdown summary file ${filename} was created and queued for delivery to this private chat.`;
        result = { ...result, fileId: file.id, summary: deliverySummary };
        await updateTask(userId, task.id, { status: "COMPLETED", summary: deliverySummary, completedAt: new Date() });
        await addTaskLog(userId, task.id, "system", "success", "A new Markdown summary artifact was created and bound to the originating authorized private chat.");
      } catch (error) {
        if (storageKey && !metadataSaved) await storageDelete(storageKey).catch(() => undefined);
        const message = "The document was analyzed, but Ryze could not save the new Markdown summary file.";
        result = { summary: message, success: false };
        await updateTask(userId, task.id, { status: "FAILED", summary: message, completedAt: new Date() });
        await addTaskLog(userId, task.id, "system", "error", `${message} (${error instanceof Error ? error.name : "unknown error"})`);
      }
    }

    let fileQueued = false;
    if (result.success && result.fileId) {
      const isTempTextFile = action === "create_temp_text_file" && Boolean(result.fileCreation);
      const caption = isTempTextFile ? result.fileCaption! : "Here is the Markdown note you requested.";
      const delivery = await queueTelegramFile(userId, { workerId: input.data.workerId, chatId: input.data.chatId, senderId: input.data.senderId, messageId: input.data.messageId }, result.fileId, task.id, caption);
      fileQueued = delivery === "queued" || delivery === "existing";
      if (isTempTextFile) {
        // The exact generated file is queued; delivery is only "delivered" after a strict same-chat acknowledgement.
        const creation = result.fileCreation!;
        const current = await getTask(userId, task.id);
        if (fileQueued) {
          const deliveryEvidence: TempTextFileDeliveryEvidence = {
            kind: "temp_text_file_delivery", attempted: true, status: "queued", filename: creation.filename, sha256: creation.sha256,
            fileId: result.fileId, chatId: input.data.chatId, senderId: input.data.senderId, sourceMessageId: input.data.messageId,
            byteSize: creation.byteSize, mimeType: creation.mimeType,
          };
          await updateTask(userId, task.id, { executionEvidence: mergeTaskEvidence(current?.executionEvidence, { telegramDelivery: deliveryEvidence }) });
          await addTaskLog(userId, task.id, "system", "info", `Exact file ${creation.filename} (${creation.byteSize} bytes, SHA-256 ${creation.sha256.slice(0, 16)}…) queued for same-chat Telegram delivery (${delivery}). Not yet delivered.`);
        } else {
          result = {
            ...result,
            success: false,
            deliveryStatus: "suppressed",
            summary: `${creation.filename} was created and verified, but Telegram delivery could not be queued because the worker is offline or paused, or a same-chat/integrity check failed. The verified file remains in the owner's file store. The Telegram acceptance criterion is not met.`,
          };
          const deliveryEvidence: TempTextFileDeliveryEvidence = {
            kind: "temp_text_file_delivery", attempted: true, status: "suppressed", reason: "worker_unavailable_or_integrity_check", filename: creation.filename, sha256: creation.sha256,
            fileId: result.fileId, chatId: input.data.chatId, senderId: input.data.senderId, sourceMessageId: input.data.messageId,
          };
          await updateTask(userId, task.id, {
            status: "FAILED",
            lifecycleState: "BLOCKED",
            summary: result.summary,
            executionEvidence: mergeTaskEvidence(current?.executionEvidence, { telegramDelivery: deliveryEvidence }),
            nextAction: "Bring the Telegram worker online and unpause automation, then resend the smoke-test prompt from the owner's private Telegram chat.",
            stopReason: "telegram_delivery_not_queued",
            completedAt: new Date(),
          });
          await addTaskLog(userId, task.id, "system", "warning", "The verified file could not be queued for Telegram delivery; it remains available in the dashboard file store.");
        }
      } else if (!fileQueued) await addTaskLog(userId, task.id, "system", "warning", "Generated file remains available in the dashboard; Telegram file delivery was suppressed by a same-chat or pause check.");
    }
    const replyText = `Ryze: ${result.summary}`.slice(0, 4000);
    const textQueued = await queueTextReply(userId, replyInput, replyText, task.id);
    if (!textQueued && !fileQueued) await addTelegramLog(userId, { direction: "system", telegramUserId: input.data.senderId, chatId: input.data.chatId, messagePreview: "Reply suppressed because Telegram sending is paused or unavailable.", status: "reply-suppressed" });
    res.status(202).json({ taskId: task.id, accepted: true, replyQueued: textQueued, fileQueued });
  }));
}

export { workerAuth };
