import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const EXECUTABLE_SKILL_PERMISSIONS = ["L0_READ", "L1_LOCAL_WRITE", "L2_EXECUTE_SANDBOXED"] as const;
export type ExecutableSkillPermission = (typeof EXECUTABLE_SKILL_PERMISSIONS)[number];
export const MAX_SKILL_FILES = 256;
export const MAX_SKILL_FILE_BYTES = 256 * 1024;
export const MAX_SKILL_BYTES = 8 * 1024 * 1024;
export const MAX_SKILL_ARRAY_ITEMS = 100;

export type ExecutableSkillFinding = {
  code: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  message: string;
  file?: string;
  line?: number;
};
export type ExecutableSkillManifest = {
  schemaVersion: 1;
  name: string;
  version: string;
  entrypoint: string;
  testCommand: string[];
  permissions: ExecutableSkillPermission[];
  dependencies: string[];
  author: string;
  licence: string;
  origin: string;
  readPaths: string[];
  writePaths: string[];
  runArgs: string[];
  testArgs: string[];
  outputFile: string;
  outputSchema: Record<string, unknown>;
  inputSchema?: Record<string, unknown>;
};
export type InspectedSkillFile = { path: string; bytes: Buffer; size: number; sha256: string };
export type ExecutableSkillInspection = {
  sourceRoot: string;
  sourceLabel: string;
  manifest: ExecutableSkillManifest;
  files: InspectedSkillFile[];
  fileListing: Array<{ path: string; size: number; sha256: string }>;
  contentDigest: string;
  manifestDigest: string;
  permissionsDigest: string;
  findings: ExecutableSkillFinding[];
  findingsDigest: string;
  riskVerdict: "allowed" | "rejected";
  provenance: Record<string, unknown>;
};

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value as Record<string, unknown>).sort().map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
export function sha256(value: string | Buffer) { return crypto.createHash("sha256").update(value).digest("hex"); }
export function digest(value: unknown) { return sha256(canonicalJson(value)); }
export function assertSkillId(value: string) { if (!/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/.test(value) || value.length > 80) throw new Error("Executable skill id is invalid."); }
export function assertOwnerId(value: number) { if (!Number.isSafeInteger(value) || value < 1) throw new Error("An authenticated positive owner id is required."); }
export function assertSafeRelative(value: string, label = "path") {
  if (!value || value.length > 180 || value.includes("\\") || value.includes("\0") || path.posix.isAbsolute(value)) throw new Error(`${label} must be a bounded workspace-relative path.`);
  const candidate = value.startsWith("./") ? value.slice(2) : value;
  if (!candidate || candidate.split("/").some(segment => !segment || segment === "." || segment === "..")) throw new Error(`${label} contains an invalid segment.`);
  const normalized = path.posix.normalize(candidate);
  if (normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) throw new Error(`${label} cannot escape its workspace.`);
  return normalized;
}
export function skillFindingsDigest(contentDigest: string, manifestDigestValue: string, findings: ExecutableSkillFinding[], provenance: Record<string, unknown>) { return digest({ contentDigest, manifestDigest: manifestDigestValue, findings, provenance }); }
export function permissionSubset(declared: readonly string[], approved: readonly string[]) {
  return declared.every(permission => approved.includes(permission));
}
function sortedPermissions(permissions: readonly string[]) { return Array.from(new Set(permissions)).sort(); }
export function permissionsDigest(permissions: readonly string[]) { return digest(sortedPermissions(permissions)); }

const encodedOrSecretPattern = /(?:ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{10,})/;
function metadataString(record: Record<string, unknown>, key: string, max: number) {
  const value = record[key];
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`Skill manifest ${key} must be a bounded non-empty string.`);
  if (encodedOrSecretPattern.test(value) || /^[A-Za-z0-9+/=]{256,}$/.test(value)) throw new Error(`Skill manifest ${key} contains credential-like or encoded metadata.`);
  return value;
}
function strings(record: Record<string, unknown>, key: string, fallback: string[], max = 16) {
  const value = record[key] ?? fallback;
  if (!Array.isArray(value) || value.length > max || value.some(item => typeof item !== "string" || item.length > 240)) throw new Error(`Skill manifest ${key} must be a bounded string list.`);
  return value as string[];
}
function schemaValue(value: unknown, depth = 0): void {
  if (depth > 8 || !value || typeof value !== "object" || Array.isArray(value) || canonicalJson(value).length > 8000) throw new Error("Skill JSON schema must be bounded structured metadata.");
  const record = value as Record<string, unknown>;
  const allowed = new Set(["type", "properties", "required", "additionalProperties", "items", "enum", "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems", "description"]);
  if (Object.keys(record).some(key => !allowed.has(key))) throw new Error("Skill JSON schema uses an unsupported keyword.");
  if (record.description !== undefined && (typeof record.description !== "string" || record.description.length > 200)) throw new Error("Skill schema description is invalid.");
  const types = ["object", "string", "number", "integer", "boolean", "array"];
  if (record.type !== undefined && (typeof record.type !== "string" || !types.includes(record.type))) throw new Error("Skill schema type is unsupported.");
  if (record.properties !== undefined) {
    if (!record.properties || typeof record.properties !== "object" || Array.isArray(record.properties) || Object.keys(record.properties).length > 32 || Object.keys(record.properties).some(key => !/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(key))) throw new Error("Skill schema properties are invalid.");
    for (const child of Object.values(record.properties)) schemaValue(child, depth + 1);
  }
  if (record.items !== undefined) schemaValue(record.items, depth + 1);
  if (record.required !== undefined && (!Array.isArray(record.required) || record.required.length > 32 || record.required.some(item => typeof item !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(item)))) throw new Error("Skill schema required fields are invalid.");
  if (record.enum !== undefined && (!Array.isArray(record.enum) || record.enum.length > 32 || record.enum.some(item => typeof item !== "string" && typeof item !== "number" && typeof item !== "boolean"))) throw new Error("Skill schema enum is invalid.");
  if (record.additionalProperties !== undefined && typeof record.additionalProperties !== "boolean") throw new Error("Skill schema additionalProperties is invalid.");
  if (record.type === "object" && record.additionalProperties !== false) throw new Error("Skill object schemas must declare additionalProperties:false.");
  for (const key of ["minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems"]) {
    if (record[key] !== undefined && (typeof record[key] !== "number" || !Number.isFinite(record[key]))) throw new Error("Skill schema numeric bound is invalid.");
  }
}
export function validateSkillJsonSchema(schema: Record<string, unknown>, value: unknown, where = "value", depth = 0): string[] {
  if (depth > 8) return [`${where}: nesting exceeds limit`];
  const issues: string[] = [];
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) issues.push(`${where}: value is not in enum`);
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [`${where}: object required`];
    const record = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    for (const key of (schema.required ?? []) as string[]) if (!(key in record)) issues.push(`${where}: required field missing`);
    if (schema.additionalProperties === false && Object.keys(record).some(key => !(key in props))) issues.push(`${where}: unexpected field`);
    for (const [key, child] of Object.entries(props)) if (key in record) issues.push(...validateSkillJsonSchema(child, record[key], `${where}.${key}`, depth + 1));
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) return [`${where}: array required`];
    // Validate every item, not just a prefix. No schema can widen this bound.
    if (value.length > MAX_SKILL_ARRAY_ITEMS) return [`${where}: array exceeds the bounded item limit`];
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) issues.push(`${where}: too many items`);
    if (typeof schema.minItems === "number" && value.length < schema.minItems) issues.push(`${where}: too few items`);
    if (schema.items) value.forEach((item, index) => issues.push(...validateSkillJsonSchema(schema.items as Record<string, unknown>, item, `${where}[${index}]`, depth + 1)));
  } else if (schema.type === "string") {
    if (typeof value !== "string") issues.push(`${where}: string required`);
    else if ((typeof schema.maxLength === "number" && value.length > schema.maxLength) || (typeof schema.minLength === "number" && value.length < schema.minLength)) issues.push(`${where}: string length out of bounds`);
  } else if (schema.type === "number" || schema.type === "integer") {
    if (typeof value !== "number" || !Number.isFinite(value) || (schema.type === "integer" && !Number.isInteger(value))) issues.push(`${where}: finite number/integer required`);
    else if ((typeof schema.minimum === "number" && value < schema.minimum) || (typeof schema.maximum === "number" && value > schema.maximum)) issues.push(`${where}: numeric bound exceeded`);
  } else if (schema.type === "boolean" && typeof value !== "boolean") issues.push(`${where}: boolean required`);
  return issues;
}

function parseManifest(raw: Record<string, unknown>): ExecutableSkillManifest {
  if (raw.schemaVersion !== 1) throw new Error("Only executable skill manifest schemaVersion 1 is supported.");
  const name = metadataString(raw, "name", 80);
  const version = metadataString(raw, "version", 64);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(version)) throw new Error("Skill version is invalid.");
  const permissions = strings(raw, "permissions", [], 3);
  if (permissions.some(value => !EXECUTABLE_SKILL_PERMISSIONS.includes(value as ExecutableSkillPermission))) throw new Error("Skill permissions are not a supported least-privilege subset.");
  const dependencies = strings(raw, "dependencies", [], 32);
  const entrypoint = assertSafeRelative(metadataString(raw, "entrypoint", 180), "entrypoint");
  if (!/\.(?:mjs|cjs|js)$/.test(entrypoint)) throw new Error("Executable skill entrypoint must be JavaScript.");
  const testCommand = strings(raw, "testCommand", [], 8);
  if (testCommand.length < 2 || testCommand[0] !== "node" || !/^\.\/[A-Za-z0-9_./-]+\.(?:mjs|cjs|js)$/.test(testCommand[1]) || testCommand.slice(2).some(arg => arg.length > 180 || /[\0\r\n]/.test(arg))) throw new Error("Declare a bounded Node.js testCommand such as [node, ./test.js].");
  const readPaths = strings(raw, "readPaths", ["input.json"], 8).map(value => assertSafeRelative(value, "read path"));
  const writePaths = strings(raw, "writePaths", ["output.json"], 8).map(value => assertSafeRelative(value, "write path"));
  const outputFile = assertSafeRelative(raw.outputFile === undefined ? "output.json" : metadataString(raw, "outputFile", 180), "output file");
  if (outputFile === "input.json" || outputFile === "manifest.json" || outputFile.startsWith(".ryze-")) throw new Error("Skill output file uses a reserved path.");
  if (!writePaths.includes(outputFile) || !permissions.includes("L1_LOCAL_WRITE")) throw new Error("Declared output requires writePaths to include the output file and an explicit L1_LOCAL_WRITE permission.");
  if (raw.outputSchema === undefined || !raw.outputSchema || typeof raw.outputSchema !== "object" || Array.isArray(raw.outputSchema)) throw new Error("Executable skill requires a bounded outputSchema.");
  const outputSchema = raw.outputSchema as Record<string, unknown>;
  schemaValue(outputSchema);
  if (raw.inputSchema !== undefined) {
    if (!raw.inputSchema || typeof raw.inputSchema !== "object" || Array.isArray(raw.inputSchema)) throw new Error("Skill inputSchema is invalid.");
    schemaValue(raw.inputSchema);
  }
  const runArgs = strings(raw, "runArgs", [], 8);
  const testArgs = strings(raw, "testArgs", [], 8);
  if ([...runArgs, ...testArgs].some(arg => arg.length > 180 || /[\0\r\n]/.test(arg))) throw new Error("Skill literal arguments are invalid.");
  return {
    schemaVersion: 1, name, version, entrypoint, testCommand, permissions: sortedPermissions(permissions) as ExecutableSkillPermission[],
    dependencies, author: metadataString(raw, "author", 200), licence: metadataString(raw, "licence", 200),
    origin: metadataString(raw, "origin", 300), readPaths, writePaths, outputFile, outputSchema,
    ...(raw.inputSchema ? { inputSchema: raw.inputSchema as Record<string, unknown> } : {}), runArgs, testArgs,
  };
}

type Token = { kind: "id" | "string" | "number" | "punct"; value: string; line: number };
function lex(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  const punctuation = new Set("{}()[];,.=:+-*/%!?<>|&^~");
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) { if (c === "\n") line++; i++; continue; }
    if (source.startsWith("//", i)) { while (i < source.length && source[i] !== "\n") i++; continue; }
    if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) throw new Error("Unterminated source comment.");
      line += (source.slice(i, end).match(/\n/g) ?? []).length; i = end + 2; continue;
    }
    if (c === '"' || c === "'") {
      const quote = c; const startLine = line; i++;
      let value = "";
      while (i < source.length && source[i] !== quote) {
        const ch = source[i++];
        if (ch === "\n" || ch === "\r") throw new Error("Unterminated string literal.");
        if (ch === "\\") {
          const escaped = source[i++];
          const simple: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0", "\\": "\\", "'": "'", '"': '"' };
          if (!(escaped in simple)) throw new Error("Escaped or unicode string literals are unsupported by the deterministic skill scanner.");
          value += simple[escaped];
        } else value += ch;
      }
      if (source[i++] !== quote) throw new Error("Unterminated string literal.");
      tokens.push({ kind: "string", value, line: startLine }); continue;
    }
    if (c === "`") throw new Error("Template literals and interpolated strings are not supported.");
    if (/[A-Za-z_$]/.test(c)) {
      let value = c; i++;
      while (i < source.length && /[A-Za-z0-9_$]/.test(source[i])) value += source[i++];
      tokens.push({ kind: "id", value, line });
      if (tokens.length > 100_000) throw new Error("Skill source exceeds token budget.");
      continue;
    }
    if (/[0-9]/.test(c)) { let value = c; i++; while (i < source.length && /[A-Za-z0-9_.]/.test(source[i])) value += source[i++]; tokens.push({ kind: "number", value, line }); continue; }
    if (c === "/") throw new Error("Regular expressions and division are outside the deterministic safe-source subset.");
    if (punctuation.has(c)) { tokens.push({ kind: "punct", value: c, line }); i++; continue; }
    throw new Error("Unsupported source character; obfuscated or non-JavaScript input is rejected.");
  }
  return tokens;
}
function openParen(tokens: Token[], index: number) { return tokens[index]?.kind === "punct" && tokens[index].value === "("; }
function closeIndex(tokens: Token[], index: number, opener: string, closer: string) {
  let depth = 0;
  for (let i = index; i < tokens.length; i++) {
    if (tokens[i].kind !== "punct") continue;
    if (tokens[i].value === opener) depth++;
    if (tokens[i].value === closer && --depth === 0) return i;
  }
  throw new Error("Unbalanced skill source delimiters.");
}
function staticPath(tokens: Token[], start: number, end: number, pathNames: Set<string>): { root: boolean; value: string } | null {
  if (end <= start) return null;
  if (end - start === 1 && tokens[start].kind === "string") {
    try { return { root: false, value: assertSafeRelative(tokens[start].value) }; } catch { return null; }
  }
  if (end - start === 1 && tokens[start].kind === "id" && tokens[start].value === "__dirname") return { root: true, value: "." };
  if (tokens[start].kind !== "id" || !pathNames.has(tokens[start].value) || tokens[start + 1]?.value !== "." || !openParen(tokens, start + 3)) return null;
  const method = tokens[start + 2]?.value;
  if (!["join", "resolve"].includes(method)) return null;
  const close = closeIndex(tokens, start + 3, "(", ")");
  if (close !== end - 1) return null;
  let root = method === "resolve";
  const parts: string[] = [];
  let i = start + 4;
  while (i < close) {
    let comma = i;
    while (comma < close && !(tokens[comma].kind === "punct" && tokens[comma].value === ",")) comma++;
    const part = staticPath(tokens, i, comma, pathNames);
    if (!part) return null;
    root ||= part.root; parts.push(part.value); i = comma + 1;
  }
  return { root, value: path.posix.join(...parts) };
}

function analyzeFile(file: string, source: string, manifest: ExecutableSkillManifest, findings: ExecutableSkillFinding[]): string[] {
  const add = (code: string, message: string, severity: ExecutableSkillFinding["severity"] = "high", line?: number) => {
    if (findings.length < 100) findings.push({ code, message: message.slice(0, 300), severity, file, ...(line ? { line } : {}) });
  };
  let tokens: Token[];
  try { tokens = lex(source); } catch (error) { add("source_parse_rejected", error instanceof Error ? error.message : "Source parsing failed.", "critical"); return []; }
  const forbidden = new Set(["eval", "Function", "require", "process", "global", "globalThis", "window", "WebSocket", "XMLHttpRequest", "fetch", "WebAssembly", "Atomics", "SharedArrayBuffer", "Buffer", "atob", "btoa", "exec", "execSync", "spawn", "spawnSync", "execFile", "execFileSync", "fork", "child_process", "net", "http", "https", "dns", "tls", "http2", "dgram", "worker_threads", "cluster", "vm", "node:child_process", "node:net", "node:http", "node:https", "node:dns", "node:tls", "node:http2", "node:dgram", "node:worker_threads", "node:cluster", "node:vm", "node:test"]);
  const imported = new Map<string, string>();
  const fsNames = new Set<string>(); const pathNames = new Set<string>();
  const readPaths = new Set(["input.json", ...manifest.readPaths]);
  const writePaths = new Set(manifest.writePaths);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === "string" && (/^[A-Za-z0-9+/=]{256,}$/.test(token.value) || /(?:ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{10,})/.test(token.value))) add("obfuscated_or_secret_payload", "Long encoded or credential-like payloads are not permitted in executable skill source.", "critical", token.line);
    if (token.kind === "string" && tokens[i + 1]?.value === "+" && tokens[i + 2]?.kind === "string") add("obfuscation_rejected", "Concatenated encoded/string payloads are forbidden.", "critical", token.line);
    if (token.kind !== "id") continue;
    if (forbidden.has(token.value)) {
      if (token.value === "import" && openParen(tokens, i + 1)) add("dynamic_import_rejected", "Dynamic import/URL loading is forbidden.", "critical", token.line);
      else add(token.value === "process" ? "environment_access_rejected" : "dangerous_capability_rejected", `Forbidden capability/identifier: ${token.value}.`, "critical", token.line);
    }
    if (token.value === "import") {
      if (openParen(tokens, i + 1) || tokens[i + 1]?.value === ".") {
        add("dynamic_import_rejected", "Dynamic imports and import.meta are forbidden, including local paths.", "critical", token.line); continue;
      }
      if (tokens[i + 1]?.value !== "*" || tokens[i + 2]?.value !== "as" || tokens[i + 3]?.kind !== "id" || tokens[i + 4]?.value !== "from" || tokens[i + 5]?.kind !== "string") {
        add("import_binding_rejected", "Only namespace imports of local JavaScript or Node fs/path modules are supported; default/named/reexported aliases are forbidden.", "critical", token.line); continue;
      }
      const name = tokens[i + 5].value; const alias = tokens[i + 3].value;
      const fsModule = name === "node:fs" || name === "fs"; const pathModule = name === "node:path" || name === "path";
      const relative = /^\.\.?\/.*\.(?:js|mjs|cjs)$/.test(name);
      if (fsModule) fsNames.add(alias);
      if (pathModule) pathNames.add(alias);
      if (relative) { try { imported.set(assertSafeRelative(name), name); } catch { add("dependency_path_rejected", "Imported dependency escapes the skill directory.", "critical", token.line); } }
      if (!fsModule && !pathModule && !relative) add("dependency_rejected", "Only local JavaScript or Node fs/path imports are supported; no network/package installation.", "critical", token.line);
    }
    if (token.value === "from" && tokens[i + 1]?.kind === "string") {
      const name = tokens[i + 1].value;
      if (!["node:fs", "fs", "node:path", "path"].includes(name) && !/^\.\.?\/.*\.(?:js|mjs|cjs)$/.test(name)) add("dependency_rejected", "Unsupported imported dependency.", "critical", token.line);
      else if (/^\.\.?\//.test(name)) imported.set(assertSafeRelative(name), name);
    }
    if (fsNames.has(token.value) && !["from", "as"].includes(tokens[i - 1]?.value) && tokens[i + 1]?.value !== ".") add("alias_access_rejected", "Filesystem namespace aliases are forbidden.", "critical", token.line);
    if (openParen(tokens, i + 1)) {
      const method = token.value;
      const previous = tokens[i - 1]?.value;
      if (previous === ".") {
        if (method === "fromCharCode" || method === "fromCodePoint" || method === "decode" || method === "toString" || method === "join" || method === "raw" || method === "reverse") add("obfuscation_rejected", "Decoding/character-construction capabilities are forbidden.", "critical", token.line);
        if (fsNames.has(tokens[i - 2]?.value)) {
          const allowed = new Set(["readFileSync", "writeFileSync", "mkdirSync", "existsSync", "readdirSync", "statSync", "unlinkSync", "rmSync"]);
          if (!allowed.has(method)) add("filesystem_method_rejected", "Filesystem method is not in the v1 deterministic safe subset.", "critical", token.line);
          const close = closeIndex(tokens, i + 1, "(", ")");
          let comma = i + 2; let depth = 0;
          while (comma < close) { if (tokens[comma].value === "(" || tokens[comma].value === "[" || tokens[comma].value === "{") depth++; if (tokens[comma].value === ")" || tokens[comma].value === "]" || tokens[comma].value === "}") depth--; if (depth === 0 && tokens[comma].value === ",") break; comma++; }
          const location = staticPath(tokens, i + 2, comma, pathNames);
          if (!location) add("dynamic_filesystem_path_rejected", "Filesystem paths must be statically declared, workspace-relative path expressions.", "critical", token.line);
          else if (!(method === "writeFileSync" || method === "mkdirSync" || method === "unlinkSync" || method === "rmSync" ? writePaths.has(location.value) : readPaths.has(location.value))) add("filesystem_path_outside_workspace", "Filesystem access exceeds declared workspace paths.", "critical", token.line);
          if (method === "writeFileSync" && !manifest.permissions.includes("L1_LOCAL_WRITE")) add("write_permission_missing", "A write requires L1_LOCAL_WRITE.", "critical", token.line);
          if ((method === "unlinkSync" || method === "rmSync" || method === "mkdirSync") && !manifest.permissions.includes("L1_LOCAL_WRITE")) add("write_permission_missing", "Filesystem mutation requires L1_LOCAL_WRITE.", "critical", token.line);
        }
      } else if (["Function", "eval", "fetch", "require", "spawn", "exec", "execSync"].includes(method)) add("dangerous_capability_rejected", "Arbitrary code/network/process execution is forbidden.", "critical", token.line);
    }
  }
  if (!manifest.permissions.includes("L2_EXECUTE_SANDBOXED")) add("execution_permission_missing", "Executable skills require L2_EXECUTE_SANDBOXED for an approved verified-sandbox run.", "critical");
  if (manifest.dependencies.length) add("dependency_installation_required", "External dependency installation/network is not supported in executable skill v1; vendor only reviewed local JavaScript.", "high");
  return Array.from(imported.keys());
}

/** Reads a bounded local directory only. Never fetches URLs or follows links. */
export function inspectExecutableSkillSource(sourcePath: string): ExecutableSkillInspection {
  if (typeof sourcePath !== "string" || !sourcePath || sourcePath.length > 4096) throw new Error("A bounded owner-provided local source path is required.");
  const sourceRoot = fs.realpathSync(path.resolve(sourcePath));
  if (!fs.statSync(sourceRoot).isDirectory()) throw new Error("Executable skill source must be a local directory.");
  const files: InspectedSkillFile[] = [];
  let total = 0;
  function walk(relative: string, depth: number) {
    if (depth > 16) throw new Error("Skill directory nesting exceeds limit.");
    const dir = path.join(sourceRoot, relative);
    for (const name of fs.readdirSync(dir).sort()) {
      if (files.length >= MAX_SKILL_FILES) throw new Error("Skill file count exceeds limit.");
      if (name.startsWith(".") || /^(?:node_modules|secrets|credentials)$/i.test(name) || /^\.env/i.test(name)) throw new Error("Sensitive/hidden directories and dependency installation folders are rejected.");
      const rel = relative ? `${relative}/${name}` : name; assertSafeRelative(rel);
      const stat = fs.lstatSync(path.join(sourceRoot, rel));
      if (stat.isSymbolicLink()) throw new Error("Skill symlinks are rejected.");
      if (stat.isDirectory()) { walk(rel, depth + 1); continue; }
      if (!stat.isFile() || !/\.(?:js|cjs|mjs|json|md|txt)$/i.test(rel) || stat.size > MAX_SKILL_FILE_BYTES || stat.size < 1) throw new Error("Skill contains an oversized, empty, binary, or unsupported file.");
      total += stat.size; if (total > MAX_SKILL_BYTES) throw new Error("Skill source byte limit exceeded.");
      const bytes = fs.readFileSync(path.join(sourceRoot, rel));
      const after = fs.lstatSync(path.join(sourceRoot, rel));
      if (!after.isFile() || after.size !== bytes.length || !bytes.equals(fs.readFileSync(path.join(sourceRoot, rel)))) throw new Error("Skill source changed during inspection.");
      files.push({ path: rel, bytes, size: bytes.length, sha256: sha256(bytes) });
    }
  }
  walk("", 0);
  const manifestFile = files.find(file => file.path === "skill.json" || file.path === "ryze-skill.json");
  if (!manifestFile) throw new Error("Skill must contain skill.json or ryze-skill.json at its root.");
  const raw = JSON.parse(manifestFile.bytes.toString("utf8")) as unknown;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || canonicalJson(raw).length > 12000) throw new Error("Skill manifest must be bounded structured JSON.");
  const manifest = parseManifest(raw as Record<string, unknown>);
  const findings: ExecutableSkillFinding[] = [];
  const allFiles = new Set(files.map(file => file.path));
  for (const location of [manifest.entrypoint, manifest.testCommand[1]]) {
    try { const rel = assertSafeRelative(location); if (!allFiles.has(rel)) { findings.push({ code: "declared_file_missing", severity: "high", message: "Declared skill file is missing.", file: rel }); } } catch { findings.push({ code: "path_rejected", severity: "high", message: "Declared workspace path is invalid." }); }
  }
  const packageFile = files.find(file => file.path === "package.json");
  if (packageFile) {
    try {
      const pkg = JSON.parse(packageFile.bytes.toString("utf8")) as Record<string, unknown>;
      for (const key of ["scripts", "bin", "optionalDependencies"]) if (pkg[key]) findings.push({ code: "package_install_hook_rejected", severity: "critical", message: "Package installation hooks and executable package metadata are forbidden." });
      const deps = { ...(pkg.dependencies as Record<string, unknown> ?? {}), ...(pkg.devDependencies as Record<string, unknown> ?? {}) };
      if (Object.keys(deps).length) findings.push({ code: "dependency_installation_required", severity: "high", message: "External npm dependencies cannot be installed or fetched by this boundary." });
    } catch { findings.push({ code: "package_manifest_invalid", severity: "critical", message: "package.json is invalid JSON." }); }
  }
  const jsFiles = files.filter(file => /\.(?:js|cjs|mjs)$/.test(file.path));
  if (!jsFiles.length) findings.push({ code: "irrelevant_skill", severity: "high", message: "No executable JavaScript implementation is present." });
  const visited = new Set<string>();
  const queue = [...jsFiles];
  while (queue.length) {
    const file = queue.shift()!;
    if (visited.has(file.path)) continue;
    visited.add(file.path);
    for (const dependency of analyzeFile(file.path, file.bytes.toString("utf8"), manifest, findings)) {
      if (!allFiles.has(dependency)) findings.push({ code: "dependency_missing", severity: "high", message: "Local dependency is missing.", file: dependency });
      else { const child = files.find(item => item.path === dependency); if (child) queue.push(child); }
    }
  }
  for (const file of files.filter(file => file.path.endsWith(".json") && file !== manifestFile && file !== packageFile)) {
    try { JSON.parse(file.bytes.toString("utf8")); } catch { findings.push({ code: "invalid_json_resource", severity: "high", message: "A JSON resource is invalid.", file: file.path }); }
  }
  const metadataValues = [manifest.name, manifest.version, manifest.author, manifest.licence, manifest.origin];
  if (metadataValues.some(value => /(?:token|password|secret|api[_-]?key)\s*[:=]\s*\S{6,}/i.test(value) || /^[A-Za-z0-9+/=]{256,}$/.test(value))) findings.push({ code: "secret_like_metadata", severity: "critical", message: "Skill provenance metadata appears to contain a credential or encoded secret." });
  if (!manifest.permissions.includes("L0_READ")) findings.push({ code: "read_permission_required", severity: "high", message: "Executable skills must declare L0_READ for bounded input access." });
  const fileListing = files.map(file => ({ path: file.path, size: file.size, sha256: file.sha256 }));
  const contentDigest = digest(fileListing);
  const manifestDigest = digest(manifest);
  const permissionsDigestValue = permissionsDigest(manifest.permissions);
  findings.push({ code: "static_analysis_v1", severity: "info", message: "Deterministic bounded Node.js static inspection; not a proof of semantic safety." });
  const provenance = { kind: "owner-provided-local-source", sourceLabel: `owner-local:${path.basename(sourceRoot).slice(0, 80)}`, author: { declared: manifest.author, verified: false }, licence: { declared: manifest.licence, verified: false }, origin: { declared: manifest.origin, verified: false }, catalog: null, inspectedAt: new Date().toISOString(), limitations: ["Declared author/licence/origin are untrusted metadata.", "No URLs fetched; no package installation performed.", "Static analysis does not establish semantic safety."] };
  const findingsDigestValue = skillFindingsDigest(contentDigest, manifestDigest, findings, provenance);
  return {
    sourceRoot, sourceLabel: `owner-local:${path.basename(sourceRoot).slice(0, 80)}`, manifest, files, fileListing,
    contentDigest, manifestDigest, permissionsDigest: permissionsDigestValue, findings, findingsDigest: findingsDigestValue,
    riskVerdict: findings.some(finding => finding.severity === "high" || finding.severity === "critical") ? "rejected" : "allowed",
    provenance,
  };
}
