# WS1 live OpenCode acceptance — 2026-12-16

Result: conditional-partial-known-production-defects. Real OpenCode opencode v2.3.0 / Node v22.23.4 on linux. The real agent plugin reached the real Ryze bridge; canonical SQLite persisted the first task's memory. 2 tool calls were observed for the first task, followed by separate read calls in task two. Task one: COMPLETED / COMPLETED; task two: COMPLETED / COMPLETED. Duplicate memory write decision: not observed. Call-ID correlation complete: true; captured IDs: 6.

The LLM provider was a controlled scripted OpenAI-compatible local HTTP server; it did not use remote inference. OpenCode, bridge execution, memory storage, and the production task lifecycle were live. Windows 10 Home and owner-side Telegram delivery remain unverified. OpenCode's actual format was a tool part with nested call/result state, not an observed detached tool-result message. The complete bounded request/response trace is in the sibling JSON evidence file.

## Known production defects

The live memory write path lacks a non-secret content scanner. This is a high-severity credential-persistence boundary defect. The adapter also ignores OpenCode's native part.id call identifier, so structured evidence has null call IDs and name-only fallback correlation. Exact traces and minimal patch proposals are recorded in the evidence JSON.

## Reproduce

```bash
RYZE_LIVE_OPENCODE=1 npx vitest run server/liveOpenCodeAcceptance.test.ts
```
