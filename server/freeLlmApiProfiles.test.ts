import { describe, expect, it } from "vitest";
import { decryptProfileExport, encryptProfileExport, encryptStoredApiKey, maskApiKey, profileView, validateProfileInput } from "./freeLlmApiProfiles";

describe("FreeLLMAPI profile protection", () => {
  const row = {
    id: "freellmapi_1234567890abcdef",
    label: "Primary gateway",
    baseUrl: "http://127.0.0.1:31415/v1",
    model: "router/auto",
    encryptedApiKey: encryptStoredApiKey("owner-secret-key-123"),
    apiKeyMask: maskApiKey("owner-secret-key-123"),
    selected: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("never returns the encrypted credential in the dashboard view", () => {
    const view = profileView(row);
    expect(view).not.toHaveProperty("encryptedApiKey");
    expect(view.model).toBe("");
    expect(view.apiKeyMask).toContain("••••");
  });

  it("round-trips profiles through a passphrase-protected envelope", () => {
    const exported = encryptProfileExport([row], "correct horse battery staple");
    expect(exported).not.toContain("owner-secret-key-123");
    const payload = decryptProfileExport(exported, "correct horse battery staple");
    expect(payload.profiles[0]).toMatchObject({ label: "Primary gateway", model: "", apiKey: "owner-secret-key-123", selected: true });
  });

  it("rejects the wrong passphrase", () => {
    const exported = encryptProfileExport([row], "correct horse battery staple");
    expect(() => decryptProfileExport(exported, "wrong passphrase here")).toThrow(/could not be decrypted/i);
  });

  it("accepts loopback HTTP but rejects hosted HTTP", () => {
    expect(validateProfileInput({ label: "Local", baseUrl: "http://localhost:31415/v1", model: "", apiKey: "abcdefgh123" }).baseUrl).toContain("localhost");
    expect(validateProfileInput({ label: "Local root", baseUrl: "http://127.0.0.1:31415", model: "", apiKey: "abcdefgh123" }).baseUrl).toBe("http://127.0.0.1:31415/v1");
    expect(validateProfileInput({ label: "Local", baseUrl: "http://localhost:31415/v1", model: "provider/specific-model", apiKey: "abcdefgh123" }).model).toBe("");
    expect(() => validateProfileInput({ label: "Hosted", baseUrl: "http://gateway.example/v1", model: "", apiKey: "abcdefgh123" })).toThrow(/HTTPS/i);
  });
});
