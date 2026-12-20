import crypto from "node:crypto";
import { getSqlite } from "./db";

export const GROUP_LISTENING_PROMPT = "Choose how long I should listen in this group: 5min, 15min, 30min, or custom (for example 45min or 60min). Reply with one duration.";
export const GROUP_LISTENING_EXPIRY_NOTICE = "Ryze listening timer has ended. Mention @Ryze again if you want to continue.";
export const GROUP_LISTENING_MAX_MINUTES = 24 * 60;

type ListeningStatus = "pending" | "active" | "expired";
export type GroupListeningState = {
  id: number;
  userId: number;
  chatId: string;
  status: ListeningStatus;
  requestedBy: string;
  workerId: string;
  senderId: string;
  messageId: string;
  durationMinutes: number | null;
  activeUntil: number | null;
  notifiedAt: number | null;
};

function rowToState(row: Record<string, unknown>): GroupListeningState {
  return {
    id: Number(row.id), userId: Number(row.userId), chatId: String(row.chatId), status: String(row.status) as ListeningStatus,
    requestedBy: String(row.requestedBy), workerId: String(row.workerId), senderId: String(row.senderId), messageId: String(row.messageId),
    durationMinutes: row.durationMinutes == null ? null : Number(row.durationMinutes),
    activeUntil: row.activeUntil == null ? null : Number(row.activeUntil),
    notifiedAt: row.notifiedAt == null ? null : Number(row.notifiedAt),
  };
}

export function parseGroupListeningDuration(text: string): number | null {
  const normalized = text.trim().replace(/^@[A-Za-z0-9_]{1,64}\s+/, "");
  const value = normalized.toLowerCase().match(/^(\d+)\s*min(?:ute|utes)?$/)?.[1];
  if (!value) return null;
  const minutes = Number(value);
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > GROUP_LISTENING_MAX_MINUTES) return null;
  return minutes;
}

function stateFor(userId: number, chatId: string): GroupListeningState | null {
  const row = getSqlite().prepare("SELECT * FROM ryze_group_listening_sessions WHERE userId = ? AND chatId = ? LIMIT 1").get(userId, chatId) as Record<string, unknown> | undefined;
  return row ? rowToState(row) : null;
}

export function getGroupListeningState(userId: number, chatId: string, now = Date.now()): GroupListeningState | null {
  const state = stateFor(userId, chatId);
  if (!state) return null;
  if (state.status === "active" && state.activeUntil !== null && state.activeUntil <= now) return { ...state, status: "expired" };
  return state;
}

export function beginGroupListening(userId: number, chatId: string, requestedBy: string, workerId: string, senderId: string, messageId: string) {
  const sqlite = getSqlite();
  sqlite.prepare(`INSERT INTO ryze_group_listening_sessions
    (userId, chatId, status, requestedBy, workerId, senderId, messageId, durationMinutes, activeUntil, notifiedAt, createdAt, updatedAt)
    VALUES (?, ?, 'pending', ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)
    ON CONFLICT(userId, chatId) DO UPDATE SET status='pending', requestedBy=excluded.requestedBy,
      workerId=excluded.workerId, senderId=excluded.senderId, messageId=excluded.messageId,
      durationMinutes=NULL, activeUntil=NULL, notifiedAt=NULL, updatedAt=excluded.updatedAt`).run(
    userId, chatId, requestedBy, workerId, senderId, messageId, Date.now(), Date.now(),
  );
  return stateFor(userId, chatId)!;
}

export function activateGroupListening(userId: number, chatId: string, minutes: number, now = Date.now()) {
  const state = stateFor(userId, chatId);
  if (!state || state.status !== "pending") return null;
  const activeUntil = now + minutes * 60_000;
  getSqlite().prepare(`UPDATE ryze_group_listening_sessions SET status='active', durationMinutes=?, activeUntil=?, notifiedAt=NULL, updatedAt=? WHERE userId=? AND chatId=?`).run(minutes, activeUntil, now, userId, chatId);
  return stateFor(userId, chatId);
}

export function claimExpiredGroupListening(now = Date.now()): GroupListeningState[] {
  const sqlite = getSqlite();
  const rows = sqlite.prepare("SELECT * FROM ryze_group_listening_sessions WHERE status='active' AND activeUntil IS NOT NULL AND activeUntil <= ? AND notifiedAt IS NULL ORDER BY activeUntil ASC").all(now) as Array<Record<string, unknown>>;
  const claimed: GroupListeningState[] = [];
  const claim = sqlite.prepare("UPDATE ryze_group_listening_sessions SET status='expired', notifiedAt=?, updatedAt=? WHERE id=? AND status='active' AND notifiedAt IS NULL");
  for (const row of rows) {
    const claimedAt = Date.now();
    if (claim.run(claimedAt, claimedAt, Number(row.id)).changes === 1) claimed.push(rowToState({ ...row, status: "expired", notifiedAt: claimedAt }));
  }
  return claimed;
}

export function releaseExpiredGroupListeningClaim(state: GroupListeningState) {
  getSqlite().prepare("UPDATE ryze_group_listening_sessions SET status='active', notifiedAt=NULL, updatedAt=? WHERE id=? AND status='expired' AND notifiedAt IS NOT NULL").run(Date.now(), state.id);
}

export function listeningReplyKey(state: GroupListeningState) {
  return crypto.createHash("sha256").update(`group-listening-expiry:${state.userId}:${state.chatId}:${state.id}`).digest("hex");
}
