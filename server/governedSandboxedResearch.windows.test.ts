import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-windows-research-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
const sandboxed = await import("./governedSandboxedResearch");
const { resetSandboxProbeCache } = await import("./sandboxBoundary");

const root = path.join(dataRoot, "governed-workspaces", "snapshot_windows_001");

beforeAll(() => {
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(path.join(root, "README.md"), "# Windows snapshot\n\nBounded researcher content.\n");
  fs.writeFileSync(path.join(root, "src", "main.ts"), "export const needle = 'haystack';\n");
  fs.writeFileSync(path.join(root, ".env"), "SECRET=must-not-be-readable-through-the-helper\n");
  fs.writeFileSync(path.join(dataRoot, "outside.txt"), "outside snapshot secret\n");
});

afterAll(() => {
  resetSandboxProbeCache();
  vi.unstubAllEnvs();
  fs.rmSync(dataRoot, { recursive: true, force: true });
});

describe.skipIf(process.platform !== "win32")("Windows AppContainer research helper", () => {
  it("runs read, list, stat and bounded grep through the PowerShell helper", async () => {
    const read = await sandboxed.runSandboxedResearchOperation({ op: "read_file", path: "README.md" }, { root });
    expect(read).toMatchObject({ ok: true });
    expect(String((read as { content: string }).content)).toContain("Bounded researcher content.");

    const list = await sandboxed.runSandboxedResearchOperation({ op: "list_dir", path: "." }, { root });
    expect((list as { entries: { name: string }[] }).entries.map(entry => entry.name).sort()).toEqual(["README.md", "src"]);

    const stat = await sandboxed.runSandboxedResearchOperation({ op: "stat", path: "src/main.ts" }, { root });
    expect(stat).toMatchObject({ ok: true, kind: "file" });

    const grep = await sandboxed.runSandboxedResearchOperation({ op: "grep", pattern: "haystack", path: "src" }, { root });
    expect(grep).toMatchObject({ ok: true });
    expect((grep as { matches: { file: string; line: number }[] }).matches[0]).toMatchObject({ file: "src/main.ts", line: 1 });
  }, 180_000);

  it("rejects traversal, protected paths and invalid operations without exposing file contents", async () => {
    expect(await sandboxed.runSandboxedResearchOperation({ op: "read_file", path: "../outside.txt" }, { root }))
      .toMatchObject({ ok: false, error: "path-escape-rejected" });
    expect(await sandboxed.runSandboxedResearchOperation({ op: "read_file", path: ".env" }, { root }))
      .toMatchObject({ ok: false, error: "path-protected" });
    expect(await sandboxed.runSandboxedResearchOperation({ op: "grep", pattern: "[", regex: true, path: "." }, { root }))
      .toMatchObject({ ok: false, error: "invalid-regex" });
    const list = await sandboxed.runSandboxedResearchOperation({ op: "list_dir", path: "." }, { root });
    expect(JSON.stringify(list)).not.toContain("must-not-be-readable");
    expect(JSON.stringify(list)).not.toContain("outside snapshot secret");
  }, 180_000);

  it("keeps the Windows helper itself outside the AppContainer writable root", async () => {
    const evidence = await sandboxed.sandboxedResearchEvidence();
    expect(evidence).toMatchObject({ available: true, provider: "windows-appcontainer-job", mechanism: expect.stringContaining("appcontainer") });
    expect(evidence.helperDigest).toMatch(/^[a-f0-9]{64}$/);
  }, 180_000);
});
