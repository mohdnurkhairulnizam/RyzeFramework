import crypto from "node:crypto";
import { and, desc, eq, lt, ne, notInArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "./db";
import { ryzeCapabilitySnapshots } from "../drizzle/schema";
import { toCapabilitySnapshot, type CapabilitySnapshot, type CapabilityDisposition, type CapabilityInventory } from "./capabilityInventory";

const MAX_SNAPSHOTS_PER_OWNER = 20;
const MAX_SNAPSHOT_BYTES = 64 * 1024;

export type CapabilityRuntimeChanges = {
  versionChanged: boolean;
  revisionChanged: boolean;
  buildChanged: boolean;
  configChanged: boolean;
  openCodeProfileChanged: boolean;
};

export type CapabilityChangeSet = {
  hasBaseline: boolean;
  previousCapturedAt: string | null;
  previousApplicationStartedAt: string | null;
  runtime: CapabilityRuntimeChanges & {
    previous: { ryzeVersion: string; sourceRevision: string | null; buildId: string | null } | null;
    current: { ryzeVersion: string; sourceRevision: string | null; buildId: string | null };
  };
  added: Array<{ id: string; disposition: CapabilityDisposition }>;
  removed: Array<{ id: string; disposition: CapabilityDisposition }>;
  changed: Array<{ id: string; from: CapabilityDisposition; to: CapabilityDisposition }>;
  statesChanged: string[];
};

export function snapshotDigest(snapshot: CapabilitySnapshot): string {
  const { capturedAt: _capturedAt, ...stable } = snapshot;
  return crypto.createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

function parseSnapshot(raw: string): CapabilitySnapshot | null {
  if (Buffer.byteLength(raw, "utf8") > MAX_SNAPSHOT_BYTES) return null;
  try {
    const parsed = JSON.parse(raw) as CapabilitySnapshot;
    if (!parsed || parsed.version !== "capability-inventory-v2" || !Array.isArray(parsed.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Persist the bounded, non-sensitive snapshot and return the previous snapshot
 * from a *different* application start ("previous session"). The current
 * session's earlier snapshots are never used as the comparison baseline.
 */
export async function recordCapabilitySnapshot(userId: number, inventory: CapabilityInventory): Promise<{ snapshot: CapabilitySnapshot; digest: string; previous: CapabilitySnapshot | null }> {
  if (!Number.isInteger(userId) || userId < 1) throw new Error("Invalid capability snapshot owner.");
  const snapshot = toCapabilitySnapshot(inventory);
  const digest = snapshotDigest(snapshot);
  const serialized = JSON.stringify(snapshot);
  if (Buffer.byteLength(serialized, "utf8") > MAX_SNAPSHOT_BYTES) throw new Error("Capability snapshot exceeds its bounded size.");
  const db = await getDb();

  const [latest] = await db.select().from(ryzeCapabilitySnapshots)
    .where(and(eq(ryzeCapabilitySnapshots.userId, userId), eq(ryzeCapabilitySnapshots.applicationStartedAt, snapshot.applicationStartedAt)))
    .orderBy(desc(ryzeCapabilitySnapshots.createdAt)).limit(1);
  if (!latest || latest.snapshotDigest !== digest) {
    await db.insert(ryzeCapabilitySnapshots).values({
      id: `capsnap_${nanoid(16)}`, userId, applicationStartedAt: snapshot.applicationStartedAt, snapshotDigest: digest, snapshot: serialized,
    });
  }

  const previousRow = await findPreviousSnapshotRow(userId, snapshot.applicationStartedAt);
  const keep = await db.select({ id: ryzeCapabilitySnapshots.id }).from(ryzeCapabilitySnapshots)
    .where(eq(ryzeCapabilitySnapshots.userId, userId)).orderBy(desc(ryzeCapabilitySnapshots.createdAt)).limit(MAX_SNAPSHOTS_PER_OWNER);
  if (keep.length === MAX_SNAPSHOTS_PER_OWNER) {
    const keepIds = keep.map(row => row.id);
    await db.delete(ryzeCapabilitySnapshots).where(and(eq(ryzeCapabilitySnapshots.userId, userId), notInArray(ryzeCapabilitySnapshots.id, keepIds)));
  }
  return { snapshot, digest, previous: previousRow ? parseSnapshot(previousRow.snapshot) : null };
}

async function findPreviousSnapshotRow(userId: number, currentStartedAt: string) {
  const db = await getDb();
  const rows = await db.select({ snapshot: ryzeCapabilitySnapshots.snapshot }).from(ryzeCapabilitySnapshots)
    .where(and(eq(ryzeCapabilitySnapshots.userId, userId), ne(ryzeCapabilitySnapshots.applicationStartedAt, currentStartedAt)))
    .orderBy(desc(ryzeCapabilitySnapshots.createdAt)).limit(1);
  return rows[0] ?? null;
}

export async function readLatestSnapshot(userId: number): Promise<CapabilitySnapshot | null> {
  const db = await getDb();
  const rows = await db.select({ snapshot: ryzeCapabilitySnapshots.snapshot }).from(ryzeCapabilitySnapshots)
    .where(eq(ryzeCapabilitySnapshots.userId, userId)).orderBy(desc(ryzeCapabilitySnapshots.createdAt)).limit(1);
  return rows[0] ? parseSnapshot(rows[0].snapshot) : null;
}

export async function pruneSnapshotsBefore(userId: number, startedAt: string) {
  const db = await getDb();
  await db.delete(ryzeCapabilitySnapshots).where(and(eq(ryzeCapabilitySnapshots.userId, userId), lt(ryzeCapabilitySnapshots.applicationStartedAt, startedAt)));
}

export function diffCapabilitySnapshots(previous: CapabilitySnapshot | null, current: CapabilitySnapshot): CapabilityChangeSet {
  const currentIdentity = { ryzeVersion: current.ryzeVersion, sourceRevision: current.sourceRevision, buildId: current.buildId };
  if (!previous) {
    return {
      hasBaseline: false,
      previousCapturedAt: null,
      previousApplicationStartedAt: null,
      runtime: { versionChanged: false, revisionChanged: false, buildChanged: false, configChanged: false, openCodeProfileChanged: false, previous: null, current: currentIdentity },
      added: [],
      removed: [],
      changed: [],
      statesChanged: [],
    };
  }
  const prevById = new Map(previous.entries.map(entry => [entry.id, entry]));
  const curById = new Map(current.entries.map(entry => [entry.id, entry]));
  const added = current.entries.filter(entry => !prevById.has(entry.id)).map(entry => ({ id: entry.id, disposition: entry.disposition }));
  const removed = previous.entries.filter(entry => !curById.has(entry.id)).map(entry => ({ id: entry.id, disposition: entry.disposition }));
  const changed = current.entries
    .filter(entry => prevById.has(entry.id) && prevById.get(entry.id)!.disposition !== entry.disposition)
    .map(entry => ({ id: entry.id, from: prevById.get(entry.id)!.disposition, to: entry.disposition }));
  const statesChanged = current.entries
    .filter(entry => prevById.has(entry.id))
    .filter(entry => {
      const before = new Set(prevById.get(entry.id)!.states);
      return entry.states.length !== before.size || entry.states.some(state => !before.has(state));
    })
    .map(entry => entry.id);
  return {
    hasBaseline: true,
    previousCapturedAt: previous.capturedAt,
    previousApplicationStartedAt: previous.applicationStartedAt,
    runtime: {
      versionChanged: previous.ryzeVersion !== current.ryzeVersion,
      revisionChanged: previous.sourceRevision !== current.sourceRevision,
      buildChanged: previous.buildId !== current.buildId,
      configChanged: previous.configDigest !== current.configDigest,
      openCodeProfileChanged: previous.openCodeProfileDigest !== current.openCodeProfileDigest,
      previous: { ryzeVersion: previous.ryzeVersion, sourceRevision: previous.sourceRevision, buildId: previous.buildId },
      current: currentIdentity,
    },
    added: added.slice(0, 50),
    removed: removed.slice(0, 50),
    changed: changed.slice(0, 50),
    statesChanged: statesChanged.slice(0, 50),
  };
}
