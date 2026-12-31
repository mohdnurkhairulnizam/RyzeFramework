import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { inspectApprovedGitSnapshot, materializeApprovedGitSnapshot } from "./governedSourceSnapshot";

const roots: string[] = [];
const makeRepo = () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ryze-source-snapshot-")); roots.push(root);
  execFileSync("git", ["-C", root, "init", "-q"]);
  execFileSync("git", ["-C", root, "config", "user.email", "test@example.invalid"]);
  execFileSync("git", ["-C", root, "config", "user.name", "Ryze Test"]);
  mkdirSync(path.join(root, "src")); writeFileSync(path.join(root, "src", "safe.ts"), "export const safe = true;\n");
  writeFileSync(path.join(root, ".env"), "SECRET=never-materialize\n");
  execFileSync("git", ["-C", root, "add", "."]); execFileSync("git", ["-C", root, "commit", "-qm", "synthetic snapshot"]);
  return root;
};
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe("approved immutable Git source snapshots", () => {
  it("materializes committed regular files and excludes secrets without changing the source", () => {
    const repo = makeRepo();
    const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const snapshot = inspectApprovedGitSnapshot({ repositoryRoot: repo, commit, snapshotId: "snapshot_test_1" });
    expect(snapshot.files.map(file => file.path)).toContain("src/safe.ts");
    expect(snapshot.files.map(file => file.path)).not.toContain(".env");
    const workspace = mkdtempSync(path.join(os.tmpdir(), "ryze-source-workspace-")); roots.push(workspace);
    const result = materializeApprovedGitSnapshot({ snapshot, workspaceRoot: workspace, allowedPaths: ["src"] });
    expect(readFileSync(path.join(workspace, "src", "safe.ts"), "utf8")).toContain("safe = true");
    expect(result.materialized).toHaveLength(1);
    expect(readFileSync(path.join(repo, "src", "safe.ts"), "utf8")).toContain("safe = true");
  });

  it("accepts executable regular Git blobs while still treating them as file content", () => {
    const repo = makeRepo();
    const script = path.join(repo, "scripts", "check.sh");
    mkdirSync(path.dirname(script), { recursive: true });
    writeFileSync(script, "#!/bin/sh\necho safe\n");
    chmodSync(script, 0o755);
    execFileSync("git", ["-C", repo, "add", "scripts/check.sh"]);
    execFileSync("git", ["-C", repo, "commit", "-qm", "executable regular file"]);
    const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const snapshot = inspectApprovedGitSnapshot({ repositoryRoot: repo, commit, snapshotId: "snapshot_exec_1" });
    expect(snapshot.files.map(file => file.path)).toContain("scripts/check.sh");
    const workspace = mkdtempSync(path.join(os.tmpdir(), "ryze-source-workspace-exec-")); roots.push(workspace);
    materializeApprovedGitSnapshot({ snapshot, workspaceRoot: workspace, allowedPaths: ["scripts"] });
    expect(readFileSync(path.join(workspace, "scripts", "check.sh"), "utf8")).toContain("echo safe");
  });

  it("accepts only exact pre-existing regular files and never overwrites mismatched workspace data", () => {
    const repo = makeRepo();
    const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const snapshot = inspectApprovedGitSnapshot({ repositoryRoot: repo, commit, snapshotId: "snapshot_existing_1" });
    const workspace = mkdtempSync(path.join(os.tmpdir(), "ryze-source-workspace-existing-")); roots.push(workspace);
    mkdirSync(path.join(workspace, "src"));
    writeFileSync(path.join(workspace, "src", "safe.ts"), "export const safe = true;\n", { flag: "wx" });
    expect(() => materializeApprovedGitSnapshot({ snapshot, workspaceRoot: workspace, allowedPaths: ["src"] })).not.toThrow();
    writeFileSync(path.join(workspace, "src", "safe.ts"), "owner data\n");
    expect(() => materializeApprovedGitSnapshot({ snapshot, workspaceRoot: workspace, allowedPaths: ["src"] }))
      .toThrow(/differs from the approved source snapshot/);
    expect(readFileSync(path.join(workspace, "src", "safe.ts"), "utf8")).toBe("owner data\n");
  });

  it("rejects a full commit that contains a symlink", () => {
    const repo = makeRepo(); symlinkSync("src/safe.ts", path.join(repo, "link.ts"));
    execFileSync("git", ["-C", repo, "add", "link.ts"]); execFileSync("git", ["-C", repo, "commit", "-qm", "symlink"]);
    const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    expect(() => inspectApprovedGitSnapshot({ repositoryRoot: repo, commit, snapshotId: "snapshot_test_2" })).toThrow(/non-regular/);
  });
});
