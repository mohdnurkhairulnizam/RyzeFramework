import { mkdtemp, readFile, realpath, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalTextArtifact } from "./localTextArtifact";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

describe("bounded local text artifact writer", () => {
  it("creates the exact requested file under a direct temporary directory and verifies its bytes", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ryze-text-artifact-"));
    roots.push(root);
    const canonicalRoot = await realpath(root);
    const result = await createLocalTextArtifact({
      tempRoot: root,
      directoryName: "Ryze-Test-002",
      fileName: "ryze-live-test-002.txt",
      content: "RYZE LIVE SMOKE TEST 002\nRevision: 20d3279\n",
    });
    expect(result.absolutePath).toBe(path.join(canonicalRoot, "Ryze-Test-002", "ryze-live-test-002.txt"));
    expect(await readFile(result.absolutePath, "utf8")).toBe("RYZE LIVE SMOKE TEST 002\nRevision: 20d3279\n");
    expect(result.bytes.toString("utf8")).toBe("RYZE LIVE SMOKE TEST 002\nRevision: 20d3279\n");
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses traversal, unsupported extensions, empty content, oversized content, and overwrite", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ryze-text-artifact-"));
    roots.push(root);
    await expect(createLocalTextArtifact({ tempRoot: root, directoryName: "../outside", fileName: "test.txt", content: "x" })).rejects.toThrow();
    await expect(createLocalTextArtifact({ tempRoot: root, fileName: "../outside.txt", content: "x" })).rejects.toThrow();
    await expect(createLocalTextArtifact({ tempRoot: root, fileName: "run.ps1", content: "x" })).rejects.toThrow();
    await expect(createLocalTextArtifact({ tempRoot: root, fileName: "empty.txt", content: " " })).rejects.toThrow();
    await expect(createLocalTextArtifact({ tempRoot: root, fileName: "large.txt", content: "x".repeat(65 * 1024) })).rejects.toThrow();
    await createLocalTextArtifact({ tempRoot: root, directoryName: "safe", fileName: "same.txt", content: "first" });
    await expect(createLocalTextArtifact({ tempRoot: root, directoryName: "safe", fileName: "same.txt", content: "second" })).rejects.toThrow();
  });

  it("rejects a symbolic-link output directory", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ryze-text-artifact-"));
    roots.push(root);
    const outside = await mkdtemp(path.join(os.tmpdir(), "ryze-text-outside-"));
    roots.push(outside);
    if (process.platform === "win32") return;
    await symlink(outside, path.join(root, "linked"), "dir");
    await expect(createLocalTextArtifact({ tempRoot: root, directoryName: "linked", fileName: "test.txt", content: "x" })).rejects.toThrow();
  });
});
