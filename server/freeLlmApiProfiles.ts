import crypto from "node:crypto";
import { ENV } from "./_core/env";

export type FreeLlmApiProfile = {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  apiKeyMask: string;
  selected: boolean;
  createdAt: Date | null;
  updatedAt: Date | null;
};

type StoredProfile = FreeLlmApiProfile & { encryptedApiKey: string; userId?: number };
type ExportPayload = { schemaVersion: "ryze-freellmapi-profiles-v1"; exportedAt: string; profiles: Array<{ id: string; label: string; baseUrl: string; model: string; apiKey: string; selected: boolean }> };

function machineKey() {
  const stable = ENV.cookieSecret || ENV.localOwnerOpenId;
  return crypto.scryptSync(stable, "ryze-freellmapi-profile-v1", 32);
}

function encryptSecret(secret: string, key = machineKey()) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return `${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function decryptProfileSecret(value: string, key = machineKey()) {
  const [ivText, tagText, ciphertextText] = value.split(".");
  if (!ivText || !tagText || !ciphertextText) throw new Error("The stored FreeLLMAPI credential is invalid.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
}

function passphraseKey(passphrase: string, salt: Buffer) {
  return crypto.scryptSync(passphrase, salt, 32);
}

export function maskApiKey(apiKey: string) {
  if (apiKey.length <= 8) return "••••••••";
  return `${apiKey.slice(0, 4)}••••${apiKey.slice(-4)}`;
}

export function validateProfileInput(input: { label: string; baseUrl: string; model: string; apiKey: string }) {
  const label = input.label.trim();
  const apiKey = input.apiKey.trim();
  const model = input.model.trim();
  if (!label || label.length > 80) throw new Error("The FreeLLMAPI profile name is invalid.");
  if (apiKey.length < 8 || apiKey.length > 512 || !/^[A-Za-z0-9._~+/=-]+$/.test(apiKey)) throw new Error("The FreeLLMAPI key format was not accepted.");
  if (model.length > 256 || (model.length > 0 && !/^[A-Za-z0-9._:/-]+$/.test(model))) throw new Error("The model identifier is invalid.");
  let parsed: URL;
  try { parsed = new URL(input.baseUrl.trim()); } catch { throw new Error("Enter a complete FreeLLMAPI base URL."); }
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname.toLowerCase());
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback))) throw new Error("Use HTTPS for hosted gateways; HTTP is allowed only for a loopback gateway.");
  return { label, baseUrl: parsed.toString().replace(/\/+$/, ""), model, apiKey };
}

export function encryptProfileExport(profiles: StoredProfile[], passphrase: string) {
  if (passphrase.trim().length < 12) throw new Error("Use an export passphrase of at least 12 characters.");
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const payload: ExportPayload = {
    schemaVersion: "ryze-freellmapi-profiles-v1",
    exportedAt: new Date().toISOString(),
    profiles: profiles.map(profile => ({ id: profile.id, label: profile.label, baseUrl: profile.baseUrl, model: profile.model, apiKey: decryptProfileSecret(profile.encryptedApiKey), selected: profile.selected })),
  };
  const cipher = crypto.createCipheriv("aes-256-gcm", passphraseKey(passphrase, salt), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return JSON.stringify({ format: "ryze-freellmapi-profiles", version: 1, salt: salt.toString("base64url"), iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), ciphertext: ciphertext.toString("base64url") });
}

export function decryptProfileExport(serialized: string, passphrase: string) {
  if (passphrase.trim().length < 12) throw new Error("Use the passphrase that protected this export.");
  let envelope: any;
  try { envelope = JSON.parse(serialized); } catch { throw new Error("The FreeLLMAPI profile export is not valid JSON."); }
  if (envelope?.format !== "ryze-freellmapi-profiles" || envelope.version !== 1) throw new Error("This is not a supported Ryze FreeLLMAPI profile export.");
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", passphraseKey(passphrase, Buffer.from(envelope.salt, "base64url")), Buffer.from(envelope.iv, "base64url"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
    const payload = JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "base64url")), decipher.final()]).toString("utf8")) as ExportPayload;
    if (payload.schemaVersion !== "ryze-freellmapi-profiles-v1" || !Array.isArray(payload.profiles)) throw new Error("The export contents are invalid.");
    return payload;
  } catch { throw new Error("The export could not be decrypted. Check the passphrase and file integrity."); }
}

export function encryptStoredApiKey(apiKey: string) { return encryptSecret(apiKey); }
export function profileView(profile: StoredProfile): FreeLlmApiProfile { const { encryptedApiKey: _secret, userId: _owner, ...view } = profile; return view; }
