import type { SQLiteConsultationStore } from "./governedExternalConsultationStore";

export type ConsultationTelegramCommand =
  | { action: "start"; goal: string; consultantId: string }
  | { action: "status"; consultationId: string }
  | { action: "cancel"; consultationId: string };
const idPattern = /^[A-Za-z0-9_-]{8,100}$/;

export function parseConsultationTelegramCommand(text: string): ConsultationTelegramCommand | null {
  const normalized = text.trim();
  const start = /^\/consult(?:@\w+)?\s+start\s+(.+?)\s+--consultant\s+([A-Za-z0-9_-]{1,120})$/i.exec(normalized);
  if (start) return { action: "start", goal: start[1].trim().slice(0, 4000), consultantId: start[2] };
  const status = /^\/consult(?:@\w+)?\s+status\s+([A-Za-z0-9_-]{8,100})$/i.exec(normalized);
  if (status && idPattern.test(status[1])) return { action: "status", consultationId: status[1] };
  const cancel = /^\/consult(?:@\w+)?\s+cancel\s+([A-Za-z0-9_-]{8,100})$/i.exec(normalized);
  if (cancel && idPattern.test(cancel[1])) return { action: "cancel", consultationId: cancel[1] };
  return null;
}

export function isConsultationTelegramCommand(text: string) { return /^\/consult(?:@\w+)?(?:\s|$)/i.test(text.trim()); }

export async function handleConsultationTelegramCommand(input: {
  userId: number;
  ownerScope: string;
  text: string;
  store: SQLiteConsultationStore;
  onStart?: (command: Extract<ConsultationTelegramCommand, { action: "start" }>) => Promise<string>;
  onCancel?: (consultationId: string) => boolean;
}) {
  const command = parseConsultationTelegramCommand(input.text);
  if (!command) throw new Error("Use `/consult start <bounded goal> --consultant <approved-id>`, `/consult status <consultation-id>`, or `/consult cancel <consultation-id>`.");
  if (command.action === "start") {
    if (!input.onStart) throw new Error("External consultation is not started: the authenticated durable dispatcher is unavailable.");
    return input.onStart(command);
  }
  const record = input.store.get(input.userId, command.consultationId);
  if (!record) throw new Error("No consultation with that identifier exists for this owner.");
  if (command.action === "status") return `Consultation ${record.contract.consultationId}: ${record.status}; rounds=${record.rounds.length}; evidence=${record.acceptedEvidenceDigest ?? "none"}; stop=${record.stopReason ?? "none"}.`;
  if (["accepted", "stopped", "failed", "interrupted"].includes(record.status)) return `Consultation ${record.contract.consultationId} is already terminal (${record.status}); no duplicate cancellation was performed.`;
  input.onCancel?.(record.contract.consultationId);
  await input.store.update({ ...record, status: "interrupted", stopReason: "Owner cancellation received through the authenticated private Telegram chat.", updatedAt: new Date().toISOString() });
  return `Consultation ${record.contract.consultationId} was interrupted. Any uncertain provider request will not be replayed automatically.`;
}
