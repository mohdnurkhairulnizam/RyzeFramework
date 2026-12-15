import { describe, expect, it } from "vitest";
import { handleGovernedTelegramCommand } from "./governedTelegramRuntime";

const base = { userId: 1, workerId: "primary", chatId: "123", senderId: "123", messageId: "42" };

describe("governed Telegram runtime boundary", () => {
  it("requires exact private-chat identity before parsing or executing", async () => {
    await expect(handleGovernedTelegramCommand({ ...base, chatId: "-100123", text: "/governed-opencode approve proposal_1 approval_1 " + "a".repeat(64) })).rejects.toThrow(/private-chat-only/);
  });

  it("accepts only the explicit exact approval command shape", async () => {
    await expect(handleGovernedTelegramCommand({ ...base, text: "/governed-opencode approve proposal_1 approval_1 not-a-hash" })).rejects.toThrow(/Use \/governed-opencode/);
    await expect(handleGovernedTelegramCommand({ ...base, text: "run arbitrary shell text" })).resolves.toBeNull();
  });
});
