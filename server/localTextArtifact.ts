import { createHash } from "node:crypto";
import { open, lstat, mkdir, realpath, readFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const DIRECTORY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(?:txt|md|csv|json)$/i;
const MAX_TEXT_FILE_BYTES = 64 * 1024;

export type LocalTextArtifact = {
  absolutePath: string;
  bytes: Buffer;
  sha256: string;
};

/**
 * Create a text artifact only in one direct child of the OS temporary folder.
 * No path segments, shell commands, symlinks, overwrites, or executable formats
 * are accepted. The bytes are read back before success is returned.
 */
export async function createLocalTextArtifact(input: {
  directoryName?: string;
  fileName: string;
  content: string;
  tempRoot?: string;
}): Promise<LocalTextArtifact> {
  const directoryName = input.directoryName ?? "RyzeGenerated";
  if (!DIRECTORY_NAME.test(directoryName) || directoryName === "." || directoryName === "..") {
    throw new Error("The output directory must be one safe folder name inside the system temporary directory.");
  }
  if (!FILE_NAME.test(input.fileName) || input.fileName === "." || input.fileName === "..") {
    throw new Error("The output filename must be a safe TXT, Markdown, CSV, or JSON filename.");
  }
  if (typeof input.content !== "string" || !input.content.trim() || input.content.includes("\0")) {
    throw new Error("Text file content must be non-empty UTF-8 text without NUL bytes.");
  }

  const bytes = Buffer.from(input.content, "utf8");
  if (!bytes.length || bytes.length > MAX_TEXT_FILE_BYTES) {
    throw new Error("Text file content exceeds the 64 KiB limit.");
  }
  if (/\\.json$/i.test(input.fileName)) {
    try { JSON.parse(input.content); }
    catch { throw new Error("JSON output must contain valid JSON."); }
  }

  const tempRoot = await realpath(input.tempRoot ?? os.tmpdir());
  const outputDirectory = path.resolve(tempRoot, directoryName);
  const directoryRelative = path.relative(tempRoot, outputDirectory);
  if (!directoryRelative || directoryRelative.startsWith("..") || path.isAbsolute(directoryRelative)) {
    throw new Error("The output directory escaped the system temporary folder.");
  }

  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  const directoryStat = await lstat(outputDirectory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
    throw new Error("The output directory must be a real directory, not a symbolic link.");
  }
  const resolvedDirectory = await realpath(outputDirectory);
  const resolvedRelative = path.relative(tempRoot, resolvedDirectory);
  if (!resolvedRelative || resolvedRelative.startsWith("..") || path.isAbsolute(resolvedRelative)) {
    throw new Error("The resolved output directory escaped the system temporary folder.");
  }

  const absolutePath = path.join(resolvedDirectory, input.fileName);
  const handle = await open(absolutePath, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(absolutePath).catch(() => undefined);
    throw error;
  }
  await handle.close();

  const storedBytes = await readFile(absolutePath);
  if (!storedBytes.equals(bytes)) {
    await unlink(absolutePath).catch(() => undefined);
    throw new Error("The created text file failed exact byte-for-byte read-back verification.");
  }

  return {
    absolutePath,
    bytes: storedBytes,
    sha256: createHash("sha256").update(storedBytes).digest("hex"),
  };
}

export async function removeLocalTextArtifact(absolutePath: string): Promise<void> {
  await unlink(absolutePath).catch((error: unknown) => {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
  });
}
