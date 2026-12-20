import { beforeEach, describe, expect, it, vi } from "vitest";
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";
import { executeOpenCodeToolCall } from "./openCodeToolExecutor";

const desktopMocks = vi.hoisted(() => ({
  status: vi.fn(),
  list: vi.fn(),
}));

vi.mock("./governedDesktopInspection", async importOriginal => {
  const actual = await importOriginal<typeof import("./governedDesktopInspection")>();
  return {
    ...actual,
    desktopInspectionStatus: desktopMocks.status,
    listDesktopWindows: desktopMocks.list,
  };
});

import { registerGovernedDesktopTool } from "./governedDesktopTools";

const context = {
  ownerId: 1,
  origin: { kind: "dashboard" as const, ownerId: 1, senderId: "owner" },
  requestedBy: "model" as const,
  ownerConfirmed: false,
  runtime: "enabled" as const,
  maximumRisk: "L1_LOCAL_WRITE" as const,
};

function registry() {
  const value = new OpenCodeToolRegistry();
  registerGovernedDesktopTool(value);
  return value;
}

describe("governed desktop metadata tool integration", () => {
  beforeEach(() => {
    desktopMocks.status.mockReset();
    desktopMocks.list.mockReset();
  });

  it("executes the registered read-only tool and validates bounded window results", async () => {
    desktopMocks.status.mockReturnValue({
      version: "ryze-desktop-inspection-v1",
      enabled: true,
      platformSupported: true,
      available: true,
      reason: "Read-only window metadata listing is enabled.",
    });
    desktopMocks.list.mockResolvedValue([
      { pid: 4321, processName: "notepad.exe", title: "Notes" },
    ]);

    const result = await executeOpenCodeToolCall(registry(), "ryze_desktop_list_windows", {}, context);

    expect(result.status).toBe("completed");
    if (result.status === "completed") {
      expect(result.value).toEqual({
        windows: [{ pid: 4321, processName: "notepad.exe", title: "Notes" }],
      });
      expect(result.audit.decision).toBe("result_validated");
    }
    expect(desktopMocks.status).toHaveBeenCalledOnce();
    expect(desktopMocks.list).toHaveBeenCalledOnce();
    expect(desktopMocks.list).toHaveBeenCalledWith();
  });

  it("fails closed when desktop inspection is disabled and never invokes the Windows query", async () => {
    desktopMocks.status.mockReturnValue({
      version: "ryze-desktop-inspection-v1",
      enabled: false,
      platformSupported: true,
      available: false,
      reason: "Desktop inspection is disabled.",
    });

    const result = await executeOpenCodeToolCall(registry(), "ryze_desktop_list_windows", {}, context);

    expect(result.status).toBe("execution_failed");
    expect(desktopMocks.status).toHaveBeenCalledOnce();
    expect(desktopMocks.list).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/powershell\.exe|CommandLine|processIdentity/i);
  });

  it("rejects malformed desktop result data instead of returning it to the model", async () => {
    desktopMocks.status.mockReturnValue({
      version: "ryze-desktop-inspection-v1",
      enabled: true,
      platformSupported: true,
      available: true,
      reason: "Read-only window metadata listing is enabled.",
    });
    desktopMocks.list.mockResolvedValue([
      { pid: 0, processName: "notepad.exe", title: "Notes" },
    ]);

    const result = await executeOpenCodeToolCall(registry(), "ryze_desktop_list_windows", {}, context);

    expect(result.status).toBe("result_rejected");
    expect(desktopMocks.list).toHaveBeenCalledOnce();
  });
});
