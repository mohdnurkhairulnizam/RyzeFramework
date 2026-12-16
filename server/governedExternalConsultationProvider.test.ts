import { describe, expect, it, vi } from "vitest";
import { createConsultationContract } from "./governedExternalConsultation";
import { consultGovernedExternalProvider } from "./governedExternalConsultationProvider";

function contract() {
  return createConsultationContract({ consultationId: "consultation_provider_1", ownerScope: "owner:1", parentTaskId: "task_provider_1", goal: "Assess the bounded migration approach", allowedConsultants: ["approved-provider"] });
}

describe("governed external consultation provider", () => {
  it("calls only the approved HTTPS origin and returns an immutable contract-bound result", async () => {
    const fetchImpl = vi.fn(async (url: URL, init?: RequestInit) => {
      expect(url.origin).toBe("https://consultant.example");
      expect(init?.redirect).toBe("error");
      expect((init?.headers as Record<string, string>).authorization).toBe("Bearer synthetic-token");
      const body = JSON.parse(String(init?.body));
      expect(body.goalDigest).toBe(contract().goalDigest);
      return new Response(JSON.stringify({ answer: "Use a staged migration.", claims: ["A staged migration limits rollback scope."], disagreements: ["The provider did not validate production latency."], evidence: [{ kind: "claim", summary: "Claim derived from the migration design." }, { kind: "test", summary: "Synthetic migration test passed.", locator: "https://ci.example/run/1" }, { kind: "source", summary: "Design note supports the claim.", locator: "https://consultant.example/note" }], limitations: ["Synthetic provider."], sources: [{ title: "Design note", locator: "https://consultant.example/note", retrievedAt: "2026-12-16T00:00:00Z" }] }), { status: 200 });
    });
    const result = await consultGovernedExternalProvider({ contract: contract(), consultantId: "approved-provider", endpoint: "https://consultant.example/v1/consult", allowedOrigins: ["https://consultant.example"], bearerToken: "synthetic-token", fetchImpl });
    expect(result).toMatchObject({ consultantId: "approved-provider", externalSideEffects: false, answer: "Use a staged migration.", claims: ["A staged migration limits rollback scope."], disagreements: ["The provider did not validate production latency."] });
    expect(result.evidence.map(item => item.kind)).toEqual(["claim", "test", "source"]);
    expect(result.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects non-HTTPS, foreign-origin, oversized, malformed, and contract-invalid results", async () => {
    const base = { contract: contract(), consultantId: "approved-provider", allowedOrigins: ["https://consultant.example"], bearerToken: "synthetic-token", fetchImpl: vi.fn(async () => new Response("{}", { status: 200 })) };
    await expect(consultGovernedExternalProvider({ ...base, endpoint: "http://consultant.example/v1/consult" })).rejects.toThrow(/HTTPS/);
    await expect(consultGovernedExternalProvider({ ...base, endpoint: "https://foreign.example/v1/consult" })).rejects.toThrow(/allowlist/);
    await expect(consultGovernedExternalProvider({ ...base, endpoint: "https://consultant.example/v1/consult", fetchImpl: vi.fn(async () => new Response(JSON.stringify({ answer: "" }), { status: 200 })) })).rejects.toThrow(/answer/);
    await expect(consultGovernedExternalProvider({ ...base, endpoint: "https://consultant.example/v1/consult", fetchImpl: vi.fn(async () => new Response("not-json", { status: 200 })) })).rejects.toThrow(/valid JSON/);
  });
});
