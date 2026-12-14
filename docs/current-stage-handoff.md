

## Telegram replacement package validation — 14 December 2026

The complete validation suite was rerun after the Telegram account replacement fix. Vitest passed **76 files / 368 tests**. The Python worker suite passed **23 tests**. `pnpm check`, `pnpm build:local`, and `git diff --check` passed. The local build retained the existing non-fatal large-bundle warning.

A refreshed Windows source-update ZIP was assembled from the complete current working tree through a temporary Git index, without changing the real Git index. The package audit passed with **521 files**, ZIP integrity, required-file checks, forbidden-data exclusions, Windows path checks, PowerShell ASCII-only and CRLF checks, and both pinned restore-manifest hashes. The package is [`RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip`](/home/ubuntu/work/RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip). Its SHA-256 is `e0c69236aa9a4824c8aadf15c7e7cbf295bc7b38b6a3455365a9be8115261aba`, and its embedded source marker is temporary tree `85fc935fed6c57e25f08c939cc353aa6c2b075f6`.

This is an unsigned Windows source-update ZIP consumed by `Update-Ryze.cmd`, not an MSI installer. It has not been applied to Windows in this checkpoint. The Telegram replacement behavior and native Windows acceptance remain owner-run. No commit or push was made.
