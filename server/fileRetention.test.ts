import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { ryzeFiles } from "../drizzle/schema";
import {
  FILE_RETENTION_DAYS,
  FILE_RETENTION_MS,
  createFileRetentionPolicy,
  fileExpiresAt,
  isFileExpired,
} from "../shared/fileRetention";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-file-retention-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-file-retention-test");
const db = await import("./db");
const storage = await import("./storage");
const retention = await import("./fileRetention");
let ownerId = 0;

beforeAll(async () => {
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("30-day uploaded and generated file retention", () => {
  it("keeps the production default at 30 days and calculates a separate 10-minute synthetic policy", () => {
    expect(FILE_RETENTION_DAYS).toBe(30);
    expect(FILE_RETENTION_MS).toBe(30 * 24 * 60 * 60 * 1000);
    const testPolicy = createFileRetentionPolicy(10 * 60 * 1000);
    const created = new Date("2026-01-01T00:00:00.000Z");
    expect(fileExpiresAt(created, testPolicy).getTime()).toBe(created.getTime() + 600_000);
    expect(isFileExpired(created, created.getTime() + 599_999, testPolicy)).toBe(false);
    expect(isFileExpired(created, created.getTime() + 600_000, testPolicy)).toBe(true);
  });

  it("computes the inclusive 30-day expiry boundary", () => {
    const created = new Date("2026-01-01T00:00:00.000Z");
    expect(fileExpiresAt(created).getTime()).toBe(created.getTime() + FILE_RETENTION_MS);
    expect(isFileExpired(created, created.getTime() + FILE_RETENTION_MS - 1)).toBe(false);
    expect(isFileExpired(created, created.getTime() + FILE_RETENTION_MS)).toBe(true);
  });

  it("blocks access to expired file metadata and removes expired bytes and metadata during a sweep", async () => {
    const { key } = await storage.storagePut("ryze/retention/expired.md", "expired payload", "text/markdown");
    const file = await db.saveFileMetadata(ownerId, {
      storageKey: key,
      originalName: "expired.md",
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength("expired payload"),
      category: "uploads",
      source: "upload",
    });
    const database = await db.getDb();
    await database!.update(ryzeFiles).set({ createdAt: new Date(Date.now() - FILE_RETENTION_MS - 1000) }).where(eq(ryzeFiles.id, file.id));

    expect(await db.getFileForUser(file.id, ownerId)).toBeNull();
    expect(await db.listFiles(ownerId)).not.toContainEqual(expect.objectContaining({ id: file.id }));
    expect(await retention.purgeExpiredFiles()).toBe(1);
    expect(await db.getFileForDeletion(file.id, ownerId)).toBeNull();
    await expect(storage.getStoredFilePath(key)).rejects.toThrow();
  });

  it("lets the owner remove a file before its automatic expiry", async () => {
    const { key } = await storage.storagePut("ryze/retention/early.md", "delete early", "text/markdown");
    const file = await db.saveFileMetadata(ownerId, {
      storageKey: key,
      originalName: "early.md",
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength("delete early"),
      category: "uploads",
      source: "upload",
    });
    expect(await retention.deleteUserFile(ownerId, file.id)).toBe(true);
    expect(await db.getFileForDeletion(file.id, ownerId)).toBeNull();
    await expect(storage.getStoredFilePath(key)).rejects.toThrow();
    expect(await retention.deleteUserFile(ownerId, file.id)).toBe(false);
  });

  it("makes expiry cleanup idempotent and preserves a non-expired file", async () => {
    const { key: activeKey } = await storage.storagePut("ryze/retention/active.md", "active payload", "text/markdown");
    const active = await db.saveFileMetadata(ownerId, {
      storageKey: activeKey,
      originalName: "active.md",
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength("active payload"),
      category: "uploads",
      source: "upload",
    });
    const { key: expiredKey } = await storage.storagePut("ryze/retention/expired-again.md", "expired again", "text/markdown");
    const expired = await db.saveFileMetadata(ownerId, {
      storageKey: expiredKey,
      originalName: "expired-again.md",
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength("expired again"),
      category: "uploads",
      source: "upload",
    });
    const database = await db.getDb();
    await database!.update(ryzeFiles).set({ createdAt: new Date(Date.now() - FILE_RETENTION_MS - 1000) }).where(eq(ryzeFiles.id, expired.id));

    expect(await retention.purgeExpiredFiles()).toBe(1);
    expect(await retention.purgeExpiredFiles()).toBe(0);
    expect(await db.getFileForUser(active.id, ownerId)).toMatchObject({ id: active.id });
    expect(await storage.getStoredFilePath(activeKey)).toBeTruthy();
    await expect(storage.getStoredFilePath(expiredKey)).rejects.toThrow();
  });

  it("uses the explicit synthetic policy consistently for access, listing, and cleanup", async () => {
    const testPolicy = createFileRetentionPolicy(10 * 60 * 1000);
    const { key: expiredKey } = await storage.storagePut("ryze/retention/synthetic-expired.md", "synthetic expired payload", "text/markdown");
    const expired = await db.saveFileMetadata(ownerId, {
      storageKey: expiredKey,
      originalName: "synthetic-expired.md",
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength("synthetic expired payload"),
      category: "uploads",
      source: "upload",
    });
    const { key: controlKey } = await storage.storagePut("ryze/retention/synthetic-control.md", "synthetic control payload", "text/markdown");
    const control = await db.saveFileMetadata(ownerId, {
      storageKey: controlKey,
      originalName: "synthetic-control.md",
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength("synthetic control payload"),
      category: "uploads",
      source: "upload",
    });
    const database = await db.getDb();
    await database!.update(ryzeFiles)
      .set({ createdAt: new Date(Date.now() - testPolicy.retentionMs - 1000) })
      .where(eq(ryzeFiles.id, expired.id));

    expect(await db.getFileForUser(expired.id, ownerId, testPolicy)).toBeNull();
    expect(await db.getFileForUser(control.id, ownerId, testPolicy)).toMatchObject({ id: control.id });
    expect(await db.listFiles(ownerId, testPolicy)).not.toContainEqual(expect.objectContaining({ id: expired.id }));
    const dashboard = await db.getDashboard(ownerId, testPolicy);
    expect(dashboard.files).not.toContainEqual(expect.objectContaining({ id: expired.id }));
    expect(dashboard.files).toContainEqual(expect.objectContaining({ id: control.id }));

    const syntheticRetention = await import("./fileRetention");
    const service = syntheticRetention.createFileRetentionService(testPolicy);
    expect(await service.runStartupSweep()).toBe(1);
    expect(await service.runStartupSweep()).toBe(0);
    expect(await db.getFileForDeletion(expired.id, ownerId)).toBeNull();
    expect(await db.getFileForUser(control.id, ownerId, testPolicy)).toMatchObject({ id: control.id });
    await expect(storage.getStoredFilePath(expiredKey)).rejects.toThrow();
    expect(await storage.getStoredFilePath(controlKey)).toBeTruthy();
  });

  it("applies the explicit synthetic policy to Telegram file lookup", async () => {
    const testPolicy = createFileRetentionPolicy(10 * 60 * 1000);
    const chatId = `retention-chat-${ownerId}`;
    const senderId = `retention-sender-${ownerId}`;
    const messageId = `retention-message-${ownerId}`;
    const { key } = await storage.storagePut(`ryze/retention/telegram-${ownerId}.md`, "synthetic telegram file", "text/markdown");
    const file = await db.saveTelegramFileMetadata(ownerId, {
      storageKey: key,
      originalName: "synthetic-telegram.md",
      mimeType: "text/markdown",
      byteSize: Buffer.byteLength("synthetic telegram file"),
      chatId,
      senderId,
      messageId,
    });
    const database = await db.getDb();
    await database!.update(ryzeFiles)
      .set({ createdAt: new Date(Date.now() - testPolicy.retentionMs - 1000) })
      .where(eq(ryzeFiles.id, file.id));

    expect(await db.getLatestTelegramFile(ownerId, chatId, senderId, testPolicy)).toBeNull();
    expect(await db.getLatestTelegramFile(ownerId, chatId, senderId)).toMatchObject({ id: file.id });
  });
});
