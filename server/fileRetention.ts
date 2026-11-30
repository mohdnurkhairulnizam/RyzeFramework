import {
  deleteFileMetadataForUser,
  getFileForDeletion,
  listExpiredFiles,
} from "./db";
import { storageDelete } from "./storage";
import {
  PRODUCTION_FILE_RETENTION_POLICY,
  type FileRetentionPolicy,
} from "../shared/fileRetention";

export const FILE_RETENTION_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export async function deleteUserFile(userId: number, fileId: string): Promise<boolean> {
  const file = await getFileForDeletion(fileId, userId);
  if (!file) return false;
  await storageDelete(file.storageKey);
  await deleteFileMetadataForUser(fileId, userId);
  return true;
}

export function createFileRetentionService(policy: FileRetentionPolicy) {
  let sweepTimer: NodeJS.Timeout | undefined;

  async function purgeExpiredFiles(now = Date.now()): Promise<number> {
    const expiredFiles = await listExpiredFiles(new Date(now - policy.retentionMs));
    let deleted = 0;
    for (const file of expiredFiles) {
      try {
        await storageDelete(file.storageKey);
        await deleteFileMetadataForUser(file.id, file.userId);
        deleted += 1;
      } catch (error) {
        console.error(
          "[file-retention] Expired file cleanup failed; it will be retried on the next sweep.",
          error instanceof Error ? error.name : "unknown error",
        );
      }
    }
    return deleted;
  }

  const runStartupSweep = () => purgeExpiredFiles();

  function start(): void {
    if (sweepTimer) return;
    const run = () => {
      void runStartupSweep().catch((error) => {
        console.error(
          "[file-retention] Retention sweep failed; it will be retried.",
          error instanceof Error ? error.name : "unknown error",
        );
      });
    };
    run();
    sweepTimer = setInterval(run, FILE_RETENTION_SWEEP_INTERVAL_MS);
    sweepTimer.unref();
  }

  function stop(): void {
    if (sweepTimer) clearInterval(sweepTimer);
    sweepTimer = undefined;
  }

  return { purgeExpiredFiles, runStartupSweep, start, stop };
}

const productionRetentionService = createFileRetentionService(PRODUCTION_FILE_RETENTION_POLICY);

export const purgeExpiredFiles = productionRetentionService.purgeExpiredFiles;
export const startFileRetentionSweeper = productionRetentionService.start;
