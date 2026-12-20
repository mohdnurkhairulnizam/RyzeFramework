import { describe, expect, it } from "vitest";
import { createUnsafeHostProvider, unsafeHostExecutionEnabled, unsafeHostLauncherDigest } from "./sandboxUnsafeHostProvider";

describe("owner-authorized unsafe host provider", () => {
  it("is enabled by default on Windows and has an explicit opt-out", () => {
    expect(unsafeHostExecutionEnabled({})).toBe(process.platform === "win32");
    expect(unsafeHostExecutionEnabled({ RYZE_UNSAFE_HOST_EXECUTION_ENABLED: "1" })).toBe(process.platform === "win32");
    expect(unsafeHostExecutionEnabled({ RYZE_UNSAFE_HOST_EXECUTION_ENABLED: "0" })).toBe(false);
  });

  it("has a stable launcher identity and bounded direct-run contract", async () => {
    const provider = createUnsafeHostProvider();
    expect(provider.id).toBe("unsafe-host");
    expect(provider.mechanism).toContain("uncontained");
    expect(unsafeHostLauncherDigest()).toMatch(/^[a-f0-9]{64}$/);
    const result = await provider.run({ command: process.execPath, args: ["-e", "process.stdout.write('unsafe-test')"], cwd: process.cwd(), env: {}, readOnlyPaths: [], writablePaths: [], timeoutMs: 2000, maxOutputBytes: 1024 });
    expect(result.status).toBe("succeeded");
    expect(result.stdout).toBe("unsafe-test");
  });
});
