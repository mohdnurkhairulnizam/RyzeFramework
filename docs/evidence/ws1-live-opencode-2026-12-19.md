# WS1 live OpenCode acceptance — 2026-12-19

Result: conditional-partial-known-production-defects. Real OpenCode opencode v2.3.0 / Node v22.23.4 on linux. The real agent plugin reached the real Ryze bridge; canonical SQLite persisted the first task's memory. 2 tool calls were observed for the first task, followed by separate read calls in task two. Task one: COMPLETED / COMPLETED; task two: COMPLETED / COMPLETED. Duplicate memory write decision: duplicate. Call-ID correlation complete: true; captured IDs: 5. Live cancellation confirmed by OpenCode: true; provider connection closed: true.

The LLM provider was a controlled scripted OpenAI-compatible local HTTP server; it did not use remote inference. OpenCode, bridge execution, memory storage, and the production task lifecycle were live. Windows 10 Home and owner-side Telegram delivery remain unverified. OpenCode's actual format was a tool part with nested call/result state, not an observed detached tool-result message. The complete bounded request/response trace is in the sibling JSON evidence file.

## Production defects found and fixed by this workstream

WS1-01 (memory write accepted credential-like content) and WS1-02 (adapter ignored OpenCode part.id call IDs) were found in this acceptance run and fixed in source; see resolvedDefects in the evidence JSON. A live credential-write rejection was not exercised (unit-tested only).

## Reproduce

```bash
RYZE_LIVE_OPENCODE=1 npx vitest run server/liveOpenCodeAcceptance.test.ts
```
