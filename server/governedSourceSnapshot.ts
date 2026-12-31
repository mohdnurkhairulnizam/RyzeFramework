import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { validateWorkspaceRelativePath } from "./governedOpenCodeWorkspace";
import { resolveConfiguredGovernedSource } from "./governedSourceConfig";

const revisionPattern = /^[0-9a-f]{40}$/;
const secretPathPattern = /(^|\/)(?:\.env(?:\.|$)|.*(?:secret|credential|token|password|private.?key).*|node_modules|dist|\.git|__pycache__|.*\.sqlite(?:3)?$|.*\.log$)(\/|$)/i;
const MAX_FILES = 4096;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;

export type ApprovedSourceSnapshot = {
  snapshotId: string;
  repositoryRoot: string;
  commit: string;
  tree: string;
  manifestSha256: string;
  files: Array<{ path: string; bytes: number; sha256: string }>;
  excludedPolicy: string;
};

function runGit(repositoryRoot: string, args: string[]) {
  return execFileSync("git", ["-C", repositoryRoot, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function assertRepositoryRoot(repositoryRoot: string) {
  const root = path.resolve(repositoryRoot);
  if (!fs.statSync(root).isDirectory()) throw new Error("Approved source repository is unavailable.");
  if (runGit(root, ["rev-parse", "--is-inside-work-tree"]) !== "true") throw new Error("Approved source is not a Git worktree.");
  return root;
}

function assertCommit(repositoryRoot: string, commit: string) {
  if (!revisionPattern.test(commit)) throw new Error("Approved source snapshot must identify a full Git commit SHA.");
  const resolved = runGit(repositoryRoot, ["rev-parse", `${commit}^{commit}`]);
  if (resolved !== commit) throw new Error("Approved source commit could not be verified.");
  return runGit(repositoryRoot, ["rev-parse", `${commit}^{tree}`]);
}

function listFiles(repositoryRoot: string, commit: string) {
  const output = execFileSync("git", ["-C", repositoryRoot, "ls-tree", "-r", "-z", commit], { encoding: "buffer" }).toString("utf8");
  const files: string[] = [];
  for (const entry of output.split("\0").filter(Boolean)) {
    const match = entry.match(/^([0-9]{6}) (blob|tree|commit) [0-9a-f]{40}\t(.+)$/);
    // Git mode 100755 is still a regular file (executable bit only). Reject
    // symlinks (120000), submodules and non-blob entries, but preserve scripts
    // needed by build/test workflows as ordinary snapshot content.
    if (!match || !["100644", "100755"].includes(match[1]!) || match[2] !== "blob") throw new Error("Approved source snapshot contains a non-regular file.");
    files.push(match[3]!);
  }
  if (files.length > MAX_FILES) throw new Error("Approved source snapshot contains too many files.");
  return files.filter((value) => !secretPathPattern.test(value)).map(validateWorkspaceRelativePath);
}

export function inspectApprovedGitSnapshot(input: { repositoryRoot: string; commit: string; snapshotId: string }): ApprovedSourceSnapshot {
  const repositoryRoot = assertRepositoryRoot(input.repositoryRoot);
  const tree = assertCommit(repositoryRoot, input.commit);
  if (!/^[A-Za-z0-9_-]{8,120}$/.test(input.snapshotId)) throw new Error("Invalid source snapshot identifier.");
  const files: ApprovedSourceSnapshot["files"] = [];
  let total = 0;
  for (const relative of listFiles(repositoryRoot, input.commit)) {
    const bytes = execFileSync("git", ["-C", repositoryRoot, "show", `${input.commit}:${relative}`]);
    if (bytes.length > MAX_FILE_BYTES || (total += bytes.length) > MAX_TOTAL_BYTES) throw new Error("Approved source snapshot exceeds governed size limits.");
    files.push({ path: relative, bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") });
  }
  const manifestSha256 = crypto.createHash("sha256").update(JSON.stringify(files)).digest("hex");
  return { snapshotId: input.snapshotId, repositoryRoot, commit: input.commit, tree, manifestSha256, files, excludedPolicy: "secret-runtime-v1" };
}

export function inspectConfiguredApprovedGitSnapshot(input: { snapshotId: string; source?: { repositoryRoot?: string; commit?: string; tree?: string } }) {
  const configured = resolveConfiguredGovernedSource(input.source ?? {});
  return inspectApprovedGitSnapshot({ repositoryRoot: configured.repositoryRoot, commit: configured.commit, snapshotId: input.snapshotId });
}

function inside(root: string, relative: string) {
  const target = path.resolve(root, relative);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error("Snapshot path escaped the governed workspace.");
  return target;
}

export function materializeApprovedGitSnapshot(input: { snapshot: ApprovedSourceSnapshot; workspaceRoot: string; allowedPaths: string[] }) {
  const root = path.resolve(input.workspaceRoot);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const allowed = new Set(input.allowedPaths.map(validateWorkspaceRelativePath));
  const materialized: ApprovedSourceSnapshot["files"] = [];
  for (const file of input.snapshot.files) {
    if (!allowed.has(file.path) && !Array.from(allowed).some((prefix) => file.path.startsWith(`${prefix}/`))) continue;
    const target = inside(root, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const bytes = execFileSync("git", ["-C", input.snapshot.repositoryRoot, "show", `${input.snapshot.commit}:${file.path}`]);
    if (bytes.length !== file.bytes || crypto.createHash("sha256").update(bytes).digest("hex") !== file.sha256) throw new Error("Approved source content changed during materialization.");
    try {
      fs.writeFileSync(target, bytes, { mode: 0o600, flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = fs.lstatSync(target);
      if (!existing.isFile() || existing.isSymbolicLink()) throw new Error("Existing snapshot path is not a regular file.");
      const existingBytes = fs.readFileSync(target);
      if (existingBytes.length !== file.bytes || crypto.createHash("sha256").update(existingBytes).digest("hex") !== file.sha256) {
        throw new Error("Existing workspace file differs from the approved source snapshot.");
      }
    }
    materialized.push(file);
  }
  const manifest = { version: "approved-source-snapshot-v1", snapshotId: input.snapshot.snapshotId, commit: input.snapshot.commit, tree: input.snapshot.tree, manifestSha256: input.snapshot.manifestSha256, files: materialized, excludedPolicy: input.snapshot.excludedPolicy };
  const manifestPath = path.join(root, "source-manifest.json");
  const manifestBytes = `${JSON.stringify(manifest, null, 2)}\n`;
  try {
    fs.writeFileSync(manifestPath, manifestBytes, { encoding: "utf8", mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = fs.lstatSync(manifestPath);
    if (!existing.isFile() || existing.isSymbolicLink() || fs.readFileSync(manifestPath, "utf8") !== manifestBytes) {
      throw new Error("Existing workspace manifest differs from the approved source snapshot.");
    }
  }
  return { root, materialized, manifestSha256: crypto.createHash("sha256").update(JSON.stringify(materialized)).digest("hex") };
}
