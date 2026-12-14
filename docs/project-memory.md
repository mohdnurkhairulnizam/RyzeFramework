

## Telegram replacement package validation — 14 December 2026

After the Telegram account replacement fix, the complete Vitest suite passed **76 files / 368 tests**, and the Python worker suite passed **23 tests**. `pnpm check`, `pnpm build:local`, and `git diff --check` also passed. The build retained the existing non-fatal large-bundle warning.

The refreshed Windows source-update package was assembled from the complete current working tree through a temporary Git index. The audit passed with **521 files** and verified ZIP integrity, required files, forbidden-data exclusions, Windows paths, PowerShell ASCII-only and CRLF rules, and both pinned restore-manifest hashes. Package: [`RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip`](/home/ubuntu/work/RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip). SHA-256: `e0c69236aa9a4824c8aadf15c7e7cbf295bc7b38b6a3455365a9be8115261aba`. The embedded temporary source tree is `85fc935fed6c57e25f08c939cc353aa6c2b075f6`.

The package is an unsigned Windows source-update ZIP for `Update-Ryze.cmd`, not an MSI installer. It had not been applied to Windows at the time of this package record. The implementation was subsequently committed and pushed; this package remains historical and is superseded by the later live-testing package recorded below.

## FreeLLMAPI/OpenCode response polling fix — 14 December 2026

The new Telegram-originated two-minute failure was a recurrence of the same user-visible timeout wording documented in the Stage 2 plan, but not evidence that FreeLLMAPI itself exceeded two minutes. The prior Stage 2 incident was historical and later owner-tested successfully almost immediately. Repository tracing confirmed the ordinary Telegram path is `runOpenCodeChat` → `sendOpenCodePrompt`; it does not invoke `governedOpenCodeRunner`, `governedOpenCodeWorkspace`, or self-modification activation.

The confirmed repository defect was an OpenCode API response-shape mismatch. Current `/api/session/{id}/message` entries can be shaped as `{ info: AssistantMessage, parts: Part[] }`, while the adapter only inspected flat top-level assistant metadata. It therefore discarded valid completed assistant replies and eventually emitted the generic two-minute timeout. `server/openCode.ts` now normalizes nested `info`/`parts` entries while retaining the older flat shape and the existing bounded deadline, text-size limit, and tool-call continuation behavior. A focused regression test covers the current nested shape; `server/openCode.test.ts` passes 9/9. Target-Windows live verification remains pending because the connected sandbox has no access to the user's Windows sidecar logs or runtime.

The live-testing package is [`RyzeFramework-Windows-FreeLLMAPI-OpenCode-Polling-Fix-LiveTest-20261214.zip`](/home/ubuntu/upload/RyzeFramework-Windows-FreeLLMAPI-OpenCode-Polling-Fix-LiveTest-20261214.zip), an unsigned source-update ZIP for `Update-Ryze.cmd`, not an MSI. It contains 521 files and passed the package audit, patched-source check, runtime-data exclusion check, and critical restore-file hash checks. SHA-256: `df4c88d2b09c104d826fd494b47c32067ac231637459b8116b1d68d62b672fc0`.
