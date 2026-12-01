import { z } from "zod";
import { listFiles, saveFileMetadata, searchMemory } from "./db";
import { storagePut } from "./storage";
import { makeGeneratedNote } from "./ryzeDemo";
import { validateGeneratedArtifact } from "./resultValidators";
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";

const readMemoryInput = z.object({ query: z.string().trim().max(500) }).strict();
const readMemoryResult = z.object({ entries: z.array(z.object({ id: z.string(), content: z.string().max(5000), kind: z.string().max(64), category: z.string().nullable(), memoryType: z.string().nullable() })).max(8) }).strict();
const listFilesResult = z.object({ files: z.array(z.object({ id: z.string(), originalName: z.string().max(120), mimeType: z.string().max(120), byteSize: z.number().int().nonnegative(), source: z.string().max(32) })).max(50) }).strict();
const generateNoteInput = z.object({ prompt: z.string().trim().min(2).max(2000) }).strict();
const generateNoteResult = z.object({ fileId: z.string().regex(/^file_[A-Za-z0-9_-]{14}$/), originalName: z.string().regex(/^ryze-note-[A-Za-z0-9_-]{1,80}\.md$/), byteSize: z.number().int().positive().max(5 * 1024 * 1024) }).strict();

export function createOpenCodeLiveToolRegistry(): OpenCodeToolRegistry {
  const registry = new OpenCodeToolRegistry();
  registry.register({
    name: "ryze_read_memory",
    description: "Search the authenticated owner's non-secret Ryze memory and return bounded matching entries.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { query: { type: "string", maxLength: 500 } }, required: ["query"], additionalProperties: false },
    validateInput: value => readMemoryInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = readMemoryInput.parse(rawInput);
      const rows = await searchMemory(context.ownerId, input.query);
      return { entries: rows.map(row => ({ id: row.id, content: row.content, kind: row.kind, category: row.category, memoryType: row.memoryType })) };
    },
    validateResult: value => readMemoryResult.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 40_000,
  });
  registry.register({
    name: "ryze_list_files",
    description: "List bounded metadata for the authenticated owner's retained Ryze files without reading file contents.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => z.object({}).strict().parse(value),
    execute: async (_input, context) => {
      if (!context) throw new Error("Owner context is required.");
      const rows = await listFiles(context.ownerId);
      return { files: rows.slice(0, 50).map(row => ({ id: row.id, originalName: row.originalName, mimeType: row.mimeType, byteSize: row.byteSize, source: row.source })) };
    },
    validateResult: value => listFilesResult.parse(value),
    timeoutMs: 5_000,
    maxResultBytes: 20_000,
  });
  registry.register({
    name: "ryze_generate_note",
    description: "Generate one bounded Markdown note in the authenticated owner's local Ryze file store.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: { prompt: { type: "string", minLength: 2, maxLength: 2000 } }, required: ["prompt"], additionalProperties: false },
    validateInput: value => generateNoteInput.parse(value),
    execute: async (rawInput, context) => {
      if (!context) throw new Error("Owner context is required.");
      const input = generateNoteInput.parse(rawInput);
      const taskId = `opencode-${Date.now().toString(36)}`;
      const filename = `ryze-note-${taskId}.md`;
      const content = makeGeneratedNote(input.prompt, taskId);
      const { key } = await storagePut(`ryze/${context.ownerId}/generated/${filename}`, Buffer.from(content, "utf8"), "text/markdown");
      validateGeneratedArtifact({ originalName: filename, mimeType: "text/markdown", byteSize: Buffer.byteLength(content), storageKey: key, source: "generated", category: "documents" });
      const file = await saveFileMetadata(context.ownerId, { taskId, storageKey: key, originalName: filename, mimeType: "text/markdown", byteSize: Buffer.byteLength(content), category: "documents", source: "generated", generatorLabel: "opencode-bounded-tool" });
      return { fileId: file.id, originalName: filename, byteSize: file.byteSize };
    },
    validateResult: value => generateNoteResult.parse(value),
    timeoutMs: 10_000,
    maxResultBytes: 10_000,
  });
  return registry;
}
