import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { serializeBackupPackageEvidence, validateSourcePackage } from "./backupPackageBoundary";

const roots: string[] = [];
const revision = "a".repeat(40);

async function makePackage(files: Record<string, string | Buffer> = { "README.md": "synthetic package\n" }) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ryze-wp2-package-"));
  roots.push(root);
  const entries: Array<Record<string, string | number>> = [];
  const directoryPaths = new Set<string>();
  for (const [relativePath, content] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const fullPath = path.join(root, relativePath);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, content);
    let parent = path.posix.dirname(relativePath);
    while (parent !== ".") {
      directoryPaths.add(parent);
      parent = path.posix.dirname(parent);
    }
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
    entries.push({ path: relativePath.replaceAll(path.sep, "/"), kind: "file", sizeBytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  for (const directoryPath of [...directoryPaths].sort()) entries.push({ path: directoryPath, kind: "directory", sizeBytes: 0 });
  entries.sort((a, b) => String(a.path).localeCompare(String(b.path)));
  await writeFile(path.join(root, "manifest.json"), JSON.stringify({
    format: "ryze-source-package-v1",
    packageId: "ryze-stage3-wp2-source-test-aaaaaaaa",
    schemaVersion: 1,
    sourceRevision: revision,
    createdAt: "2026-11-29T00:00:00.000Z",
    hashAlgorithm: "sha256",
    entries,
  }, null, 2));
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

describe("WP-2 source-package boundary", () => {
  it("accepts a valid synthetic package and emits only sanitized evidence", async () => {
    const root = await makePackage({ "README.md": "synthetic package\n", "docs/guide.md": "safe documentation\n" });
    const result = await validateSourcePackage(root);
    expect(result).toMatchObject({ validation: "PASS", reasonCode: "validated", entryCount: 3, mutationAttempted: false, normalProfileAccessed: false, liveDatabaseAccessed: false, mempalaceMode: "disabled" });
    expect(JSON.parse(serializeBackupPackageEvidence(result))).toEqual(result);
  });

  it("allows source-code references without treating them as literal secrets", async () => {
    const root = await makePackage({ "source.ts": "const key = Read-DotEnvValue;\nconst handler = protectedProcedure;\n" });
    expect((await validateSourcePackage(root)).reasonCode).toBe("validated");
  });

  it("fails closed for a missing or malformed manifest", async () => {
    const missing = await mkdtemp(path.join(os.tmpdir(), "ryze-wp2-missing-"));
    roots.push(missing);
    expect((await validateSourcePackage(missing)).reasonCode).toBe("manifest_missing");
    const malformed = await makePackage();
    await writeFile(path.join(malformed, "manifest.json"), "not json");
    expect((await validateSourcePackage(malformed)).reasonCode).toBe("manifest_malformed");
  });

  it("rejects forbidden environment, database, session, log, and archive paths", async () => {
    for (const forbidden of [".env", "data/ryze.sqlite", "telegram/data/ryze-user.session", "logs/app.log", "backup.zip"]) {
      const root = await makePackage({ [forbidden]: "synthetic forbidden sentinel\n" });
      expect((await validateSourcePackage(root)).reasonCode, forbidden).toBe("forbidden_entry");
    }
  });

  it("rejects credential-like sentinel content even when the filename is innocuous", async () => {
    const root = await makePackage({ "notes.txt": "API_KEY=0123456789abcdef\n" });
    expect((await validateSourcePackage(root)).reasonCode).toBe("forbidden_entry");
  });

  it("rejects traversal and absolute manifest paths", async () => {
    const root = await makePackage();
    const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
    manifest.entries = [{ path: "../outside.txt", kind: "file", sizeBytes: 1, sha256: "0".repeat(64) }];
    await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
    expect((await validateSourcePackage(root)).reasonCode).toBe("unsafe_path");
  });

  it("rejects unlisted files without deleting them", async () => {
    const root = await makePackage();
    await writeFile(path.join(root, "unexpected.md"), "must remain\n");
    expect((await validateSourcePackage(root)).reasonCode).toBe("unlisted_entry");
    expect(await readFile(path.join(root, "unexpected.md"), "utf8")).toBe("must remain\n");
  });

  it("allows an empty directory entry to be absent after ZIP extraction", async () => {
    const root = await makePackage({ "README.md": "safe\n" });
    const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
    manifest.entries.push({ path: "empty-directory", kind: "directory", sizeBytes: 0 });
    manifest.entries.sort((a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path));
    await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
    expect((await validateSourcePackage(root)).reasonCode).toBe("validated");
  });

  it("rejects missing and duplicate manifest entries", async () => {
    const root = await makePackage({ "README.md": "safe\n", "guide.md": "safe\n" });
    const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
    await rm(path.join(root, "guide.md"));
    await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
    expect((await validateSourcePackage(root)).reasonCode).toBe("missing_entry");
    manifest.entries = [manifest.entries[0], manifest.entries[0]];
    await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
    expect((await validateSourcePackage(root)).reasonCode).toBe("duplicate_entry");
  });

  it("rejects size and hash mismatches", async () => {
    const root = await makePackage({ "README.md": "original\n" });
    const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
    manifest.entries[0].sizeBytes += 1;
    await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
    expect((await validateSourcePackage(root)).reasonCode).toBe("size_mismatch");
    manifest.entries[0].sizeBytes -= 1;
    manifest.entries[0].sha256 = "f".repeat(64);
    await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
    expect((await validateSourcePackage(root)).reasonCode).toBe("hash_mismatch");
  });

  it("rejects an unsorted manifest and unsupported package identity", async () => {
    const root = await makePackage({ "a.md": "a\n", "b.md": "b\n" });
    const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
    manifest.entries.reverse();
    await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
    expect((await validateSourcePackage(root)).reasonCode).toBe("manifest_malformed");
    manifest.entries.reverse();
    manifest.packageId = "../unsafe";
    await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest));
    expect((await validateSourcePackage(root)).reasonCode).toBe("manifest_malformed");
  });

  it("rejects relative and sensitive-profile package roots before reading them", async () => {
    expect((await validateSourcePackage("relative/package")).reasonCode).toBe("outside_disposable_root");
    expect((await validateSourcePackage("/home/ubuntu/RyzeFramework")).reasonCode).toBe("forbidden_profile_access");
  });

  it("rejects symlink entries without following them", async () => {
    const root = await makePackage();
    const target = path.join(root, "outside.txt");
    await writeFile(target, "outside\n");
    await symlink(target, path.join(root, "linked.txt"));
    expect((await validateSourcePackage(root)).reasonCode).toBe("unsafe_path");
  });

  it("does not inspect private backup or live-profile paths", async () => {
    expect((await validateSourcePackage("/home/ubuntu/RyzeFramework/data")).reasonCode).toBe("forbidden_profile_access");
    expect((await validateSourcePackage("/home/ubuntu/RyzeFramework-backups")).reasonCode).toBe("forbidden_profile_access");
  });
});
