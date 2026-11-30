const DEFAULT_FILE_RETENTION_DAYS = 30;
const MAX_CONFIGURED_FILE_RETENTION_DAYS = 30;

function configuredRetentionDays(value: string | undefined): number {
  if (!value) return DEFAULT_FILE_RETENTION_DAYS;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_CONFIGURED_FILE_RETENTION_DAYS) {
    return DEFAULT_FILE_RETENTION_DAYS;
  }
  return parsed;
}

export const FILE_RETENTION_DAYS = configuredRetentionDays(process.env.RYZE_FILE_RETENTION_DAYS);
export const FILE_RETENTION_MS = FILE_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type FileRetentionPolicy = Readonly<{ retentionMs: number }>;

export const PRODUCTION_FILE_RETENTION_POLICY: FileRetentionPolicy = Object.freeze({
  retentionMs: FILE_RETENTION_MS,
});

export function createFileRetentionPolicy(retentionMs: number): FileRetentionPolicy {
  if (!Number.isSafeInteger(retentionMs) || retentionMs < 1) {
    throw new Error("Retention duration must be a positive whole number of milliseconds.");
  }
  return Object.freeze({ retentionMs });
}

export function fileExpiresAt(
  createdAt: Date | string | number,
  policy: FileRetentionPolicy = PRODUCTION_FILE_RETENTION_POLICY,
): Date {
  return new Date(new Date(createdAt).getTime() + policy.retentionMs);
}

export function isFileExpired(
  createdAt: Date | string | number,
  now = Date.now(),
  policy: FileRetentionPolicy = PRODUCTION_FILE_RETENTION_POLICY,
): boolean {
  return now >= fileExpiresAt(createdAt, policy).getTime();
}
