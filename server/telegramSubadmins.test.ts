import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-subadmins-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-subadmin-owner");

const db = await import("./db");
let ownerId = 0;
let otherOwnerId = 0;

beforeAll(async () => {
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.setTelegramAdminIdentity(ownerId, "11111");
  await db.upsertUser({ openId: "ryze-subadmin-other", name: "Other owner", role: "user" });
  otherOwnerId = (await db.getUserByOpenId("ryze-subadmin-other"))!.id;
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("owner-managed Telegram sub-admins", () => {
  it("validates exact positive numeric IDs and keeps identities owner-scoped", async () => {
    await expect(db.saveTelegramSubadmin(ownerId, { telegramUserId: "11111", displayName: "Owner collision", permission: "assistant" })).rejects.toThrow(/permanent admin/);
    await expect(db.saveTelegramSubadmin(ownerId, { telegramUserId: "@helper", displayName: "Helper", permission: "assistant" })).rejects.toThrow(/numeric Telegram/);
    await expect(db.saveTelegramSubadmin(ownerId, { telegramUserId: "0123", displayName: "Helper", permission: "assistant" })).rejects.toThrow(/positive numeric/);
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "22222", displayName: "Helper One", permission: "chat_only" });
    await db.saveTelegramSubadmin(otherOwnerId, { telegramUserId: "22222", displayName: "Helper Two", permission: "assistant" });
    expect(await db.getTelegramSenderAuthorization(ownerId, "22222")).toMatchObject({ kind: "subadmin", displayName: "Helper One", permission: "chat_only" });
    expect(await db.getTelegramSenderAuthorization(otherOwnerId, "22222")).toMatchObject({ kind: "subadmin", displayName: "Helper Two", permission: "assistant" });
    expect(await db.getTelegramSenderAuthorization(ownerId, "33333")).toBeNull();
  });

  it("creates one dedicated session per current membership generation and rotates on edits", async () => {
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "33333", displayName: "Casey", permission: "assistant" });
    const firstIdentity = (await db.getTelegramSenderAuthorization(ownerId, "33333"))!;
    const first = await db.ensureTelegramSubadminSession(ownerId, firstIdentity);
    const reused = await db.ensureTelegramSubadminSession(ownerId, firstIdentity);
    expect(reused.id).toBe(first.id);
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "33333", displayName: "Casey R.", permission: "operations" });
    const editedIdentity = (await db.getTelegramSenderAuthorization(ownerId, "33333"))!;
    const second = await db.ensureTelegramSubadminSession(ownerId, editedIdentity);
    expect(editedIdentity.version).toBe((firstIdentity.version ?? 0) + 1);
    expect(second.id).not.toBe(first.id);
    await db.saveOpenCodeSessionId(ownerId, first.id, "opencode-old-subadmin-session");
    expect(await db.isTelegramSubadminOpenCodeSession(ownerId, "opencode-old-subadmin-session")).toBe(true);
  });

  it("fails closed after removal and creates a newer generation on re-add", async () => {
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "44444", displayName: "Taylor", permission: "assistant" });
    const original = (await db.getTelegramSenderAuthorization(ownerId, "44444"))!;
    const originalSession = await db.ensureTelegramSubadminSession(ownerId, original);
    await db.removeTelegramSubadmin(ownerId, "44444");
    expect(await db.getTelegramSenderAuthorization(ownerId, "44444")).toBeNull();
    await expect(db.ensureTelegramSubadminSession(ownerId, original)).rejects.toThrow(/changed/);
    await db.saveTelegramSubadmin(ownerId, { telegramUserId: "44444", displayName: "Taylor", permission: "assistant" });
    const readded = (await db.getTelegramSenderAuthorization(ownerId, "44444"))!;
    const newSession = await db.ensureTelegramSubadminSession(ownerId, readded);
    expect(readded.version).toBeGreaterThan(original.version ?? 0);
    expect(newSession.id).not.toBe(originalSession.id);
  });

  it("rejects a concurrent duplicate add without creating duplicate active memberships", async () => {
    const attempts = await Promise.allSettled([
      db.saveTelegramSubadmin(ownerId, { telegramUserId: "55555", displayName: "Concurrent A", permission: "chat_only" }),
      db.saveTelegramSubadmin(ownerId, { telegramUserId: "55555", displayName: "Concurrent B", permission: "assistant" }),
    ]);
    expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const control = await db.getTelegramControl(ownerId);
    expect(control.subadmins.filter(item => item.telegramUserId === "55555")).toHaveLength(1);
  });
});

describe("owner-managed Telegram groups", () => {
  it("accepts signed non-zero group IDs and keeps policies owner-scoped", async () => {
    await expect(db.saveTelegramGroup(ownerId, { chatId: "0", title: "Invalid", enabled: true })).rejects.toThrow(/signed negative/);
    await expect(db.saveTelegramGroup(ownerId, { chatId: "100123", title: "Unsigned", enabled: true })).rejects.toThrow(/signed negative/);
    await expect(db.saveTelegramGroup(ownerId, { chatId: "-", title: "Invalid", enabled: true })).rejects.toThrow(/signed negative/);
    await expect(db.saveTelegramGroup(ownerId, { chatId: "-1001234567890", title: "Approved group", enabled: true })).resolves.toBeTruthy();
    await db.saveTelegramGroup(otherOwnerId, { chatId: "-1001234567890", title: "Other owner group", enabled: true });
    expect((await db.getEnabledTelegramGroup(ownerId, "-1001234567890"))?.title).toBe("Approved group");
    expect((await db.getEnabledTelegramGroup(otherOwnerId, "-1001234567890"))?.title).toBe("Other owner group");
    expect(await db.getEnabledTelegramGroup(ownerId, "-1001234567891")).toBeNull();
  });

  it("fails closed when a group is disabled or removed", async () => {
    await db.saveTelegramGroup(ownerId, { chatId: "-1001234567892", title: "Toggle group", enabled: false });
    expect(await db.getEnabledTelegramGroup(ownerId, "-1001234567892")).toBeNull();
    await db.saveTelegramGroup(ownerId, { chatId: "-1001234567892", title: "Toggle group", enabled: true, requireMention: false });
    expect((await db.getEnabledTelegramGroup(ownerId, "-1001234567892"))?.requireMention).toBe(false);
    await db.removeTelegramGroup(ownerId, "-1001234567892");
    expect(await db.getEnabledTelegramGroup(ownerId, "-1001234567892")).toBeNull();
  });

  it("reuses one shared session per approved group without selecting it as private owner context", async () => {
    await db.saveTelegramGroup(ownerId, { chatId: "-1001234567893", title: "Shared session A", enabled: true });
    await db.saveTelegramGroup(ownerId, { chatId: "-1001234567894", title: "Shared session B", enabled: true });
    const first = await db.ensureTelegramGroupSession(ownerId, "-1001234567893");
    const reused = await db.ensureTelegramGroupSession(ownerId, "-1001234567893");
    const separate = await db.ensureTelegramGroupSession(ownerId, "-1001234567894");
    expect(reused.id).toBe(first.id);
    expect(separate.id).not.toBe(first.id);
    await db.saveTelegramGroup(ownerId, { chatId: "-1001234567895", title: "Disabled session", enabled: false });
    await expect(db.ensureTelegramGroupSession(ownerId, "-1001234567895")).rejects.toThrow(/owner-approved/);
    const privateSession = await db.ensureSession(ownerId, first.id);
    expect(privateSession.id).not.toBe(first.id);
    expect(privateSession.telegramGroupChatId).toBeFalsy();
  });
});
