import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createConsultationContract, consultationContractDigest } from "./governedExternalConsultation";
import { ensureExternalConsultationSchema } from "./db";
import { SQLiteConsultationStore } from "./governedExternalConsultationStore";
import { handleConsultationTelegramCommand, parseConsultationTelegramCommand } from "./governedExternalConsultationTelegram";
import type { ConsultationRecord } from "./governedExternalConsultationLoop";

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON; CREATE TABLE users (id INTEGER PRIMARY KEY); CREATE TABLE ryze_tasks (id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id)); INSERT INTO users VALUES (1); INSERT INTO ryze_tasks VALUES ('task_tg_1', 1);");
  ensureExternalConsultationSchema(sqlite);
  return sqlite;
}
function record(): ConsultationRecord {
  const contract = createConsultationContract({ consultationId: "consultation_tg_1", ownerScope: "owner:1", parentTaskId: "task_tg_1", goal: "Assess a Telegram consultation workflow", allowedConsultants: ["approved-provider"] });
  return { contract, contractDigest: consultationContractDigest(contract), status: "running", rounds: [], updatedAt: new Date().toISOString() };
}

describe("owner Telegram consultation commands", () => {
  it("parses only bounded start/status/cancel forms", () => {
    expect(parseConsultationTelegramCommand("/consult start assess migration --consultant approved-provider")).toEqual({ action: "start", goal: "assess migration", consultantId: "approved-provider" });
    expect(parseConsultationTelegramCommand("/consult status consultation_tg_1")).toEqual({ action: "status", consultationId: "consultation_tg_1" });
    expect(parseConsultationTelegramCommand("/consult cancel consultation_tg_1")).toEqual({ action: "cancel", consultationId: "consultation_tg_1" });
    expect(parseConsultationTelegramCommand("/consult start anything --consultant bad/id")).toBeNull();
  });

  it("uses durable status and cancellation, while refusing unconfigured starts", async () => {
    const sqlite = setup();
    const store = new SQLiteConsultationStore(sqlite);
    await store.create(record());
    await expect(handleConsultationTelegramCommand({ userId: 1, ownerScope: "owner:1", text: "/consult start assess migration --consultant approved-provider", store })).rejects.toThrow(/not started/);
    await expect(handleConsultationTelegramCommand({ userId: 1, ownerScope: "owner:1", text: "/consult status consultation_tg_1", store })).resolves.toMatch(/running/);
    await expect(handleConsultationTelegramCommand({ userId: 1, ownerScope: "owner:1", text: "/consult cancel consultation_tg_1", store })).resolves.toMatch(/interrupted/);
    expect(store.get(1, "consultation_tg_1")?.status).toBe("interrupted");
    sqlite.close();
  });
});
