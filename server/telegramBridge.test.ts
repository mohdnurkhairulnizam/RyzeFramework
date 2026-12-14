import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clearStaleSessionLock, resetTelegramSession } from "./telegramBridge";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

async function makeSessionPath() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ryze-telegram-bridge-"));
  temporaryDirectories.push(directory);
  return path.join(directory, "telegram-session");
}

describe("Telegram worker startup lock recovery", () => {
  it("removes a stale session lock before automatic receiving starts", async () => {
    const sessionPath = await makeSessionPath();
    const lockPath = `${sessionPath}.lock`;
    await writeFile(lockPath, "pid=999999999\n", "utf8");

    await clearStaleSessionLock(sessionPath);

    await expect(readFile(lockPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("preserves a session lock owned by a live process", async () => {
    const sessionPath = await makeSessionPath();
    const lockPath = `${sessionPath}.lock`;
    await writeFile(lockPath, `pid=${process.pid}\n`, "utf8");

    await expect(clearStaleSessionLock(sessionPath)).rejects.toThrow(/another Ryze Telegram worker owns this session/i);
    await expect(readFile(lockPath, "utf8")).resolves.toBe(`pid=${process.pid}\n`);
  });

  it("removes the Telethon session and journal during account replacement", async () => {
    const sessionPath = await makeSessionPath();
    await writeFile(`${sessionPath}.session`, "old session", "utf8");
    await writeFile(`${sessionPath}.session-journal`, "old journal", "utf8");
    await writeFile(`${sessionPath}.session-wal`, "old wal", "utf8");
    await writeFile(`${sessionPath}.session-shm`, "old shm", "utf8");
    await writeFile(`${sessionPath}.lock`, "pid=999999999\n", "utf8");

    await resetTelegramSession(sessionPath);

    await expect(readFile(`${sessionPath}.session`, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(`${sessionPath}.session-journal`, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(`${sessionPath}.session-wal`, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(`${sessionPath}.session-shm`, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(`${sessionPath}.lock`, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
