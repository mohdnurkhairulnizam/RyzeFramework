import { describe, expect, it } from "vitest";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";

describe("live OpenCode Ryze tool registry", () => {
  it("registers only the bounded owner-scoped tools", () => {
    const definitions = createOpenCodeLiveToolRegistry().list();
    expect(definitions.map(definition => definition.name)).toEqual([
      "ryze_read_memory",
      "ryze_list_files",
      "ryze_generate_note",
    ]);
    expect(definitions.map(definition => definition.risk)).toEqual([
      "L0_READ",
      "L0_READ",
      "L1_LOCAL_WRITE",
    ]);
  });

  it("validates the result contracts before a live result can be returned", () => {
    const registry = createOpenCodeLiveToolRegistry();
    const memory = registry.get("ryze_read_memory");
    const note = registry.get("ryze_generate_note");
    expect(memory).toBeDefined();
    expect(note).toBeDefined();
    expect(memory!.validateResult({ entries: [] })).toEqual({ entries: [] });
    expect(() => memory!.validateResult({ entries: [{ id: "mem_1", content: 42 }] })).toThrow();
    expect(note!.validateResult({ fileId: "file_12345678901234", originalName: "ryze-note-task.md", byteSize: 10 })).toEqual({
      fileId: "file_12345678901234",
      originalName: "ryze-note-task.md",
      byteSize: 10,
    });
    expect(() => note!.validateResult({ fileId: "file_123", originalName: "secret.txt", byteSize: 10 })).toThrow();
  });
});
