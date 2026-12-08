import { describe, expect, it } from "vitest";
import { handleOwnerSkillCatalogTelegramCommand, isSkillCatalogTelegramCommand } from "./skillCatalogTelegram";

describe("Telegram catalog command boundary", () => {
  it("recognizes explicit catalog and skill-tree commands, including addressed bot commands", () => {
    expect(isSkillCatalogTelegramCommand("/catalog_ECC" )).toBe(true);
    expect(isSkillCatalogTelegramCommand("/catalog_Public search maps" )).toBe(true);
    expect(isSkillCatalogTelegramCommand("/skill_tree@RyzeBot inspect safe-summary" )).toBe(true);
    expect(isSkillCatalogTelegramCommand("please show me the catalog" )).toBe(false);
    expect(isSkillCatalogTelegramCommand("/catalog_ECC and then run shell" )).toBe(true);
  });

  it("rejects invalid owner identities and keeps review/approval explicitly dashboard-only", async () => {
    await expect(handleOwnerSkillCatalogTelegramCommand(0, "/catalog_ECC")).rejects.toThrow(/valid authenticated owner/i);
    await expect(handleOwnerSkillCatalogTelegramCommand(7, "/catalog_ECC")).resolves.toMatch(/Choose an item in the dashboard for proposal\/approval/);
  });
});
