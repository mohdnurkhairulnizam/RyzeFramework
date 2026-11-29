import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";

export const SOURCE_PACKAGE_FORMAT = "ryze-source-package-v1" as const;
export const SOURCE_PACKAGE_SCHEMA_VERSION = 1 as const;
export const SOURCE_PACKAGE_HASH_ALGORITHM = "sha256" as const;

export type BackupPackageReasonCode =
  | "validated"
  | "manifest_missing"
  | "manifest_malformed"
  | "unsafe_path"
  | "forbidden_entry"
  | "unlisted_entry"
  | "duplicate_entry"
  | "missing_entry"
  | "hash_mismatch"
  | "size_mismatch"
  | "outside_disposable_root"
  | "forbidden_profile_access"
  | "cleanup_failed"
  | "runtime_error";

export type BackupPackageEvidence = {
  schemaVersion: 1;
  packageKind: "source-package";
  packageId: string | null;
  sourceRevision: string | null;
  hashAlgorithm: "sha256";
  validation: "PASS" | "FAIL";
  reasonCode: BackupPackageReasonCode;
  entryCount: number;
  forbiddenEntryCount: number;
  unlistedEntryCount: number;
  hashMismatchCount: number;
  mutationAttempted: false;
  normalProfileAccessed: false;
  liveDatabaseAccessed: false;
  privateBackupAccessed: false;
  telegramSessionAccessed: false;
  mempalaceMode: "disabled";
  temporaryWorkspaceCleaned: true;
};

type ManifestEntry = {
  path: string;
  kind: "file" | "directory";
  sizeBytes: number;
  sha256?: string;
};

type SourcePackageManifest = {
  format: typeof SOURCE_PACKAGE_FORMAT;
  packageId: string;
  schemaVersion: typeof SOURCE_PACKAGE_SCHEMA_VERSION;
  sourceRevision: string;
  createdAt: string;
  hashAlgorithm: typeof SOURCE_PACKAGE_HASH_ALGORITHM;
  entries: ManifestEntry[];
};

type PackageFailure = {
  code: BackupPackageReasonCode;
  entryCount?: number;
  forbiddenEntryCount?: number;
  unlistedEntryCount?: number;
  hashMismatchCount?: number;
};

type ActualEntry = {
  relativePath: string;
  kind: "file" | "directory";
  sizeBytes: number;
  sha256?: string;
  sensitive?: boolean;
};

const forbiddenPathPatterns = [
  /(^|\/)(?:\.env(?:\..*)?|app\.env|worker\.env)$/i,
  /(^|\/)(?:data|local-storage|logs|coverage|\.git|node_modules|\.pnpm-store|dist|tmp|temp)(\/|$)/i,
  /(^|\/)(?:ryze\.sqlite(?:-.+)?|[^/]+\.(?:sqlite|sqlite3|db|bak|log|zip|7z))$/i,
  /(^|\/)(?:[^/]+\.session(?:-.+)?|telegram(?:\/|$))/i,
  /(^|\/)(?:ryzeframework-backups|backups?|restore-snapshots?)(\/|$)/i,
  /(^|\/)(?:credentials?|secrets?|tokens?|api[-_]?keys?)(?:\.[^/]*)?$/i,
];

const secretLiteralPattern = /(?:api[-_]?key|access[-_]?token|password|secret|private[-_]?key)\s*=\s*(?:"[^"\r\n]{16,}"|'[^'\r\n]{16,}'|(?=[A-Za-z0-9+/=_-]*[0-9+/=_])[A-Za-z0-9+/=_-]{16,}|(?=[a-z]{16,}(?:\s|$))[a-z]{16,})|(?:api[-_]?key|access[-_]?token|password|secret|private[-_]?key)\s*:\s*(?:"[^"\r\n]{16,}"|'[^'\r\n]{16,}')/i;
const sourceRevisionPattern = /^[0-9a-f]{40}$/;
const packageIdPattern = /^[a-z0-9][a-z0-9-]{2,120}$/;
const sha256Pattern = /^[0-9a-f]{64}$/;

function emptyEvidence(overrides: Partial<BackupPackageEvidence> = {}): BackupPackageEvidence {
  return {
    schemaVersion: 1,
    packageKind: "source-package",
    packageId: null,
    sourceRevision: null,
    hashAlgorithm: "sha256",
    validation: "FAIL",
    reasonCode: "runtime_error",
    entryCount: 0,
    forbiddenEntryCount: 0,
    unlistedEntryCount: 0,
    hashMismatchCount: 0,
    mutationAttempted: false,
    normalProfileAccessed: false,
    liveDatabaseAccessed: false,
    privateBackupAccessed: false,
    telegramSessionAccessed: false,
    mempalaceMode: "disabled",
    temporaryWorkspaceCleaned: true,
    ...overrides,
  };
}

function fail(failure: PackageFailure, manifest?: Partial<SourcePackageManifest>): BackupPackageEvidence {
  return emptyEvidence({
    packageId: manifest?.packageId ?? null,
    sourceRevision: manifest?.sourceRevision ?? null,
    reasonCode: failure.code,
    entryCount: failure.entryCount ?? 0,
    forbiddenEntryCount: failure.forbiddenEntryCount ?? 0,
    unlistedEntryCount: failure.unlistedEntryCount ?? 0,
    hashMismatchCount: failure.hashMismatchCount ?? 0,
  });
}

function normalizeRelativePath(value: string): string | null {
  if (!value || value.includes("\0") || value.includes("\\")) return null;
  const normalized = path.posix.normalize(value);
  if (normalized === "." || normalized.startsWith("../") || normalized.includes("/../") || normalized.startsWith("/")) return null;
  if (normalized !== value || value.includes(":")) return null;
  return normalized;
}

function isForbiddenPath(relativePath: string): boolean {
  return forbiddenPathPatterns.some(pattern => pattern.test(relativePath));
}

function isSensitiveRoot(root: string): boolean {
  const normalized = root.replaceAll("\\", "/").toLowerCase();
  return (
    /(^|\/)ryzeframework(\/|$)/.test(normalized) ||
    normalized.includes("/appdata/local/ryzeframework") ||
    normalized.includes("/appdata/local/programs/ryzeframework") ||
    normalized.includes("/documents/ryzeframework-backups") ||
    normalized.includes("/ryzeframework-backups")
  );
}

function validateManifest(value: unknown): SourcePackageManifest | PackageFailure {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { code: "manifest_malformed" };
  const manifest = value as Record<string, unknown>;
  if (manifest.format !== SOURCE_PACKAGE_FORMAT || manifest.schemaVersion !== SOURCE_PACKAGE_SCHEMA_VERSION || manifest.hashAlgorithm !== SOURCE_PACKAGE_HASH_ALGORITHM) {
    return { code: "manifest_malformed" };
  }
  if (typeof manifest.packageId !== "string" || !packageIdPattern.test(manifest.packageId)) return { code: "manifest_malformed" };
  if (typeof manifest.sourceRevision !== "string" || !sourceRevisionPattern.test(manifest.sourceRevision)) return { code: "manifest_malformed" };
  if (typeof manifest.createdAt !== "string" || Number.isNaN(Date.parse(manifest.createdAt))) return { code: "manifest_malformed" };
  if (!Array.isArray(manifest.entries)) return { code: "manifest_malformed" };

  const entries: ManifestEntry[] = [];
  const seen = new Set<string>();
  for (const raw of manifest.entries) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { code: "manifest_malformed" };
    const entry = raw as Record<string, unknown>;
    if (typeof entry.path !== "string" || !normalizeRelativePath(entry.path)) return { code: "unsafe_path" };
    if (entry.path === "manifest.json") return { code: "manifest_malformed" };
    if (seen.has(entry.path)) return { code: "duplicate_entry" };
    seen.add(entry.path);
    if (entry.kind !== "file" && entry.kind !== "directory") return { code: "manifest_malformed" };
    if (typeof entry.sizeBytes !== "number" || !Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 0) return { code: "manifest_malformed" };
    if (entry.kind === "file" && (typeof entry.sha256 !== "string" || !sha256Pattern.test(entry.sha256))) return { code: "manifest_malformed" };
    if (entry.kind === "directory" && entry.sha256 !== undefined) return { code: "manifest_malformed" };
    entries.push({
      path: entry.path,
      kind: entry.kind,
      sizeBytes: entry.sizeBytes,
      ...(entry.kind === "file" ? { sha256: entry.sha256 as string } : {}),
    });
  }
  const paths = entries.map(entry => entry.path);
  if (paths.some((entryPath, index) => index > 0 && paths[index - 1].localeCompare(entryPath) > 0)) return { code: "manifest_malformed" };
  return {
    format: SOURCE_PACKAGE_FORMAT,
    packageId: manifest.packageId,
    schemaVersion: SOURCE_PACKAGE_SCHEMA_VERSION,
    sourceRevision: manifest.sourceRevision,
    createdAt: manifest.createdAt,
    hashAlgorithm: SOURCE_PACKAGE_HASH_ALGORITHM,
    entries,
  };
}

async function hashFile(filePath: string): Promise<{ sizeBytes: number; sha256: string; sensitive: boolean }> {
  const bytes = await readFile(filePath);
  const text = bytes.length <= 1024 * 1024 ? bytes.toString("utf8") : "";
  return {
    sizeBytes: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sensitive: text.length > 0 && secretLiteralPattern.test(text),
  };
}

async function collectEntries(root: string, current = ""): Promise<ActualEntry[]> {
  const directory = path.join(root, current);
  const children = await readdir(directory, { withFileTypes: true });
  const entries: ActualEntry[] = [];
  for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
    const relativePath = current ? `${current}/${child.name}` : child.name;
    if (!current && child.name === "manifest.json") continue;
    if (!normalizeRelativePath(relativePath)) throw { code: "unsafe_path" } satisfies PackageFailure;
    const fullPath = path.join(root, relativePath);
    const info = await lstat(fullPath);
    if (info.isSymbolicLink() || info.isBlockDevice() || info.isCharacterDevice() || info.isSocket()) throw { code: "unsafe_path" } satisfies PackageFailure;
    if (info.isDirectory()) {
      entries.push({ relativePath, kind: "directory", sizeBytes: 0 });
      entries.push(...await collectEntries(root, relativePath));
    } else if (info.isFile()) {
      const hashed = await hashFile(fullPath);
      entries.push({ relativePath, kind: "file", ...hashed });
    } else {
      throw { code: "unsafe_path" } satisfies PackageFailure;
    }
  }
  return entries;
}

export async function validateSourcePackage(packageRoot: string): Promise<BackupPackageEvidence> {
  if (!path.isAbsolute(packageRoot)) return fail({ code: "outside_disposable_root" });
  if (isSensitiveRoot(packageRoot)) return fail({ code: "forbidden_profile_access" });
  try {
    const manifestPath = path.join(packageRoot, "manifest.json");
    const manifestInfo = await lstat(manifestPath).catch(() => null);
    if (!manifestInfo?.isFile()) return fail({ code: "manifest_missing" });
    const parsed = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;
    const manifestResult = validateManifest(parsed);
    if ("code" in manifestResult) return fail(manifestResult);
    const manifest = manifestResult;
    const actualEntries = await collectEntries(packageRoot);
    const forbiddenEntries = actualEntries.filter(entry => isForbiddenPath(entry.relativePath) || (entry.kind === "file" && entry.sensitive));
    if (forbiddenEntries.length > 0) return fail({ code: "forbidden_entry", entryCount: actualEntries.length, forbiddenEntryCount: forbiddenEntries.length }, manifest);

    const expected = new Map(manifest.entries.map(entry => [entry.path, entry]));
    const actual = new Map(actualEntries.map(entry => [entry.relativePath, entry]));
    const unlisted = actualEntries.filter(entry => !expected.has(entry.relativePath));
    if (unlisted.length > 0) return fail({ code: "unlisted_entry", entryCount: actualEntries.length, unlistedEntryCount: unlisted.length }, manifest);
    const missingFiles = manifest.entries.filter(entry => entry.kind === "file" && !actual.has(entry.path));
    if (missingFiles.length > 0) return fail({ code: "missing_entry", entryCount: actualEntries.length }, manifest);

    let hashMismatchCount = 0;
    let sizeMismatch = false;
    for (const entry of manifest.entries) {
      const observed = actual.get(entry.path);
      if (!observed && entry.kind === "directory") continue;
      if (!observed) return fail({ code: "missing_entry", entryCount: actualEntries.length }, manifest);
      if (observed.kind !== entry.kind) return fail({ code: "manifest_malformed", entryCount: actualEntries.length }, manifest);
      if (observed.sizeBytes !== entry.sizeBytes) sizeMismatch = true;
      if (entry.kind === "file" && observed.sha256 !== entry.sha256) hashMismatchCount += 1;
    }
    if (sizeMismatch) return fail({ code: "size_mismatch", entryCount: actualEntries.length, hashMismatchCount }, manifest);
    if (hashMismatchCount > 0) return fail({ code: "hash_mismatch", entryCount: actualEntries.length, hashMismatchCount }, manifest);

    return {
      ...emptyEvidence({
        packageId: manifest.packageId,
        sourceRevision: manifest.sourceRevision,
        validation: "PASS",
        reasonCode: "validated",
        entryCount: actualEntries.length,
      }),
    };
  } catch (error) {
    if (error instanceof SyntaxError) return fail({ code: "manifest_malformed" });
    if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
      return fail({ code: error.code as BackupPackageReasonCode });
    }
    return fail({ code: "runtime_error" });
  }
}

export function serializeBackupPackageEvidence(evidence: BackupPackageEvidence): string {
  return `${JSON.stringify(evidence, null, 2)}\n`;
}
