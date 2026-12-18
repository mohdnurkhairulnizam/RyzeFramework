import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const dbMocks = vi.hoisted(() => ({
  addMemory: vi.fn(),
  addTaskLog: vi.fn(),
  awardSkill: vi.fn(),
  createSession: vi.fn(),
  createTask: vi.fn(),
  ensureSession: vi.fn(),
  exportUserSandbox: vi.fn(),
  getDashboard: vi.fn(),
  getTask: vi.fn(),
  listFiles: vi.fn(),
  saveFileMetadata: vi.fn(),
  searchMemory: vi.fn(),
  updateSafeSettings: vi.fn(),
  updateTask: vi.fn(),
}));
const storageMocks = vi.hoisted(() => ({ storagePut: vi.fn() }));
const teachingMocks = vi.hoisted(() => ({
  handleConversationalTeaching: vi.fn().mockResolvedValue({ handled: false }),
}));
const selfCapabilityMocks = vi.hoisted(() => ({
  requestSelfCapabilityInspection: vi.fn(),
}));
const catalogAdapterPersistenceMocks = vi.hoisted(() => ({
  activateBrowserBridgeCatalogAdapterProposal: vi.fn(),
  approveCatalogAdapterProposal: vi.fn(),
  blockCatalogAdapterProposal: vi.fn(),
  editCatalogAdapterProposal: vi.fn(),
  getCatalogAdapterProposal: vi.fn(),
  listCatalogAdapterProposals: vi.fn(),
  removeCatalogAdapterProposal: vi.fn(),
  restoreCatalogAdapterProposal: vi.fn(),
  retryBlockedCatalogAdapterProposal: vi.fn(),
  saveCatalogAdapterProposal: vi.fn(),
  validateStoredCatalogAdapterProposal: vi.fn(),
}));

vi.mock("./db", () => dbMocks);
vi.mock("./storage", () => storageMocks);
vi.mock("./conversationalTeaching", () => teachingMocks);
vi.mock("./selfCapabilityInspection", () => selfCapabilityMocks);
vi.mock("./catalogAdapterPersistence", () => catalogAdapterPersistenceMocks);

import { appRouter } from "./routers";

function callerFor(userId: number) {
  const ctx: TrpcContext = {
    user: {
      id: userId,
      openId: `user-${userId}`,
      name: `User ${userId}`,
      email: `user-${userId}@example.com`,
      loginMethod: "manus",
      role: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
  return appRouter.createCaller(ctx);
}

const userOneDashboard = {
  settings: { userId: 1, externalLlmEnabled: false, emailEnabled: false, telegramEnabled: false },
  sessions: [{ id: "session-1", userId: 1 }],
  tasks: [{ id: "task-1", userId: 1 }],
  logs: [{ id: 1, userId: 1, taskId: "task-1" }],
  memory: [{ id: "memory-1", userId: 1 }],
  skills: [{ id: 1, userId: 1 }],
  files: [{ id: "file-1", userId: 1 }],
};

describe("authenticated PROJECT RYZE procedures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getDashboard.mockImplementation(async (userId: number) => userId === 1 ? userOneDashboard : { ...userOneDashboard, settings: { ...userOneDashboard.settings, userId }, sessions: [], tasks: [], logs: [], memory: [], skills: [], files: [] });
    dbMocks.exportUserSandbox.mockImplementation(async (userId: number) => ({ schemaVersion: "ryze-sandbox-v1", settings: { userId, externalLlmEnabled: false, emailEnabled: false, telegramEnabled: false }, sessions: userId === 1 ? userOneDashboard.sessions : [], tasks: userId === 1 ? userOneDashboard.tasks : [], taskLogs: userId === 1 ? userOneDashboard.logs : [], memory: userId === 1 ? userOneDashboard.memory : [], skills: userId === 1 ? userOneDashboard.skills : [], files: userId === 1 ? userOneDashboard.files : [] }));
  });

  it("passes the signed-in user ID to the actual dashboard and export procedures", async () => {
    const owner = callerFor(1);
    const otherUser = callerFor(2);
    const ownerDashboard = await owner.ryze.dashboard();
    const otherDashboard = await otherUser.ryze.dashboard();
    const ownerExport = await owner.ryze.exportData();
    const otherExport = await otherUser.ryze.exportData();

    expect(dbMocks.getDashboard).toHaveBeenNthCalledWith(1, 1);
    expect(dbMocks.getDashboard).toHaveBeenNthCalledWith(2, 2);
    expect(dbMocks.exportUserSandbox).toHaveBeenNthCalledWith(1, 1);
    expect(dbMocks.exportUserSandbox).toHaveBeenNthCalledWith(2, 2);
    expect(ownerDashboard.sessions).toEqual([{ id: "session-1", userId: 1 }]);
    expect(otherDashboard.sessions).toEqual([]);
    expect(ownerExport.files).toEqual([{ id: "file-1", userId: 1 }]);
    expect(otherExport.files).toEqual([]);
  });

  it("does not reveal or cancel an OpenCode task owned by another user", async () => {
    const taskId = "task_foreigncancel01";
    dbMocks.getTask.mockImplementation(async (userId: number, requestedTaskId: string) =>
      userId === 1 && requestedTaskId === taskId ? { id: taskId, userId: 1, status: "IN_PROGRESS" } : null);

    await expect(callerFor(2).ryze.cancelOpenCodeTask({ taskId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(dbMocks.getTask).toHaveBeenCalledWith(2, taskId);
  });

  it("exposes WP-6 only through an authenticated owner-scoped read-only request", async () => {
    const report = { readOnly: true, summary: "bounded self-report" };
    selfCapabilityMocks.requestSelfCapabilityInspection.mockResolvedValue(report);

    const owner = callerFor(1);
    await expect(owner.ryze.selfCapabilityInspection()).resolves.toEqual(report);
    expect(selfCapabilityMocks.requestSelfCapabilityInspection).toHaveBeenCalledWith(1);

    const anonymous = appRouter.createCaller({
      user: null,
      req: {} as TrpcContext["req"],
      res: {} as TrpcContext["res"],
    });
    await expect(anonymous.ryze.selfCapabilityInspection()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("inspects catalog adapter proposals only within the signed-in owner's scope", async () => {
    const ownerProposal = {
      id: "catalog_adapter_1234567890abcdef",
      proposalHash: "a".repeat(64),
      status: "validated",
      ownerScope: "owner:1",
      validationEvidence: "catalog-adapter-static-v1:aaaaaaaaaaaaaaaa",
      ownerApprovalId: null,
      rollbackCheckpointId: null,
      recipeKey: "weather-v1",
    };
    catalogAdapterPersistenceMocks.listCatalogAdapterProposals.mockImplementation(async (userId: number) => userId === 1 ? [ownerProposal] : []);
    catalogAdapterPersistenceMocks.getCatalogAdapterProposal.mockImplementation(async (userId: number, id: string) => userId === 1 && id === ownerProposal.id ? ownerProposal : null);

    const owner = callerFor(1);
    const otherUser = callerFor(2);
    await expect(owner.ryze.catalogAdapterProposals()).resolves.toEqual([ownerProposal]);
    await expect(owner.ryze.catalogAdapterProposal({ id: ownerProposal.id })).resolves.toEqual(ownerProposal);
    await expect(otherUser.ryze.catalogAdapterProposals()).resolves.toEqual([]);
    await expect(otherUser.ryze.catalogAdapterProposal({ id: ownerProposal.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(catalogAdapterPersistenceMocks.listCatalogAdapterProposals).toHaveBeenNthCalledWith(1, 1, undefined);
    expect(catalogAdapterPersistenceMocks.listCatalogAdapterProposals).toHaveBeenNthCalledWith(2, 2, undefined);
    expect(catalogAdapterPersistenceMocks.getCatalogAdapterProposal).toHaveBeenNthCalledWith(1, 1, ownerProposal.id);
    expect(catalogAdapterPersistenceMocks.getCatalogAdapterProposal).toHaveBeenNthCalledWith(2, 2, ownerProposal.id);
  });

  it("requires the inspected hash and explicit dashboard confirmation for approval and activation", async () => {
    const owner = callerFor(1);
    const command = {
      proposalId: "catalog_adapter_1234567890abcdef",
      expectedProposalHash: "a".repeat(64),
      ownerConfirmed: true as const,
      requestedFrom: "dashboard" as const,
    };
    catalogAdapterPersistenceMocks.approveCatalogAdapterProposal.mockResolvedValue({ status: "approved" });
    catalogAdapterPersistenceMocks.activateBrowserBridgeCatalogAdapterProposal.mockResolvedValue({ status: "active" });

    await expect(owner.ryze.approveCatalogAdapterProposal(command)).resolves.toEqual({ status: "approved" });
    await expect(owner.ryze.activateBrowserBridgeCatalogAdapterProposal(command)).resolves.toEqual({ status: "active" });
    expect(catalogAdapterPersistenceMocks.approveCatalogAdapterProposal).toHaveBeenCalledWith(1, command.proposalId, command.expectedProposalHash);
    expect(catalogAdapterPersistenceMocks.activateBrowserBridgeCatalogAdapterProposal).toHaveBeenCalledWith(1, command.proposalId, command.expectedProposalHash);

    await expect(owner.ryze.approveCatalogAdapterProposal({ ...command, ownerConfirmed: false })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(owner.ryze.activateBrowserBridgeCatalogAdapterProposal({ ...command, requestedFrom: "api" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(owner.ryze.approveCatalogAdapterProposal({ ...command, expectedProposalHash: "stale" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("retries a recoverable generated-note storage failure through the actual authenticated task procedure", async () => {
    const persistedTask: Record<string, unknown> = { id: "task-generated", userId: 1, sessionId: "session-1", prompt: "create a briefing note", action: "generate_note", status: "PENDING", retryCount: 0 };
    const persistedLogs: Array<Record<string, unknown>> = [];
    dbMocks.ensureSession.mockResolvedValue({ id: "session-1", userId: 1 });
    dbMocks.createTask.mockResolvedValue(persistedTask);
    dbMocks.saveFileMetadata.mockResolvedValue({ id: "file_generated_12345678", userId: 1 });
    dbMocks.updateTask.mockImplementation(async (_userId: number, _taskId: string, values: Record<string, unknown>) => Object.assign(persistedTask, values));
    dbMocks.addTaskLog.mockImplementation(async (_userId: number, taskId: string, actor: string, level: string, message: string) => {
      persistedLogs.push({ id: persistedLogs.length + 1, userId: 1, taskId, actor, level, message });
    });
    dbMocks.getDashboard.mockImplementation(async (userId: number) => ({
      settings: { userId, externalLlmEnabled: false, emailEnabled: false, telegramEnabled: false },
      sessions: [{ id: "session-1", userId }],
      tasks: userId === 1 ? [persistedTask] : [],
      logs: userId === 1 ? persistedLogs : [],
      memory: [],
      skills: [],
      files: [],
    }));
    storageMocks.storagePut.mockRejectedValueOnce(new Error("Temporary storage timeout")).mockResolvedValueOnce({ key: "ryze/1/generated/note.md", url: "/manus-storage/ryze/1/generated/note.md" });

    const caller = callerFor(1);
    const result = await caller.ryze.submitTask({ prompt: "create a briefing note" });
    const dashboard = await caller.ryze.dashboard();

    expect(result).toMatchObject({ taskId: "task-generated", mode: "demo", success: true, fileId: "file_generated_12345678" });
    expect(storageMocks.storagePut).toHaveBeenCalledTimes(2);
    expect(dbMocks.updateTask).toHaveBeenCalledWith(1, "task-generated", expect.objectContaining({ retryCount: 1 }));
    expect(dbMocks.addTaskLog).toHaveBeenCalledWith(1, "task-generated", "nerd", "warning", expect.stringContaining("Attempt 1/3"));
    expect(dbMocks.saveFileMetadata).toHaveBeenCalledWith(1, expect.objectContaining({ taskId: "task-generated", source: "generated" }));
    expect(dbMocks.updateTask).toHaveBeenCalledWith(1, "task-generated", expect.objectContaining({ retryCount: 1 }));
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(1, "task-generated", expect.objectContaining({ status: "COMPLETED" }));
    expect(dashboard.tasks).toEqual([expect.objectContaining({ id: "task-generated", status: "COMPLETED", retryCount: 1 })]);
    expect(dashboard.logs).toEqual(expect.arrayContaining([expect.objectContaining({ taskId: "task-generated", level: "warning", message: expect.stringContaining("Attempt 1/3") })]));
  });

  it("mounts the WP-7 alternative-method loop through a normal retry-demo submission", async () => {
    const persistedTask: Record<string, unknown> = { id: "task_retrydemo01", userId: 1, sessionId: "session-1", prompt: "retry demo with a safe local task", action: "retry_demo", status: "PENDING", retryCount: 0 };
    const persistedLogs: Array<Record<string, unknown>> = [];
    dbMocks.ensureSession.mockResolvedValue({ id: "session-1", userId: 1 });
    dbMocks.createTask.mockResolvedValue(persistedTask);
    dbMocks.searchMemory.mockResolvedValue([]);
    dbMocks.addMemory.mockResolvedValue({ id: "memory-wp7", userId: 1 });
    dbMocks.updateTask.mockImplementation(async (_userId: number, _taskId: string, values: Record<string, unknown>) => Object.assign(persistedTask, values));
    dbMocks.addTaskLog.mockImplementation(async (_userId: number, taskId: string, actor: string, level: string, message: string) => {
      persistedLogs.push({ id: persistedLogs.length + 1, userId: 1, taskId, actor, level, message });
    });
    dbMocks.getDashboard.mockImplementation(async (userId: number) => ({
      settings: { userId, externalLlmEnabled: false, emailEnabled: false, telegramEnabled: false },
      sessions: [{ id: "session-1", userId }],
      tasks: userId === 1 ? [persistedTask] : [],
      logs: userId === 1 ? persistedLogs : [],
      memory: [],
      skills: [],
      files: [],
    }));

    const result = await callerFor(1).ryze.submitTask({ prompt: persistedTask.prompt as string });
    const dashboard = await callerFor(1).ryze.dashboard();

    expect(result).toEqual({ taskId: "task_retrydemo01", mode: "demo", success: true });
    expect(dbMocks.searchMemory).toHaveBeenCalledWith(1, expect.stringContaining("wp7"));
    expect(dbMocks.addMemory).toHaveBeenCalledTimes(2);
    expect(dbMocks.addMemory).toHaveBeenNthCalledWith(1, 1, expect.objectContaining({ kind: "wp7_method_attempt", outcome: "FAIL", content: expect.stringContaining("goal=retry demo with a safe local task") }));
    expect(dbMocks.addMemory).toHaveBeenNthCalledWith(1, 1, expect.objectContaining({ content: expect.stringContaining("method=demo:retry:primary") }));
    expect(dbMocks.addMemory).toHaveBeenNthCalledWith(2, 1, expect.objectContaining({ kind: "wp7_method_attempt", outcome: "SUCCESS", content: expect.stringContaining("method=demo:retry:fallback") }));
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(1, "task_retrydemo01", expect.objectContaining({ status: "COMPLETED", retryCount: 1 }));
    expect(dashboard.logs).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: expect.stringContaining("WP-7 attempt 1") }),
      expect.objectContaining({ message: expect.stringContaining("Fallback safe-demo method") }),
    ]));
  });
});
