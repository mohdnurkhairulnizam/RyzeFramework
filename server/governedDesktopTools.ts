import { z } from "zod";
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";
import type { CapabilityEntry, CapabilityState } from "./capabilityInventory";
import { desktopInspectionStatus, listDesktopWindows } from "./governedDesktopInspection";

const desktopResult = z.object({
  windows: z.array(z.object({
    pid: z.number().int().positive(),
    processName: z.string().min(1).max(60).regex(/^[A-Za-z0-9._-]+$/),
    title: z.string().max(120).refine(value => !/[\u0000-\u001f\u007f]/.test(value)),
  }).strict()).max(40),
}).strict();

let desktopToolRegistered = false;

export function registerGovernedDesktopTool(registry: OpenCodeToolRegistry): void {
  registry.register({
    name: "ryze_desktop_list_windows",
    description: "Read-only list of visible top-level window titles and processes on the owner's own Windows session; disabled unless RYZE_DESKTOP_INSPECTION_ENABLED=1. No input injection, window activation, screen capture or cross-session access.",
    risk: "L0_READ",
    inputSchema: z.toJSONSchema(z.object({}).strict(), { io: "input" }) as Record<string, unknown>,
    validateInput: value => z.object({}).strict().parse(value),
    execute: async () => {
      const status = desktopInspectionStatus();
      if (!status.available) throw new Error(status.reason);
      return { windows: await listDesktopWindows() };
    },
    validateResult: value => desktopResult.parse(value),
    timeoutMs: 8_000,
    maxResultBytes: 20_000,
  });
  desktopToolRegistered = true;
}

export function describeGovernedDesktopCapabilities(): CapabilityEntry[] {
  const status = desktopInspectionStatus();
  return [
    {
      id: "desktop.window_metadata_inspection",
      label: "Read-only desktop window metadata listing",
      category: "browser_desktop",
      description: "Lists visible top-level window process IDs, process names and titles on the owner's own Windows session; no input injection, activation, capture or cross-session access.",
      states: (status.platformSupported ? ["present_in_source", "installed", "registered"] : ["present_in_source", "unavailable"]) as CapabilityState[],
      disposition: status.available ? "available_now" : status.platformSupported ? "available_after_setup" : "unavailable",
      requiresOwnerAction: status.platformSupported && !status.enabled,
      detail: `${status.reason} Tool registered=${desktopToolRegistered}; input injection and screen capture are not provided.`,
    },
    {
      id: "browser.desktop_os_automation",
      label: "Arbitrary Windows desktop mouse, keyboard and window capture",
      category: "browser_desktop",
      description: "Operating-system-level input injection and pixel capture for arbitrary applications is not provided.",
      states: ["present_in_source", "unavailable"],
      disposition: "unavailable",
      requiresOwnerAction: true,
      detail: "Unavailable by design; the separate window-metadata tool cannot activate windows, inject input or capture screens.",
    },
  ];
}
