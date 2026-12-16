import { afterEach, describe, expect, it } from "vitest";
import { bindOpenCodeTaskContext, getOpenCodeTaskContext } from "./openCodeTaskContext";

describe("server-bound OpenCode task context", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

  it("binds the owner task and Telegram origin outside model-controlled arguments", () => {
    const unbind = bindOpenCodeTaskContext("session_12345678", {
      ownerId: 42,
      taskId: "task_12345678",
      telegramOrigin: { chatId: "12345", senderId: "12345", messageId: "987" },
    });
    cleanups.push(unbind);
    expect(getOpenCodeTaskContext("session_12345678")).toEqual({
      ownerId: 42,
      taskId: "task_12345678",
      telegramOrigin: { chatId: "12345", senderId: "12345", messageId: "987" },
    });
    expect(getOpenCodeTaskContext("other_session_123")).toBeNull();
  });

  it("rejects overlapping task binding and clears only its own context", () => {
    const unbind = bindOpenCodeTaskContext("session_abcdefgh", { ownerId: 42, taskId: "task_abcdefgh" });
    expect(() => bindOpenCodeTaskContext("session_abcdefgh", { ownerId: 42, taskId: "task_ijklmnop" })).toThrow();
    unbind();
    expect(getOpenCodeTaskContext("session_abcdefgh")).toBeNull();
  });
});
