/**
 * Credential-persistence guard (Stage 3 WS1/WS5).
 *
 * Canonical memory, research findings, Telegram logs and task journals must never
 * persist credentials. Model output is untrusted, so every path that stores
 * model-originated text calls this guard before writing. The guard never logs
 * or echoes the rejected content: callers receive a fixed error message.
 */

const SECRET_PATTERNS: RegExp[] = [
  // OpenAI / Anthropic / Stripe-style prefixed keys
  /\b(sk|pk|rk)[-_](live|test|proj)?[-_]?[A-Za-z0-9]{16,}\b/,
  // GitHub tokens
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  // Google API keys
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  // AWS access key ids
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/,
  // Slack tokens
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/,
  // Telegram bot tokens
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/,
  // JWTs
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  // PEM private keys
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  // bearer tokens / assignments of secrets
  /\bbearer\s+[A-Za-z0-9._~+\/=-]{16,}/i,
  /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|auth[_-]?token)\b\s*[:=]\s*["']?[^\s"']{8,}/i,
];

export const NON_SECRET_VIOLATION = "Content appears to contain a credential or secret and was not stored. Credentials belong only in the encrypted account vault.";

export function containsSecretLikeContent(text: string): boolean {
  return SECRET_PATTERNS.some(pattern => pattern.test(text));
}

export function assertNonSecretContent(...texts: Array<string | undefined | null>): void {
  for (const text of texts) {
    if (typeof text === "string" && containsSecretLikeContent(text)) throw new Error(NON_SECRET_VIOLATION);
  }
}
