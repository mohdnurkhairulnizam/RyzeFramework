import { afterEach, describe, expect, it, vi } from "vitest";
import { BROWSER_BRIDGE_HEALTH_URL } from "./browserBridgeAdapter";
import {
  createBrowserBridgeService,
  probeBrowserBridgeHealth,
  pythonLauncher,
  type BrowserBridgeHealth,
  type BrowserBridgeServiceDeps,
} from "./browserBridgeService";

const healthy: BrowserBridgeHealth = { healthy: true, detail: "healthy" };
const unreachable: BrowserBridgeHealth = { healthy: false, detail: "unreachable" };
const conflict: BrowserBridgeHealth = { healthy: false, detail: "unexpected-response" };

function fakeChild(pid = 4_242) {
  return { pid, killed: false, exitCode: null, once: vi.fn(), unref: vi.fn(), kill: vi.fn() };
}

function harness(overrides: Partial<BrowserBridgeServiceDeps> = {}) {
  const probes: BrowserBridgeHealth[] = [];
  let clock = 0;
  const deps: BrowserBridgeServiceDeps = {
    probe: vi.fn(async () => probes.shift() ?? unreachable),
    spawnBridge: vi.fn(() => fakeChild()),
    prepareRuntime: vi.fn(async () => ({ ready: true })),
    readBridgePid: vi.fn(async () => null),
    writeBridgePid: vi.fn(async () => undefined),
    removeBridgePid: vi.fn(async () => undefined),
    signalBridgePid: vi.fn(),
    delay: vi.fn(async () => { clock += 500; }),
    now: () => clock,
    ...overrides,
  };
  return { deps, probes };
}

describe("Browser Bridge health probe", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requires the fixed loopback health contract", async () => {
    const ok = vi.fn(async (url: string, init?: RequestInit) => new Response(JSON.stringify({ status: "ok", contract: "ryze-browser-bridge-v1" }), { status: 200 }));
    expect(await probeBrowserBridgeHealth(ok as unknown as typeof fetch)).toEqual(healthy);
    expect(ok.mock.calls[0]?.[0]).toBe(BROWSER_BRIDGE_HEALTH_URL);
    expect(ok.mock.calls[0]?.[1]).toMatchObject({ method: "GET" });

    const wrongContract = vi.fn(async (url: string) => new Response(JSON.stringify({ status: "ok", contract: "other" }), { status: 200 }));
    expect(await probeBrowserBridgeHealth(wrongContract as unknown as typeof fetch)).toEqual(conflict);

    const html = vi.fn(async (url: string) => new Response("<html>dashboard</html>", { status: 200 }));
    expect(await probeBrowserBridgeHealth(html as unknown as typeof fetch)).toEqual(conflict);

    const errorStatus = vi.fn(async (url: string) => new Response("{}", { status: 500 }));
    expect(await probeBrowserBridgeHealth(errorStatus as unknown as typeof fetch)).toEqual(conflict);

    const oversized = vi.fn(async (url: string) => new Response("x".repeat(4_000), { status: 200 }));
    expect(await probeBrowserBridgeHealth(oversized as unknown as typeof fetch)).toEqual(conflict);

    const refused = vi.fn(async (url: string) => { throw new TypeError("fetch failed"); });
    expect(await probeBrowserBridgeHealth(refused as unknown as typeof fetch)).toEqual(unreachable);
  });

  it("uses the platform-correct Python launcher", () => {
    const launcher = pythonLauncher();
    expect(launcher.command).toBe(process.platform === "win32" ? "py.exe" : "python3");
    expect(launcher.prefix).toEqual(process.platform === "win32" ? ["-3.12"] : []);
  });
});

describe("Browser Bridge service lifecycle", () => {
  it("reports running from health, not from an in-memory child handle", async () => {
    const { deps } = harness({ probe: vi.fn(async () => healthy) });
    const status = await createBrowserBridgeService(deps).status();
    expect(status).toMatchObject({ running: true, supervised: false, health: "healthy", origin: "http://127.0.0.1:8000", path: "/browse" });
  });

  it("reuses an already healthy bridge instead of spawning a second listener", async () => {
    const { deps } = harness({ probe: vi.fn(async () => healthy) });
    const result = await createBrowserBridgeService(deps).start();
    expect(result).toMatchObject({ running: true, started: false });
    expect(deps.spawnBridge).not.toHaveBeenCalled();
    expect(deps.prepareRuntime).not.toHaveBeenCalled();
  });

  it("refuses to start over a different service that already owns port 8000", async () => {
    const { deps } = harness({ probe: vi.fn(async () => conflict) });
    await expect(createBrowserBridgeService(deps).start()).rejects.toThrow(/Port 8000/);
    expect(deps.spawnBridge).not.toHaveBeenCalled();
  });

  it("spawns once, records the PID, and waits for the health contract", async () => {
    const { deps, probes } = harness();
    probes.push(unreachable, unreachable, healthy);
    const result = await createBrowserBridgeService(deps).start();
    expect(result).toMatchObject({ running: true, started: true });
    expect(deps.spawnBridge).toHaveBeenCalledTimes(1);
    expect(deps.writeBridgePid).toHaveBeenCalledWith(4_242);
    const status = await createBrowserBridgeService(deps).status();
    expect(status.prepared).toBe(false);
  });

  it("returns a bounded failure when the spawned process exits before becoming healthy", async () => {
    let child = fakeChild();
    const { deps, probes } = harness({ spawnBridge: vi.fn(() => child) });
    probes.push(unreachable, unreachable);
    deps.probe = vi.fn(async () => { child = { ...child, exitCode: 1 }; return unreachable; });
    const result = await createBrowserBridgeService(deps).start();
    expect(result).toMatchObject({ running: false, started: true, health: "unreachable" });
    expect(deps.removeBridgePid).toHaveBeenCalled();
  });

  it("signals a recorded bridge PID only while the health contract still answers", async () => {
    const { deps } = harness({
      probe: vi.fn(async () => healthy),
      readBridgePid: vi.fn(async () => 5_555),
    });
    const result = await createBrowserBridgeService(deps).stop();
    expect(deps.signalBridgePid).toHaveBeenCalledWith(5_555);
    expect(deps.removeBridgePid).toHaveBeenCalled();
    expect(result.running).toBe(true);
  });

  it("never signals a reused PID when the health contract is not present", async () => {
    const { deps } = harness({
      probe: vi.fn(async () => unreachable),
      readBridgePid: vi.fn(async () => 5_555),
    });
    const result = await createBrowserBridgeService(deps).stop();
    expect(deps.signalBridgePid).not.toHaveBeenCalled();
    expect(result.running).toBe(false);
  });

  it("kills the supervised child on stop", async () => {
    const child = fakeChild();
    const { deps, probes } = harness({ spawnBridge: vi.fn(() => child) });
    probes.push(unreachable, healthy, unreachable);
    const service = createBrowserBridgeService(deps);
    await service.start();
    const result = await service.stop();
    expect(child.kill).toHaveBeenCalled();
    expect(result.running).toBe(false);
  });
});
