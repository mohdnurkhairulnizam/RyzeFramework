import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type RuntimeServicePreferences = {
  schemaVersion: 1;
  telegramWorker: boolean;
  updatedAt: string;
};

const defaults = (): RuntimeServicePreferences => ({
  schemaVersion: 1,
  telegramWorker: false,
  updatedAt: new Date(0).toISOString(),
});

export function createRuntimeServicePreferences(filePath: string) {
  let writeQueue = Promise.resolve();

  async function read(): Promise<RuntimeServicePreferences> {
    try {
      const parsed = JSON.parse(await readFile(filePath, "utf8")) as Partial<RuntimeServicePreferences>;
      if (parsed.schemaVersion !== 1 || typeof parsed.telegramWorker !== "boolean") return defaults();
      return {
        schemaVersion: 1,
        telegramWorker: parsed.telegramWorker,
        updatedAt: typeof parsed.updatedAt === "string" && parsed.updatedAt.length <= 64 ? parsed.updatedAt : defaults().updatedAt,
      };
    } catch {
      return defaults();
    }
  }

  async function set(service: "telegramWorker", enabled: boolean): Promise<RuntimeServicePreferences> {
    const operation = writeQueue.then(async () => {
      const current = await read();
      const next: RuntimeServicePreferences = {
        ...current,
        telegramWorker: service === "telegramWorker" ? enabled : current.telegramWorker,
        updatedAt: new Date().toISOString(),
      };
      await mkdir(path.dirname(filePath), { recursive: true });
      const temporaryPath = `${filePath}.${process.pid}.tmp`;
      const persisted = { schemaVersion: next.schemaVersion, telegramWorker: next.telegramWorker, updatedAt: next.updatedAt };
      await writeFile(temporaryPath, `${JSON.stringify(persisted)}\n`, { encoding: "utf8", mode: 0o600 });
      await rename(temporaryPath, filePath);
      return next;
    });
    writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  return { read, set };
}

const dataRoot = path.join(process.env.LOCALAPPDATA ?? os.homedir(), "RyzeFramework");
const store = createRuntimeServicePreferences(path.join(dataRoot, "service-start-preferences.json"));

export const getRuntimeServicePreferences = () => store.read();
export const setRuntimeServiceDesiredState = (service: "telegramWorker", enabled: boolean) => store.set(service, enabled);
