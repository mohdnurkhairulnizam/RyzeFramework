import { describe, expect, it } from "vitest";
import { APPROVAL_REQUEST_TTL_MS, approvalExpiresAt, isApprovalCurrent } from "./approvalRequests";

describe("durable approval expiry", () => {
  it("assigns the fixed bounded approval window", () => {
    expect(APPROVAL_REQUEST_TTL_MS).toBe(15 * 60 * 1000);
    expect(approvalExpiresAt(1_000).getTime()).toBe(1_000 + APPROVAL_REQUEST_TTL_MS);
  });

  it("fails closed for missing, invalid, and boundary-expired timestamps", () => {
    expect(isApprovalCurrent(new Date(2_000), 1_999)).toBe(true);
    expect(isApprovalCurrent(2_000, 2_000)).toBe(false);
    expect(isApprovalCurrent(null, 1_000)).toBe(false);
    expect(isApprovalCurrent(Number.NaN, 1_000)).toBe(false);
  });
});
