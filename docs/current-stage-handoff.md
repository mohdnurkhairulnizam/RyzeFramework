

## Telegram replacement package validation — 14 December 2026

The complete validation suite was rerun after the Telegram account replacement fix. Vitest passed **76 files / 368 tests**. The Python worker suite passed **23 tests**. `pnpm check`, `pnpm build:local`, and `git diff --check` passed. The local build retained the existing non-fatal large-bundle warning.

A refreshed Windows source-update ZIP was assembled from the complete current working tree through a temporary Git index, without changing the real Git index. The package audit passed with **521 files**, ZIP integrity, required-file checks, forbidden-data exclusions, Windows path checks, PowerShell ASCII-only and CRLF checks, and both pinned restore-manifest hashes. The package is [`RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip`](/home/ubuntu/work/RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip). Its SHA-256 is `e0c69236aa9a4824c8aadf15c7e7cbf295bc7b38b6a3455365a9be8115261aba`, and its embedded source marker is temporary tree `85fc935fed6c57e25f08c939cc353aa6c2b075f6`.

This is an unsigned Windows source-update ZIP consumed by `Update-Ryze.cmd`, not an MSI installer. It has not been applied to Windows in this checkpoint. The Telegram replacement behavior and native Windows acceptance remain owner-run. No commit or push was made.

## Current owner acceptance — TASK 002 bounded Telegram smoke test — 17 December 2026, 19:54

The owner ran the working `f87710c` Windows package and confirmed through the file-manifest timestamp that `ryze-live-test-002.txt` was newly created at 19:54. The artifact was 125 bytes and matched SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa`. The exact document was delivered to the originating private Telegram chat, acknowledged by Telegram, and followed by Ryze's separate final confirmation.

This bounded Windows/Telegram smoke test is **PASS — owner-confirmed**. It closes the live TASK 002 blocker but is not full WS2 executable-skill acceptance. Keep the overall project disposition **STAGE 3 INCOMPLETE** until the independent Windows executable-skill containment and lifecycle gates are closed.

### WS2 dedicated Hyper-V VM worker (commit cd8b559) — 2026-12-17 continuation

- Added the provider-neutral structured run-bundle worker protocol (`ryze-hyperv-worker-protocol-v1`, `server/workerProtocol.ts`) with strict request/response validation, bounded limits and a bounded result file (≤32 KB).
- Added the VM-side runtime `scripts/sandbox/worker/worker.mjs` and the PowerShell Direct launcher `scripts/sandbox/ryze-hyperv-vm-worker.ps1` (ASCII + CRLF; parsed by hosted Windows CI).
- Added the fail-closed `windows-hyperv-vm` provider (`server/sandboxHypervWorkerProvider.ts`): verify-before-use of VM state, generation, secure boot, pinned image digest, pinned Node digest, reviewed worker runtime digest, non-admin account, firewall profiles and absence of network adapters. It never falls back to AppContainer, Job Objects or unrestricted Node.
- Added the independent worker boundary probe (`server/sandboxWorkerBoundaryProbe.ts`) covering 12 observation checks plus cancellation-tree termination; worker identity and probe digest are bound into revision evidence, approval/replay and stale-identity checks (`sandboxWorkerIdentityDigest`, `sandboxBundleDigest`).
- Added `server/sandboxFakeWorkerProvider.ts` (test-only; a regression test proves no production module imports it).
- Validation: full vitest 732 passed / 17 skipped (skips are Windows-only files), `tsc --noEmit` clean, `git diff --check` clean.
- Hosted-CI status: hosted `windows-2022` runners cannot create Hyper-V VMs (run 50063533366), so the probe harness reports `blocked` there by design. Real VM acceptance requires the owner device or a self-hosted nested-virtualization host: see [WS2 owner runbook](ws2-owner-runbook-hyperv-vm-worker.md).
- **WS2 is NOT closed.** The real Windows VM probe, Windows lifecycle and owner-device acceptance evidence are still outstanding.
