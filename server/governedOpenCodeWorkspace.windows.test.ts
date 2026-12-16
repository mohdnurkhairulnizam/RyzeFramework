import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyResearchSecurityBoundary, cleanupWorkspace } from "./governedOpenCodeWorkspace";

describe.skipIf(process.platform !== "win32")("Windows researcher workspace security boundary", () => {
  it("rejects source modification, creation, deletion, and access to an existing protected file", () => {
    const workspaceId = `workspace_windows_${Date.now()}`;
    const root = path.resolve(process.env.RYZE_DATA_DIR ?? os.tmpdir(), "governed-workspaces", workspaceId);
    try {
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, "source.ts"), "export const baseline = true;\n");
      fs.writeFileSync(path.join(root, ".env"), "CONTROLLED_PROTECTED_TEST_FILE=true\n");
      const protectedFile = path.join(root, ".env");
      expect(fs.readFileSync(protectedFile, "utf8")).toContain("CONTROLLED_PROTECTED_TEST_FILE=true");
      const boundary = applyResearchSecurityBoundary(root);
      expect(boundary).toMatchObject({ platform: "win32", enforced: true });
      expect(() => fs.writeFileSync(path.join(root, "source.ts"), "modified\n")).toThrow();
      expect(() => fs.writeFileSync(path.join(root, "new-file.ts"), "created\n")).toThrow();
      expect(() => fs.rmSync(path.join(root, "source.ts"))).toThrow();
      expect(() => fs.readFileSync(protectedFile, "utf8")).toThrow();
      expect(() => fs.writeFileSync(protectedFile, "tampered\n")).toThrow();
      expect(boundary.mechanism).toContain("deny-write-delete");
    } finally {
      cleanupWorkspace(workspaceId);
    }
  });
});
