import { describe, expect, it } from "vitest";
import { hasOpenCodeCredential, isActiveOwnerToolSession, isActivePlannerContractBinding, isLoopbackAddress } from "./openCodeToolBridge";

const credentials = { username: "opencode", password: "test-password" };
const request = (authorization?: string) => ({ headers: authorization ? { authorization } : {} });

describe("live OpenCode tool bridge boundaries", () => {
  it("allows only an active owner dashboard session to execute tools", () => {
    expect(isActiveOwnerToolSession({ status: "active", telegramSubadminId: null })).toBe(true);
    expect(isActiveOwnerToolSession(null)).toBe(false);
    expect(isActiveOwnerToolSession({ status: "archived", telegramSubadminId: null })).toBe(false);
    expect(isActiveOwnerToolSession({ status: "active", telegramSubadminId: 42 })).toBe(false);
  });

  it("allows ordinary sessions but fail-closes planner sessions outside dispatched state", () => {
    expect(isActivePlannerContractBinding(null)).toBe(true);
    expect(isActivePlannerContractBinding({ status: "DISPATCHED" })).toBe(true);
    expect(isActivePlannerContractBinding({ status: "PREPARED" })).toBe(false);
    expect(isActivePlannerContractBinding({ status: "INCOMPLETE" })).toBe(false);
    expect(isActivePlannerContractBinding({ status: "INTERRUPTED" })).toBe(false);
  });

  it("accepts only the configured Basic credential", () => {
    const encoded = Buffer.from(`${credentials.username}:${credentials.password}`, "utf8").toString("base64");
    expect(hasOpenCodeCredential(request(`Basic ${encoded}`), credentials)).toBe(true);
    expect(hasOpenCodeCredential(request(`Basic ${Buffer.from("opencode:wrong", "utf8").toString("base64")}`), credentials)).toBe(false);
    expect(hasOpenCodeCredential(request("Bearer test-password"), credentials)).toBe(false);
    expect(hasOpenCodeCredential(request(), credentials)).toBe(false);
  });

  it("recognizes loopback addresses and rejects non-loopback peers", () => {
    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("::1")).toBe(true);
    expect(isLoopbackAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("192.168.1.10")).toBe(false);
    expect(isLoopbackAddress(undefined)).toBe(false);
  });
});
