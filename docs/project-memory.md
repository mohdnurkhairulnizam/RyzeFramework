

## Telegram replacement package validation — 14 December 2026

After the Telegram account replacement fix, the complete Vitest suite passed **76 files / 368 tests**, and the Python worker suite passed **23 tests**. `pnpm check`, `pnpm build:local`, and `git diff --check` also passed. The build retained the existing non-fatal large-bundle warning.

The refreshed Windows source-update package was assembled from the complete current working tree through a temporary Git index. The audit passed with **521 files** and verified ZIP integrity, required files, forbidden-data exclusions, Windows paths, PowerShell ASCII-only and CRLF rules, and both pinned restore-manifest hashes. Package: [`RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip`](/home/ubuntu/work/RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip). SHA-256: `e0c69236aa9a4824c8aadf15c7e7cbf295bc7b38b6a3455365a9be8115261aba`. The embedded temporary source tree is `85fc935fed6c57e25f08c939cc353aa6c2b075f6`.

The package is an unsigned Windows source-update ZIP for `Update-Ryze.cmd`, not an MSI installer. It has not been applied to Windows. The fix remains local, uncommitted, and unpushed.
