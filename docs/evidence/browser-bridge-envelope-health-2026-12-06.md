# Browser Bridge success-envelope and service-health diagnosis — 6 December 2026

## Evidence classification

This is a repository diagnosis with sandbox tests only. It is not Windows acceptance, it does not prove that a live browser read succeeded, and it does not advance any blueprint stage. Stage 1 remains **PARTIAL**, Stage 2 is closed only for its approved signoff scope, Stage 3 remains **INCOMPLETE**, and Stage 4 remains **design-only**.

## What the owner's 19:46 report established

The owner-supplied dashboard snapshot showed proposal `catalog_adapter_khwmx0p0YlF2Plcd` as `active`, the Browser Bridge service as **prepared** with **Start Browser Bridge** available, and a chat result of `success: false`, no returned URL or markdown, and `Ryze rejected the tool request.` Those facts are control-plane and UI observations. They do not show that a tool request reached the sidecar, and they do not identify which failure category the updated plugin would report.

## Defect 1 — a successful browse could never be reported as success

`server/openCodeLiveTools.ts` validates every Browser Bridge result with a strict envelope: `error` must be a string. The packaged sidecar `browser_bridge.py` returned `"error": None` for a successful crawl, because the response was a plain dictionary and a success has no error text. JSON `null` fails the strict check, so `parseBrowserBridgeEnvelope` threw `Browser Bridge returned an invalid response envelope.` and the executor recorded `execution_failed`.

Reproduction in the sandbox against the recipe, using the sidecar's real success envelope:

```
input : {"success": true, "url": "https://example.com/", "markdown": "# Example Domain", "error": null}
result: THREW: Browser Bridge returned an invalid response envelope.
```

The existing mocked end-to-end test did not expose this because its fixture used `error: ""` — a shape the packaged sidecar never produced on success. Any owner retest that reached a working sidecar would therefore still have been reported as a bounded failure rather than a result.

## Defect 2 — the dashboard reported "running" from an in-memory handle only

`browserBridgeStatus()` reported `running` from a module-level child-process reference. The sidecar is spawned detached and unref'd, so it survives a Ryze restart while the reference does not. After any restart the dashboard showed **prepared, not running** even when the bridge was still serving on `127.0.0.1:8000` — the exact state in the owner's snapshot. Pressing **Start Browser Bridge** in that state spawned a second uvicorn against a busy port; the old code returned `running: true` immediately regardless of whether the process had bound the port or exited.

## Defect 3 — readiness, launcher, and timeout alignment

- `startBrowserBridge()` returned `running: true` as soon as `spawn()` was called, with no readiness check.
- Python was always launched as `py.exe -3.12`; on non-Windows platforms the same argument was passed to `python3`, which rejects it.
- The sidecar's page timeout (15 s) equalled the adapter's request abort (15 s), so a slow page produced a transport abort and an `execution_failed` category instead of the sidecar's own bounded failure envelope.

## Defect 4 — a reused OpenCode process kept the previous plugin

`Start-Ryze.ps1` regenerates `opencode-tool-plugin/index.mjs` and `opencode-workspace/opencode.json` on every start, but a recorded OpenCode process that still answered its health check was reused. OpenCode loads plugins at startup, so a refreshed tool schema stayed invisible to the model in that path. This is the same class of discovery failure that was diagnosed earlier in the day, reached through the process-reuse path rather than the generator.

## Source corrections

- `server/browserBridgeAdapter.ts`: the envelope parser accepts `error: null` and normalizes it to an empty string, still rejects any other non-string error, still requires the returned destination to normalize to the exact requested URL, bounds markdown to 128 KiB, and reports a bounded `HTTP <status>` failure for non-2xx responses. The request abort remains 15 s, matching the declared proposal boundary.
- `browser_bridge.py`: a successful crawl now returns `"error": ""`; markdown is coerced to text and sliced to 128 KiB; the page timeout is 12 s so the sidecar answers inside the adapter's 15 s abort; `url` accepts any URL of at least 8 characters and is still validated as public HTTPS.
- `server/browserBridgeService.ts`: status is confirmed by the sidecar's fixed `GET http://127.0.0.1:8000/health` contract (`status: ok`, `contract: ryze-browser-bridge-v1`) with a 1.5 s probe. `start()` reuses an already healthy bridge, refuses to start over a different service that owns port 8000, records the spawned PID in `browser_bridge.pid`, and waits up to 30 s for the health contract. `stop()` ends the supervised child, or the recorded PID only while the fixed health contract still answers, so a reused PID is never signalled.
- `server/openCodeLiveTools.ts`: the result bounds now match the adapter (128 KiB markdown, 1 000-character error, 300 000-byte result cap).
- `scripts/windows/Start-Ryze.ps1`: after regenerating the managed configuration, a SHA-256 of the plugin and config is compared with `%LOCALAPPDATA%\RyzeFramework\opencode-config.hash`. If it changed and a recorded OpenCode process is running, that verified `opencode serve` process is stopped and replaced so the refreshed bounded tools are loaded.
- `client/src/pages/Home.tsx`: the status line distinguishes health-confirmed running, prepared-but-not-running with the probe result, and a bridge started outside the current session. Start and stop report the health-checked outcome.

Unchanged boundaries: SQLite remains authoritative for the proposal lifecycle; activation still requires static validation, explicit owner approval, and a rollback checkpoint; the tool still refuses execution unless the owner-scoped proposal is active; the only outbound endpoint remains `POST http://127.0.0.1:8000/browse` plus the fixed `GET /health` probe; no credentials, generic HTTP, arbitrary browsing, or fallback path was added.

## Sandbox validation

- New focused tests: `server/browserBridgeAdapter.test.ts` (9 tests) and `server/browserBridgeService.test.ts` (10 tests).
- Full Vitest: **52 files / 256 tests passed** (baseline before this change: 50 files / 237 tests).
- `pnpm run check`: **PASS**.
- `pnpm run build:local`: **PASS** with the pre-existing non-fatal large-chunk warning.
- `pnpm run worker:test`: **9 tests PASS**.
- `git diff --check`: **PASS**.
- PowerShell 7.4.6 parser check over all 20 `scripts/windows/*.ps1` files: **0 syntax errors**. This is static parsing only; no Windows cmdlet was executed.

## What this does not establish

No Windows updater, OpenCode session, sidecar process, or live page request was executed here. The sidecar's own runtime behaviour under Crawl4AI/Playwright remains owner-run evidence. The health probe and PID handling are covered by injected-dependency tests, not by a live Windows process.

## Owner-reported updater rejection of the previous package — 6 December 2026

The owner supplied the visible console output of running `Update-Ryze.cmd` from the extracted `RyzeFramework-Windows-BrowserBridge-Diagnostics-AdapterControls-20261206-b64fb7f` folder:

```
Updating Ryze application files while preserving your installed configuration and data.
The extracted update package has an unexpected SHA-256 for scripts/windows/Apply-RyzeRestore.ps1.
...Update-Ryze.ps1:20 char:61
Ryze update failed. Review the PowerShell error above; your local database and configuration is preserved.
```

This is owner-reported Windows evidence for this exact package. It shows the updater stopped at its first gate, `Assert-CriticalDeploymentFiles`, before the FreeLLMAPI doctor, the process checks, or any file replacement. **The Browser Bridge fixes in that package were therefore never installed**, and the 19:46 conversation still ran the earlier code. The evidence also confirms the updater preserved the local database and configuration, as documented.

### Root cause

`scripts/windows/restore-deployment-manifest.json` pins the SHA-256 of `scripts/windows/Apply-RyzeRestore.ps1` as `099FD1C22CD3C79EED080091D0E9CD3C59B2AE3EEF0B0993400066A5D94949AF`. That value is the Windows **CRLF** form of the file; the repository stores the LF form, which hashes to `9AFA28E3660F5EC7916C69951A5C062854013A0C41FA58C63B4B8B128B207EB2`. A source ZIP assembled without applying the repository's `.gitattributes` line-ending rules ships the LF form and is rejected exactly as the owner saw.

Sandbox reproduction: a repository copy with the `*.ps1 text eol=crlf` rule removed, packaged by the new script, reported `critical manifest mismatch for scripts/windows/Apply-RyzeRestore.ps1: expected 099FD1C2..., packaged 9AFA28E3...` plus `PowerShell script without CRLF line endings`, and delivered no ZIP. The hash in the owner's error is the same class of mismatch, so this is the most likely cause; the exact bytes of the owner's downloaded ZIP were not available here and are not claimed.

### Correction

- `scripts/package-windows-source.py` builds the ZIP with `git archive`, so `.gitattributes` applies, then audits ZIP integrity, required files, forbidden content, case-insensitive collisions, Windows-invalid paths, CRLF endings for every PowerShell script, and every `criticalFiles` hash in the restore manifest. It deletes the output and exits non-zero if any check fails.
- `Update-Ryze.ps1` now reports the expected and found hashes and states that no application files were changed and that the ZIP must not be re-zipped, edited, or re-saved. No secret material is printed.

## Windows source update package — 6 December 2026

- **Package:** `RyzeFramework-Windows-BrowserBridge-EnvelopeHealth-20261206-a047859.zip`
- **Source revision:** `a047859cc1fcb8de54ee815a0e840749c356df89` — the packaging and updater-message commit. The documentation commit that records this package identity and the owner's updater evidence follows it and is not inside the archive.
- **SHA-256:** `1106e1387161d68030909e85c1263dd747cbbf22a48627eecfeea116791cafb9`
- **Contents:** 439 tracked source and documentation files.
- **Excluded:** the `.env.example` and `.env.standalone` reference templates, archived `*.zip` files, and everything outside Git (runtime databases, logs, backups, `node_modules`, `dist`, prior archives).
- **Critical manifest check:** `scripts/windows/Apply-RyzeRestore.ps1` = `099FD1C22CD3C79EED080091D0E9CD3C59B2AE3EEF0B0993400066A5D94949AF` and `scripts/windows/validate-restore-db.mjs` = `9970E340C722E8A097C4B991F3578E73DBE15A2BACD4964727266FCDA90D0155`, both matching `restore-deployment-manifest.json` inside the archive. This is the same check the owner's updater performs.
- **Other audits:** ZIP integrity, 12 required files, forbidden content, case-insensitive collisions, Windows-invalid paths, and CRLF line endings for all PowerShell scripts passed; the packaged `browser_bridge.py` compiles with `py_compile`.

This is a source update package, not a signed MSI and not Windows acceptance. Extract it to a temporary folder and run `Update-Ryze.cmd`; the updater refuses to run while a recorded Ryze or OpenCode process is active and preserves the installed `.env`, SQLite data, files, logs, and proposal history.

## Pending owner evidence

1. Which package revision or ZIP SHA-256 was installed for the failed 19:46 run, and whether Ryze and OpenCode were restarted after that installation.
2. Whether OpenCode offered or selected `ryze_browser_bridge_browse` after this refreshed package.
3. The sanitized success value, returned URL, short markdown summary, and redacted error, or the bounded status category (`rejected`, `result_rejected`, `execution_failed`, `execution_timed_out`) or HTTP status code.
4. Whether the dashboard now reports **running (health confirmed)** and whether that survives a Ryze restart.

Do not request `.env` contents, API keys, Telegram sessions, private databases or backups, or unredacted logs.
