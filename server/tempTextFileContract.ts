/**
 * Bounded Windows temporary text-file contract (TASK 002 smoke test).
 *
 * The prompt is untrusted task data. This module parses only a fixed declarative contract:
 *   - a `%TEMP%\<one safe child directory>` target,
 *   - one safe `<name>.txt` leaf filename (same line, following line, or combined path),
 *   - an exact text body (fenced ```text block or an indented block after a
 *     "must contain exactly the following text:" label).
 * Nothing in the prompt is ever interpreted as code, a shell command, a path, or an
 * executable instruction. Creation is restricted to `os.tmpdir()` on the host, one child
 * directory, and one file; existing unrelated files are never overwritten.
 */
import crypto from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const TEMP_TEXT_FILE_CONTRACT = "temp-text-file-v1";
export const TEMP_TEXT_FILE_MIME = "text/plain";
export const MAX_TEMP_TEXT_FILE_BYTES = 64 * 1024;

const DIRECTORY_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.txt$/;
const SHELL_META = /[;&|$`<>(){}[\]*?!'"\s]/;

export type TempTextFileRequest = {
  directory: string;
  filename: string;
  content: string;
  contentSha256: string;
  pathFormat: "combined_path" | "separated_path";
};

export type TempTextFileCreationEvidence = {
  kind: "temp_text_file_creation";
  contract: typeof TEMP_TEXT_FILE_CONTRACT;
  directory: string;
  filename: string;
  mimeType: typeof TEMP_TEXT_FILE_MIME;
  byteSize: number;
  sha256: string;
  readBackVerified: true;
  createdNew: boolean;
  reusedIdenticalExisting: boolean;
  verifiedAt: string;
};

export type TempTextFileDeliveryEvidence = {
  kind: "temp_text_file_delivery";
  attempted: boolean;
  status: "not_attempted" | "queued" | "suppressed" | "failed" | "delivered";
  reason?: string;
  filename: string;
  sha256: string;
  fileId?: string;
  chatId?: string;
  senderId?: string;
  sourceMessageId?: string;
  replyKey?: string;
  telegramMessageId?: string;
  byteSize?: number;
  mimeType?: string;
  acknowledgedAt?: string;
};

export class TempTextFileBoundaryError extends Error {
  constructor(public readonly code:
    | "unsafe_directory" | "unsafe_filename" | "path_traversal" | "absolute_path"
    | "existing_file_conflict" | "not_a_directory" | "create_failed" | "verify_failed", message: string) {
    super(message);
    this.name = "TempTextFileBoundaryError";
  }
}

export function sha256Hex(bytes: Buffer | string) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function safeDirectory(name: string | undefined): string | null {
  if (!name || name === "." || name === ".." || !DIRECTORY_NAME.test(name)) return null;
  return name;
}

function safeFilename(name: string | undefined): string | null {
  if (!name || !FILE_NAME.test(name) || name.includes("..")) return null;
  if (name.includes("/") || name.includes("\\") || SHELL_META.test(name)) return null;
  return name;
}

type ExactBody = { content: string; start: number; end: number };

/** Extract the exact text body (and its span) from a fenced block or an indented block after an "exactly the following text" label. */
function extractExactBody(prompt: string): ExactBody | null {
  const fenced = /```(?:text|txt)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/i.exec(prompt);
  if (fenced && fenced.index !== undefined) {
    const content = normalizeBody(dedentFenced(fenced[1]!));
    if (content) return { content, start: fenced.index, end: fenced.index + fenced[0].length };
  }
  const lines = prompt.replace(/\r\n/g, "\n").split("\n");
  const labelIndex = lines.findIndex(line => {
    const trimmed = line.trim().toLowerCase();
    return /(?:exactly|the\s+following)\s+(?:the\s+)?(?:text|contents?|lines)\b/.test(trimmed)
      || /\btext\s+below\b/.test(trimmed);
  });
  if (labelIndex < 0) return null;
  const labelIndent = lines[labelIndex]!.match(/^[ \t]*/)![0].length;
  const bodyLines: string[] = [];
  let lineOffset = 0;
  const lineStarts: number[] = [];
  for (const line of lines) {
    lineStarts.push(lineOffset);
    lineOffset += line.length + 1;
  }
  let bodyEndLine = lines.length;
  for (let index = labelIndex + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (!line.trim()) {
      if (bodyLines.length === 0) continue;
      bodyEndLine = index;
      break;
    }
    const indent = line.match(/^[ \t]*/)![0].length;
    if (indent <= labelIndent) {
      bodyEndLine = index;
      break;
    }
    bodyLines.push(line.slice(indent));
  }
  if (bodyLines.length === 0) return null;
  const content = normalizeBody(bodyLines.join("\n"));
  if (!content) return null;
  return { content, start: lineStarts[labelIndex + 1]!, end: lineStarts[bodyEndLine] ?? prompt.length };
}

/** A fenced block pasted inside an indented list keeps that indent on every line; strip the common indent only. */
function dedentFenced(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let min = Infinity;
  for (const line of lines) {
    if (!line.trim()) continue;
    min = Math.min(min, line.match(/^[ \t]*/)![0].length);
  }
  if (!Number.isFinite(min) || min === 0) return raw;
  return lines.map((line) => (line.trim() ? line.slice(min) : "")).join("\n");
}

function normalizeBody(raw: string): string | null {
  const body = raw.replace(/\r\n/g, "\n").replace(/\r$/, "");
  if (!body.trim()) return null;
  if (Buffer.byteLength(body, "utf8") > MAX_TEMP_TEXT_FILE_BYTES) return null;
  if (/[\0\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(body)) return null;
  return body.endsWith("\n") ? body : `${body}\n`;
}

/**
 * Parse only the bounded temp-text-file contract. Returns null for anything else so the
 * caller falls through to normal (non-mutating) routing; it never guesses at unsafe targets.
 */
export function parseTempTextFileRequest(prompt: string): TempTextFileRequest | null {
  if (typeof prompt !== "string" || !prompt || prompt.length > 20_000) return null;
  prompt = prompt.replace(/\r\n?/g, "\n");
  // Telegram may preserve an outer Markdown fence around the entire pasted prompt.
  // Remove only that complete wrapper; the inner ```text body remains data for the
  // bounded parser below and is never executed or interpreted as a command.
  const promptLines = prompt.trim().split("\n");
  if (promptLines.length >= 3
    && /^\s*```(?:text|txt)?\s*$/i.test(promptLines[0]!)
    && /^\s*```\s*$/.test(promptLines[promptLines.length - 1]!)) {
    prompt = promptLines.slice(1, -1).join("\n");
  }
  // The exact body is file content only: it is excluded from every target/path check below,
  // so shell-looking lines, drive-letter text or %TEMP% text inside the body are never interpreted.
  const body = extractExactBody(prompt);
  if (!body) return null;
  const targetText = `${prompt.slice(0, body.start)}\n${prompt.slice(body.end)}`;
  if (!/%TEMP%/i.test(targetText)) return null;
  if (!/\b(create|write|make|save)\b/i.test(targetText) || !/\b(verify|exactly|contents?)\b/i.test(targetText)) return null;
  // Any absolute drive/UNC target is outside the contract.
  if (/\b[A-Za-z]:[\\/]/.test(targetText) || /\\\\[A-Za-z0-9._-]+\\/.test(targetText)) return null;
  // Every %TEMP% reference must be exactly `%TEMP%\<safe dir>` or `%TEMP%\<safe dir>\<safe .txt file>`.
  for (const raw of targetText.match(/%TEMP%[^\s`"'()\n]*/gi) ?? []) {
    // Sentence-ending punctuation is not part of the path; a .txt filename keeps its own extension.
    const ref = /\.txt$/i.test(raw) ? raw : raw.replace(/[.,;:!?]+$/, "");
    const parts = ref.replace(/^%TEMP%/i, "").split(/[\\/]+/).filter(Boolean);
    if (parts.length === 0) continue;
    if (parts.length > 2) return null;
    if (parts.length === 2 && !(safeDirectory(parts[0]) && safeFilename(parts[1]))) return null;
    if (parts.length === 1 && !(safeDirectory(parts[0]) || safeFilename(parts[0]))) return null;
  }

  const combined = targetText.match(/%TEMP%[\\/]([A-Za-z0-9][A-Za-z0-9_-]{0,63})[\\/]([A-Za-z0-9][A-Za-z0-9._-]{0,119}\.txt)\b/i);
  const directoryOnly = targetText.match(/%TEMP%[\\/]([A-Za-z0-9][A-Za-z0-9_-]{0,63})\b/i);
  const named = targetText.match(/\b(?:file\s+named|filename|file\s+name|named)\s*:?[ \t]*\n?[ \t]*[`"']?([A-Za-z0-9][A-Za-z0-9._-]{0,119}\.txt)\b/i);

  const directory = safeDirectory(combined?.[1] ?? directoryOnly?.[1]);
  const filename = safeFilename(combined?.[2] ?? named?.[1]);
  if (!directory || !filename) return null;

  const content = body.content;
  return {
    directory,
    filename,
    content,
    contentSha256: sha256Hex(content),
    pathFormat: combined ? "combined_path" : "separated_path",
  };
}

/** Detect a likely temp-file request even when strict parsing fails; callers must reject it safely. */
export function isTempTextFileRequestCandidate(prompt: string): boolean {
  if (typeof prompt !== "string" || prompt.length > 20_000) return false;
  return /%TEMP%/i.test(prompt)
    && /\b(?:create|write|make|save)\b/i.test(prompt)
    && /\.txt\b/i.test(prompt)
    && /\b(?:verify|exactly|contents?|contain)\b/i.test(prompt);
}

/** Resolve the target inside the host temporary root only; throws TempTextFileBoundaryError otherwise. */
export function resolveTempTextFileTarget(tempRoot: string, request: Pick<TempTextFileRequest, "directory" | "filename">) {
  const root = path.resolve(tempRoot);
  if (!path.isAbsolute(root)) throw new TempTextFileBoundaryError("unsafe_directory", "The host temporary root is not absolute.");
  const directory = request.directory;
  if (!safeDirectory(directory)) throw new TempTextFileBoundaryError("unsafe_directory", "The requested directory is not one safe temporary-directory name.");
  const filename = request.filename;
  if (!safeFilename(filename)) throw new TempTextFileBoundaryError("unsafe_filename", "Only one safe .txt filename without separators is permitted.");
  const same = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  const directoryPath = path.resolve(root, directory);
  if (!same(path.dirname(directoryPath), root)) throw new TempTextFileBoundaryError("path_traversal", "The directory escapes the host temporary root.");
  const filePath = path.resolve(directoryPath, filename);
  if (!same(path.dirname(filePath), directoryPath) || !same(path.basename(filePath), filename)) {
    throw new TempTextFileBoundaryError("path_traversal", "The filename escapes the requested temporary directory.");
  }
  return { root, directoryPath, filePath };
}

/**
 * Create the single child directory and the exact file, never overwriting an existing unrelated
 * file, then read it back and verify exact bytes and SHA-256.
 */
export async function createAndVerifyTempTextFile(tempRoot: string, request: TempTextFileRequest): Promise<TempTextFileCreationEvidence> {
  const { directoryPath, filePath } = resolveTempTextFileTarget(tempRoot, request);
  const expected = Buffer.from(request.content, "utf8");
  if (sha256Hex(expected) !== request.contentSha256) throw new TempTextFileBoundaryError("verify_failed", "The contract content digest does not match its content.");

  let directoryExists = false;
  try {
    const info = await stat(directoryPath);
    if (!info.isDirectory()) throw new TempTextFileBoundaryError("not_a_directory", "A file already exists where the temporary directory should be; nothing was modified.");
    directoryExists = true;
  } catch (error) {
    if (error instanceof TempTextFileBoundaryError) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new TempTextFileBoundaryError("create_failed", "The temporary directory could not be inspected.");
  }
  if (!directoryExists) {
    try {
      await mkdir(directoryPath); // single child only; parents are never created
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new TempTextFileBoundaryError("create_failed", "The temporary directory could not be created.");
    }
  }

  let createdNew = true;
  let reusedIdenticalExisting = false;
  try {
    await writeFile(filePath, expected, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new TempTextFileBoundaryError("create_failed", "The temporary file could not be created.");
    let existing: Buffer;
    try {
      existing = await readFile(filePath);
    } catch {
      throw new TempTextFileBoundaryError("create_failed", "The existing temporary file could not be read.");
    }
    if (!existing.equals(expected)) {
      throw new TempTextFileBoundaryError("existing_file_conflict", "An existing file with different content already exists at the target; it was not modified.");
    }
    createdNew = false;
    reusedIdenticalExisting = true;
  }

  let verified: Buffer;
  try {
    verified = await readFile(filePath);
  } catch {
    throw new TempTextFileBoundaryError("verify_failed", "The temporary file could not be read back for verification.");
  }
  if (!verified.equals(expected)) throw new TempTextFileBoundaryError("verify_failed", "Temporary file read-back verification failed: bytes differ from the requested content.");
  const digest = sha256Hex(verified);
  if (digest !== request.contentSha256) throw new TempTextFileBoundaryError("verify_failed", "Temporary file read-back verification failed: SHA-256 differs.");

  return {
    kind: "temp_text_file_creation",
    contract: TEMP_TEXT_FILE_CONTRACT,
    directory: request.directory,
    filename: request.filename,
    mimeType: TEMP_TEXT_FILE_MIME,
    byteSize: verified.length,
    sha256: digest,
    readBackVerified: true,
    createdNew,
    reusedIdenticalExisting,
    verifiedAt: new Date().toISOString(),
  };
}

/** Merge separate evidence fields (e.g. fileCreation / telegramDelivery) into bounded task evidence JSON. */
export function mergeTaskEvidence(existing: string | null | undefined, patch: Record<string, unknown>) {
  let base: Record<string, unknown> = {};
  if (existing) {
    try {
      const parsed = JSON.parse(existing);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) base = parsed as Record<string, unknown>;
    } catch { base = {}; }
  }
  return JSON.stringify({ ...base, ...patch }).slice(0, 12_000);
}

export function readTaskEvidence(existing: string | null | undefined): Record<string, unknown> {
  if (!existing) return {};
  try {
    const parsed = JSON.parse(existing);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch { return {}; }
}
