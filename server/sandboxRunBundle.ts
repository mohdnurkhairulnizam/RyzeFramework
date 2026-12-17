import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalJson, digest, sha256, type ExecutableSkillManifest } from "./governedExecutableSkillInspection";
import { assertSafeRevisionPath, type ExecutableSkillRevision } from "./governedExecutableSkillStore";

export const RUN_BUNDLE_VERSION = "ryze-executable-skill-run-bundle-v1" as const;
const MAX_INPUT_BYTES = 16 * 1024;
const MAX_REQUEST_BYTES = 16 * 1024;

type ApprovalBinding = {
  ownerId: number;
  skillId: string;
  revisionId: string;
  contentDigest: string;
  permissionsDigest: string;
  findingsDigest: string;
  approvalId: string;
};

type RunBundleRequest = {
  phase: "test" | "run";
  ownerId: number;
  skillId: string;
  revisionId: string;
  stageId: string;
  entrypoint: string;
  testCommand?: string[];
  runArgs?: string[];
  outputFile: string;
  sourceDigest: string;
  manifestDigest: string;
  permissionsDigest: string;
  findingsDigest: string;
  inputDigest: string;
};

export type ExecutableSkillRunBundle = {
  root: string;
  sourceDir: string;
  inputFile: string;
  approvalBindingFile: string;
  runRequestFile: string;
  bundleDigest: string;
  cleanup: () => void;
};

function writeImmutable(file: string, bytes: string | Buffer) {
  fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o400 });
}

function assertJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Executable skill input must be a JSON object.");
  const serialized = JSON.stringify(value);
  if (!serialized || Buffer.byteLength(serialized, "utf8") > MAX_INPUT_BYTES) throw new Error("Executable skill input exceeds the bounded JSON size.");
  const parsed = JSON.parse(serialized) as Record<string, unknown>;
  const check = (item: unknown, depth: number) => {
    if (depth > 16) throw new Error("Executable skill input nesting exceeds limit.");
    if (Array.isArray(item)) {
      if (item.length > 100) throw new Error("Executable skill input array exceeds limit.");
      item.forEach(child => check(child, depth + 1));
    } else if (item && typeof item === "object") {
      for (const [key, child] of Object.entries(item)) {
        if (["__proto__", "constructor", "prototype"].includes(key)) throw new Error("Executable skill input contains a forbidden object key.");
        check(child, depth + 1);
      }
    }
  };
  check(parsed, 0);
  return parsed;
}

function bundleFiles(root: string): Array<{ path: string; size: number; sha256: string }> {
  const files: Array<{ path: string; size: number; sha256: string }> = [];
  const walk = (current: string, relative: string) => {
    for (const name of fs.readdirSync(current).sort()) {
      const absolute = path.join(current, name);
      const rel = relative ? `${relative}/${name}` : name;
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) throw new Error("Executable skill run bundle cannot contain symlinks.");
      if (stat.isDirectory()) walk(absolute, rel);
      else if (stat.isFile()) {
        const bytes = fs.readFileSync(absolute);
        files.push({ path: rel, size: bytes.length, sha256: sha256(bytes) });
      } else throw new Error("Executable skill run bundle contains a non-regular file.");
    }
  };
  walk(root, "");
  return files;
}

function copyRevisionSource(revision: Pick<ExecutableSkillRevision, "stagedDir" | "fileListing">, sourceDir: string) {
  for (const listed of revision.fileListing) {
    assertSafeRevisionPath(listed.path);
    const source = path.join(revision.stagedDir, listed.path);
    const target = path.join(sourceDir, listed.path);
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== listed.size) throw new Error("Executable skill staged source changed while creating the run bundle.");
    const bytes = fs.readFileSync(source);
    if (sha256(bytes) !== listed.sha256) throw new Error("Executable skill staged source digest changed while creating the run bundle.");
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    writeImmutable(target, bytes);
  }
}

function removeBundle(root: string) {
  if (!fs.existsSync(root)) return;
  const makeWritable = (current: string) => {
    fs.chmodSync(current, 0o700);
    for (const name of fs.readdirSync(current)) {
      const target = path.join(current, name);
      if (fs.lstatSync(target).isDirectory()) makeWritable(target);
      else fs.chmodSync(target, 0o600);
    }
  };
  makeWritable(root);
  fs.rmSync(root, { recursive: true, force: true });
}

/**
 * Materializes the exact approved inputs and source needed by a future worker.
 * The returned root is temporary and must be destroyed after evidence is sealed.
 */
export function createExecutableSkillRunBundle(input: {
  revision: Pick<ExecutableSkillRevision, "ownerId" | "skillId" | "revisionId" | "stageId" | "stagedDir" | "manifest" | "contentDigest" | "manifestDigest" | "permissionsDigest" | "findingsDigest" | "fileListing">;
  phase: "test" | "run";
  input: unknown;
  approvalBinding: ApprovalBinding;
  tempRoot?: string;
}): ExecutableSkillRunBundle {
  const { revision } = input;
  if (revision.ownerId !== input.approvalBinding.ownerId || revision.skillId !== input.approvalBinding.skillId || revision.revisionId !== input.approvalBinding.revisionId) throw new Error("Executable skill approval binding does not match the revision.");
  if (revision.contentDigest !== input.approvalBinding.contentDigest || revision.permissionsDigest !== input.approvalBinding.permissionsDigest || revision.findingsDigest !== input.approvalBinding.findingsDigest) throw new Error("Executable skill approval binding does not match immutable revision digests.");
  if (!input.approvalBinding.approvalId || input.approvalBinding.approvalId.length > 160) throw new Error("Executable skill approval binding is missing a bounded approval id.");
  const parsedInput = assertJsonObject(input.input);
  const rootParent = path.resolve(input.tempRoot ?? os.tmpdir());
  if (!fs.existsSync(rootParent) || !fs.statSync(rootParent).isDirectory() || fs.lstatSync(rootParent).isSymbolicLink()) throw new Error("Executable skill run-bundle parent must be a real directory.");
  const root = fs.mkdtempSync(path.join(rootParent, "ryze-skill-bundle-"));
  const sourceDir = path.join(root, "source");
  fs.mkdirSync(sourceDir, { recursive: true, mode: 0o700 });
  try {
    copyRevisionSource(revision, sourceDir);
    writeImmutable(path.join(root, "manifest.json"), `${canonicalJson(revision.manifest)}\n`);
    const inputBytes = Buffer.from(`${canonicalJson(parsedInput)}\n`, "utf8");
    if (inputBytes.length > MAX_INPUT_BYTES) throw new Error("Executable skill input exceeds the bounded JSON size.");
    writeImmutable(path.join(root, "input.json"), inputBytes);
    writeImmutable(path.join(root, "approval-binding.json"), `${canonicalJson(input.approvalBinding)}\n`);
    const runRequest: RunBundleRequest = {
      phase: input.phase,
      ownerId: revision.ownerId,
      skillId: revision.skillId,
      revisionId: revision.revisionId,
      stageId: revision.stageId,
      entrypoint: revision.manifest.entrypoint,
      ...(input.phase === "test" ? { testCommand: [...revision.manifest.testCommand] } : { runArgs: Array.isArray(revision.manifest.runArgs) ? [...revision.manifest.runArgs] : [] }),
      outputFile: revision.manifest.outputFile,
      sourceDigest: revision.contentDigest,
      manifestDigest: revision.manifestDigest,
      permissionsDigest: revision.permissionsDigest,
      findingsDigest: revision.findingsDigest,
      inputDigest: sha256(inputBytes),
    };
    const requestBytes = Buffer.from(`${canonicalJson(runRequest)}\n`, "utf8");
    if (requestBytes.length > MAX_REQUEST_BYTES) throw new Error("Executable skill run request exceeds the bounded JSON size.");
    writeImmutable(path.join(root, "run-request.json"), requestBytes);
    const bundleDigest = digest({ version: RUN_BUNDLE_VERSION, files: bundleFiles(root) });
    fs.chmodSync(sourceDir, 0o500);
    fs.chmodSync(root, 0o500);
    return {
      root,
      sourceDir,
      inputFile: path.join(root, "input.json"),
      approvalBindingFile: path.join(root, "approval-binding.json"),
      runRequestFile: path.join(root, "run-request.json"),
      bundleDigest,
      cleanup: () => removeBundle(root),
    };
  } catch (error) {
    removeBundle(root);
    throw error;
  }
}

export function executableSkillProviderSupports(capabilities: {
  supportsJavaScriptRuntime?: boolean;
  supportsNetworkDeniedProbe?: boolean;
  supportsReadOnlySource?: boolean;
  supportsDedicatedWritableOutput?: boolean;
  supportsCancellation?: boolean;
} | undefined): boolean {
  return capabilities?.supportsJavaScriptRuntime === true
    && capabilities.supportsNetworkDeniedProbe === true
    && capabilities.supportsReadOnlySource === true
    && capabilities.supportsDedicatedWritableOutput === true
    && capabilities.supportsCancellation === true;
}

export type { ApprovalBinding as ExecutableSkillRunBundleApprovalBinding, RunBundleRequest as ExecutableSkillRunRequest };
