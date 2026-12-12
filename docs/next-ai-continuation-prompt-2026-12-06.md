# RyzeFramework — Next AI Continuation Prompt

> **Superseded on 9 December 2026.** This dated prompt contains obsolete branch and configuration-script directions. Do not check out the branch named below or use the old FreeLLMAPI/Telegram setup instructions. The current source is `main`; read the latest checkpoint in `docs/project-memory.md` and follow `docs/ryze-playbook.md` for dashboard-based setup.

**Date:** 6 December 2026  
**Repository:** `https://github.com/mohdnurkhairulnizam/RyzeFramework.git`  
**Continuation branch:** `feature/durable-owner-continuation`  
**Prior implementation checkpoint:** `4e85306e8c0532c7695d18708518930883a0d675` — separate adapter block/archive controls and safe tool failure categories. For the latest documentation and remote branch head, fetch `feature/durable-owner-continuation` and inspect `git log` before continuing.

## Instructions to the next AI

Continue the existing RyzeFramework repository. Do not create a replacement project, parallel implementation, or new branch unless the owner explicitly requests it. First fetch the repository and check out `feature/durable-owner-continuation`. Read this file, `docs/current-stage-handoff.md`, `docs/origin-blueprint.md`, `docs/project-memory.md`, `docs/ryze-playbook.md`, and the latest implementation-vs-origin comparison before changing code.

Preserve these project boundaries:

- SQLite remains Ryze's operational and authoritative memory/store for identity, permissions, provenance, approvals, versions, task records, export/restore, and rollback.
- MemPalace remains optional, rebuildable, projection-oriented, and non-authoritative.
- Do not enable unrestricted HTTP, unrestricted browsing, arbitrary shell execution, credential handling, generic network access, autonomous self-promotion, or silent external side effects.
- Preserve owner scoping, fail-closed behavior, audit history, versioning, rollback, restricted retrieval, and redacted logs.
- Telegram and the dashboard are communication surfaces for the same authenticated owner authority. Telegram is not a separate authority.
- Public APIs remain discovery/catalog metadata. Catalog entries are not automatically executable providers.

## Project stage and blueprint status

The project is **not complete against the origin blueprint**.

- **Stage 1 — Foundation & Execution Engine:** PARTIAL. The local dashboard, SQLite store, bounded task lifecycle, Telegram user-account bridge, OpenCode/FreeLLMAPI route, and bounded file paths exist. General authorized task planning/tool execution across the full intended lifecycle and intended-environment acceptance are still not complete.
- **Stage 2 — Identity & Advanced Memory:** CLOSED WITH OWNER APPROVAL for the recorded signoff scope. SQLite is authoritative. MemPalace is optional/rebuildable. The recorded retention condition and evidence boundaries remain in the existing documentation.
- **Stage 3 — Autonomous Skills & Self-Recovery:** INCOMPLETE. The current work is a bounded governed adapter capability slice, not full Stage 3 completion. Independent watchdog production acceptance, real process supervision/recovery, broader skill lifecycle acceptance, and other origin criteria remain open.
- **Stage 4 — Master/Slave duplication, migration, and memory branching:** design only; not implemented.

Do not describe the Browser Bridge work as unrestricted browsing or as completion of Stage 1, Stage 3, or the origin blueprint.

## Current work under test and pending owner input — authoritative checkpoint

**Stage position:** Stage 1 remains **PARTIAL**; Stage 2 is **closed only for its approved signoff scope**; Stage 3 is **INCOMPLETE**; Stage 4 is **design-only**. Do not upgrade any stage based on repository tests or package preparation.

**Current test:** owner-run Windows retest of the refreshed source update, generated OpenCode tool discovery, Browser Bridge startup, and one bounded `https://example.com` request. Repository changes and sandbox validation are complete; Windows installation and actual sidecar contact remain unverified.

The owner's follow-up at 20:26 (+08:00) supplied the console output of the `b64fb7f` update: `Update-Ryze.cmd` stopped at its first gate with `The extracted update package has an unexpected SHA-256 for scripts/windows/Apply-RyzeRestore.ps1.` and reported that the local database and configuration were preserved. That package therefore **never installed**; the 19:46 conversation ran the earlier code. The cause is a package built without the repository's CRLF line-ending rules: the manifest pins the CRLF hash `099FD1C2...`, while the LF form hashes to `9AFA28E3...`. The new package is produced by `scripts/package-windows-source.py`, which refuses to emit a ZIP unless every critical manifest hash matches, and a sandbox negative test reproduced the rejection. Details: `docs/evidence/browser-bridge-envelope-health-2026-12-06.md`.

The earlier owner evidence (6 December, 19:46 +08:00) shows active proposal `catalog_adapter_khwmx0p0YlF2Plcd`, but the service status is **prepared**, not **running**, with **Start Browser Bridge** available. The chat returned `success: false`, no URL or markdown, and `Ryze rejected the tool request.` This does **not** prove that a tool request reached the sidecar. The old plugin collapsed several errors into that generic message; the updated plugin now reports only bounded result categories (`rejected`, `result_rejected`, `execution_failed`, `execution_timed_out`) or an HTTP status code and does not expose raw execution errors.

**Windows package to use:** `RyzeFramework-Windows-BrowserBridge-EnvelopeHealth-20261206-a047859.zip`; source revision `a047859cc1fcb8de54ee815a0e840749c356df89`; SHA-256 `1106e1387161d68030909e85c1263dd747cbbf22a48627eecfeea116791cafb9`; 439 files. ZIP integrity, required-file, forbidden-content, case-insensitive collision, Windows-invalid-path, and CRLF audits passed, both `restore-deployment-manifest.json` critical-file hashes match inside the archive, and the packaged `browser_bridge.py` compiles. This is a source ZIP, not a signed MSI or Windows acceptance evidence. The implementation changes are in `4e85306e8c0532c7695d18708518930883a0d675` (safe failure categories and separate block/archive controls) and the Browser Bridge envelope/health commit; package and diagnosis details are in `docs/evidence/browser-bridge-tool-discovery-2026-12-06.md` and `docs/evidence/browser-bridge-envelope-health-2026-12-06.md`.

**Pending owner feedback and next actions:**

1. The failed-run package identity is now known (`b64fb7f`, rejected by the manifest gate before any file changed), so no restart question applies to it. Request no secrets or private files.
2. Have the owner stop Ryze, verify the refreshed ZIP hash, extract it to a temporary folder, run `Update-Ryze.cmd`, and start Ryze normally. The updater refuses to run while a recorded Ryze or OpenCode process is active, so a completed update also guarantees a fresh OpenCode process with the refreshed plugin; `Start-Ryze.cmd` additionally restarts a reused OpenCode process when the managed plugin/config hash changed.
3. In **Settings → Governed adapter registry**, verify the proposal is active; if Browser Bridge is not health-confirmed, use **Start Browser Bridge** and wait for `running (health confirmed)`. The status now comes from the sidecar's fixed `GET /health` contract, so `prepared, not running (unreachable)` means the sidecar is not listening and a browse would fail.
4. Repeat exactly: `Use the approved Browser Bridge to read https://example.com. Return the success value, returned URL, a short sanitized summary of the markdown, and any redacted error.`
5. Request only whether OpenCode offered/selected `ryze_browser_bridge_browse`, the sanitized success/URL/summary/error or safe status category/HTTP code, and any redacted updater/startup failure. A health-confirmed `running` indicator by itself is not a successful browse.
6. Ask whether `running (health confirmed)` survives a Ryze restart. A sidecar started in an earlier session must now be reported as running and must be reusable by **Start** without opening a second listener.

Keep the fixed `POST http://127.0.0.1:8000/browse`, public-HTTPS-only contract and all existing owner-scoping, SQLite authority, approval, rollback, and deny-by-default restrictions. Do not add generic HTTP, arbitrary browsing, credential handling, or a fallback path.

## Completed Browser Bridge work

The owner requested a fixed, governed local Browser Bridge for live Windows testing. The implementation is now present on this branch:

1. A fixed Browser Bridge recipe is registered under `ryze-browser-bridge-v1`.
2. Its only service endpoint is:

   `POST http://127.0.0.1:8000/browse`

3. The recipe sends no credentials and does not accept a generic destination.
4. Input validation accepts only public HTTPS URLs and rejects credentials, loopback/private/link-local/reserved destinations, and custom ports.
5. Durable SQLite proposal lifecycle is:

   `proposed → isolated → validated → approved → active`

   with `blocked` as a terminal audit state.
6. Static validation is metadata/static validation only; it does not contact the provider.
7. Owner approval is explicit and separate from activation.
8. A blocked proposal can be retried non-destructively. The original blocked row remains audit history; the retry creates a new revision, proposal hash, and `proposed` row.
9. Activation is now owner-authenticated and only accepts the fixed approved Browser Bridge proposal. It verifies the registered recipe, creates an `adapter_rollback_<id>` checkpoint reference, promotes the fixed recipe, and persists the proposal as `active`.
10. The callable OpenCode/Ryze tool is:

    `ryze_browser_bridge_browse`

    The tool refuses execution unless the owner-scoped SQLite proposal is active with validation evidence, owner approval, and rollback checkpoint. It rehydrates the fixed recipe after restart and sends only the bounded POST request to the fixed local endpoint.
11. The dashboard now shows:
    - `Retry proposal` only for blocked rows;
    - `Approve owner action` for validated rows;
    - `Activate live adapter` for approved Browser Bridge rows;
    - `callable active` when an active proposal exists;
    - the callable tool name and fixed boundary on an active row.

## Commits already completed and pushed

- `4bd5c71c6f2e2053e3d58ee3a7383825def5b168` — governed Browser Bridge approval flow.
- `f8567cee089704e58c8a8b661921c019d3e2c66b` — non-destructive blocked-proposal retry/recreate recovery.
- `9a03cc9` — approved Browser Bridge activation and callable-tool registration (historical checkpoint; later fixes and documentation are recorded in subsequent branch commits).

Every Manus-created commit contains exactly one required trailer:

`Co-authored-by: Manus <dev-agent@manus.ai>`

## Validation already completed

At commit `9a03cc9`:

- Focused activation/persistence/live-tool tests: 29 passed across 5 files.
- Full Vitest: **48 files / 233 tests passed**.
- `pnpm run check`: passed.
- `pnpm run build:local`: passed.
- `git diff --check`: passed.
- The build retains the existing non-fatal large JavaScript chunk warning.
- A mocked end-to-end active-tool test verified that the callable tool sends exactly one `POST` to `http://127.0.0.1:8000/browse` and validates the bounded response envelope.

Repository tests are not a substitute for the owner's live Windows run. Keep sandbox/repository evidence separate from owner-reported Windows evidence.

## Previous activation package and live-test sequence (historical)

A fresh source update package was built from commit `9a03cc9`:

- **Package:** `RyzeFramework-Windows-BrowserBridge-Activation-LiveTest-20261206-9a03cc9.zip`
- **Sandbox path:** `/home/ubuntu/upload/RyzeFramework-Windows-BrowserBridge-Activation-LiveTest-20261206-9a03cc9.zip`
- **SHA-256:** `34f0cc809e71524a8433b94f2f8c84f1519b95b9a1bcb09fad66cad8ee522161`
- **Contents:** 429 source files.
- **Audits:** ZIP integrity, required-file presence, exclusion audit, and case-insensitive Windows collision audit passed.
- It is an update package, not a fresh MSI. It must be extracted to a temporary folder and run with `Update-Ryze.cmd`. It preserves the installed `.env`, SQLite data, files, logs, and proposal history.

Owner test sequence:

1. Stop Ryze.
2. Verify the downloaded ZIP SHA-256 against the value above.
3. Extract the ZIP to a temporary directory, not over the installed directory.
4. Run `Update-Ryze.cmd`.
5. Start Ryze normally.
6. Open **Settings → Governed adapter registry**.
7. Confirm the Browser Bridge sidecar is prepared/running. If not, use the dashboard's **Prepare local Browser Bridge** and **Start Browser Bridge** controls.
8. If only a blocked proposal exists, click **Retry proposal**. Confirm the original blocked row remains and a new proposal starts as `proposed`.
9. Click **Static validate** on the new proposal.
10. Click **Approve owner action**.
11. Click **Activate live adapter**.
12. Confirm the row becomes `active` and the badge becomes `callable active`.
13. In the Ryze conversation, send exactly:

    `Use the approved Browser Bridge to read https://example.com. Return the success value, returned URL, a short sanitized summary of the markdown, and any redacted error.`

Expected lifecycle:

`blocked → Retry proposal → proposed → isolated → validated → approved → active → ryze_browser_bridge_browse`

Expected live result:

- Ryze no longer says that the adapter is unavailable.
- One bounded request is sent to `http://127.0.0.1:8000/browse`.
- The response contains the success value, normalized returned URL, sanitized markdown summary, and redacted error.
- No alternate origin, path, retry, credential, or generic HTTP request is used.

## Pending owner input from the initial activation test (historical; superseded by the current checkpoint above)

The following owner-run evidence is still pending and must not be invented:

1. Whether the new `9a03cc9` update package installed successfully on the existing Windows installation.
2. Whether the dashboard showed **Activate live adapter** for the approved proposal.
3. Whether activation changed the proposal to `active` and the registry badge to `callable active`.
4. Whether the conversation exposed and selected `ryze_browser_bridge_browse` instead of reporting that the adapter was unavailable.
5. The exact live response for `https://example.com`: success value, returned URL, sanitized markdown summary, and redacted error.
6. Any Windows updater error, Browser Bridge startup error, OpenCode/FreeLLMAPI error, or unexpected dashboard state. Ask the owner to provide the visible text or a redacted screenshot/log excerpt; do not request passwords, API keys, Telegram sessions, private databases, private backups, or unredacted logs.
7. Whether a restart of Ryze preserves the SQLite `active` proposal and allows the callable tool to rehydrate the fixed recipe. This is an important pending persistence/restart check.

If the owner reports that activation succeeded but the live tool is still unavailable, inspect the installed package commit/version, the local OpenCode tool bridge configuration, and whether the owner restarted Ryze after updating. Do not add a generic HTTP fallback or bypass the active SQLite gate.

## Recommended next action at the initial activation checkpoint (historical; follow the authoritative current checkpoint above)

Do not start a new unrelated Stage 3 package. First collect and classify the owner's live Windows result for the activation package. If the live test passes, record the owner-reported evidence in a dated documentation file and then review the next bounded Stage 3 gap. If it fails, reproduce the exact failure in repository tests or inspect the relevant installed-version/runtime path, preserving all fixed Browser Bridge restrictions.

Any future code change must be followed by focused tests, the full Vitest suite, `pnpm run check`, `pnpm run build:local`, `git diff --check`, a clean intentional commit with exactly one Manus attribution trailer, and a push only to `feature/durable-owner-continuation`.

## Continuation update — Browser Bridge tool discovery — 6 December 2026

Repository diagnosis found a concrete reason why the dashboard could show an active/callable proposal while OpenCode reported no approved Browser Bridge tool: `server/openCodeLiveTools.ts` registered `ryze_browser_bridge_browse`, but the Windows-generated OpenCode plugin in `scripts/windows/ensure-opencode-config.mjs` did not declare it and the generated permission list omitted its name. The server-managed FreeLLMAPI configuration had a second allowlist with the same omission. `Start-Ryze.ps1` regenerates that plugin/config before OpenCode startup. The owner-supplied conversation therefore demonstrates a discovery failure, not a call to the bridge; no bridge request/result is shown.

The continuation-branch source correction declares the bounded `{ url }` tool in the generated plugin and adds its exact name to both managed OpenCode allowlists, retaining deny-by-default behavior and the existing server-side SQLite active/approval/validation/rollback and fixed-endpoint gates. Regression tests cover generated plugin discovery and both permission paths. Sandbox results: focused tests 13/13 across 5 files, full Vitest 49 files/235 tests, `pnpm run check`, `pnpm run build:local` (existing non-fatal chunk warning), and `git diff --check` passed. These are not target-Windows results.

The fresh source update package is `RyzeFramework-Windows-BrowserBridge-ToolDiscovery-20261206-4518774.zip`, built from commit `4518774d162b4c1bcb0f44301c1b1bce9a71b577`, SHA-256 `b46f00c9e0aff51e299903c1b470106eb44b2768d8542881429f1f74c2a5cb55`, with 432 source files. ZIP integrity, required-file presence, forbidden-content exclusions, and case-insensitive Windows collision audits passed. This is not a signed MSI or proof of Windows acceptance. The original retest request and stage guardrails in this historical note remain applicable; the latest owner state and exact next steps are recorded below. Never request secrets or private database/session/backup files. The detailed note is `docs/evidence/browser-bridge-tool-discovery-2026-12-06.md`.

## Latest owner test report and current retest sequence — 6 December 2026

The latest owner report at 19:46 (+08:00) shows proposal `catalog_adapter_khwmx0p0YlF2Plcd` as `active`, while the Browser Bridge service is **prepared**, not **running**, and the dashboard offers **Start Browser Bridge**. The chat reports no local bridge response, `success: false`, no returned URL/markdown, and `Ryze rejected the tool request.` Do not infer that the request reached the local sidecar. The active proposal is control-plane state, not proof of an execution or a bridge response.

The previous generated plugin mapped every non-completed result or non-2xx tool-bridge response (other than owner confirmation) to that generic text. The underlying failure could therefore have been a policy rejection, tool execution failure, or Ryze/sidecar availability problem. A prepared-but-not-running bridge is a plausible cause only if the fixed recipe actually executed. The new source reports only a safe tool status category or HTTP status code and continues withholding raw errors.

The dashboard controls are now separate: **Block** changes the proposal to `blocked` while leaving the record visible; **Remove** archives/hides it and blocks it first if needed, while retaining the SQLite audit row; **Restore** makes it visible but leaves it blocked. Stage 1 remains PARTIAL; Stage 2 is closed only for its approved signoff scope; Stage 3 remains INCOMPLETE; Stage 4 remains design-only.

Sandbox validation after these changes: focused adapter/OpenCode/plugin/migration tests **35/35 across 7 files**; full Vitest **50 files / 237 tests passed**; `pnpm run check` PASS; `pnpm run build:local` PASS with the pre-existing non-fatal large-chunk warning; `git diff --check` PASS. No target-Windows run or live sidecar request has been performed.

The refreshed source-only Windows package is `RyzeFramework-Windows-BrowserBridge-Diagnostics-AdapterControls-20261206-b64fb7f.zip`, source revision `b64fb7fb4a2c9b3f61e714d38cc9c932e31dbaf1`, SHA-256 `b4659eae52a87ec5adcaaea167038c46aaa82ec1a1a353956de9722156010959`, 435 files. ZIP integrity, 12 required files, forbidden-content exclusions, Windows path collision, and invalid-path audits passed. This is not a signed MSI or Windows acceptance. Package and audit details are in `docs/evidence/browser-bridge-tool-discovery-2026-12-06.md`.

Next owner steps:

1. Share the original failed run’s installed source revision or ZIP SHA-256, and say whether Ryze/OpenCode were restarted after that package was installed. Do not share `.env`, keys, sessions, private databases, or unredacted logs.
2. Use the refreshed source ZIP above: stop Ryze, verify its SHA-256, extract to a temporary directory, run `Update-Ryze.cmd`, then start Ryze normally.
3. In **Settings → Governed adapter registry**, verify the proposal is active and use **Start Browser Bridge** if status is only `prepared`. Wait for status `running` before the test.
4. Submit exactly: `Use the approved Browser Bridge to read https://example.com. Return the success value, returned URL, a short sanitized summary of the markdown, and any redacted error.`
5. Report whether OpenCode offered/selected `ryze_browser_bridge_browse`, the sanitized success/URL/summary/error, and any safe category such as `execution_failed` or HTTP status. Do not treat `running` alone as proof of a successful browse.

Do not claim Windows acceptance or advance/close any blueprint stage without owner-provided evidence.

## Continuation update — Browser Bridge success envelope and health verification — 6 December 2026

The owner's 19:46 report was diagnosed in the repository before asking for another retest. Two defects made a successful retest unlikely:

1. The packaged sidecar returned `"error": None` for a successful crawl, while the governed adapter required a string. A genuine success was therefore rejected as an invalid envelope and recorded as `execution_failed`. This was reproduced in the sandbox with the sidecar's real response shape; the earlier mocked end-to-end test had used `error: ""` and hid the mismatch.
2. `browserBridgeStatus()` derived `running` from an in-memory child handle. Because the sidecar is detached and survives a Ryze restart, the dashboard showed **prepared, not running** while the bridge was still serving — the exact state in the owner's snapshot — and **Start** then spawned a second uvicorn on a busy port and reported success immediately.

The continuation-branch source now accepts `error: null` and normalizes it to `""` (still rejecting other non-string errors and different destinations), bounds markdown to 128 KiB, returns a bounded `HTTP <status>` failure for non-2xx replies, returns `""` from the sidecar on success, and confirms service status from the sidecar's fixed `GET http://127.0.0.1:8000/health` contract. **Start** reuses a healthy bridge, refuses to start over a different service on port 8000, records the spawned PID, and waits up to 30 s for health; **Stop** signals the recorded PID only while that contract still answers. `Start-Ryze.ps1` now stops and replaces a reused `opencode serve` process when the managed plugin/config hash changes, because OpenCode keeps the plugin it loaded at startup and would otherwise never load the refreshed tool schema.

Sandbox validation: new focused tests 19/19 across `browserBridgeAdapter.test.ts` and `browserBridgeService.test.ts`; full Vitest **52 files / 256 tests**; `pnpm run check`; `pnpm run build:local` (existing non-fatal chunk warning); worker tests 9/9; `git diff --check`; static PowerShell 7.4 parse of all 20 Windows scripts with 0 syntax errors. No Windows run, sidecar process, OpenCode session, or live page request was performed. Stage 1 remains PARTIAL; Stage 2 is closed only for its approved signoff scope; Stage 3 remains INCOMPLETE; Stage 4 remains design-only. Details: `docs/evidence/browser-bridge-envelope-health-2026-12-06.md`.

## Continuation update — live Browser Bridge pass and next Stage 3 gap — 6 December 2026

The owner installed `RyzeFramework-Windows-BrowserBridge-EnvelopeHealth-20261206-a047859.zip`; `Update-Ryze.cmd` completed, the registry showed the Browser Bridge as **callable active**, and a request from an authorized private Telegram chat returned `success: true`, `https://example.com/`, a correct sanitized Example Domain summary, and an empty error. The same reply appeared on the dashboard. This is the first end-to-end live Browser Bridge evidence: tool discovery, the execution gate, the fixed loopback request, the sidecar read, and envelope acceptance all work on Windows. Recorded in `docs/evidence/browser-bridge-live-windows-2026-12-06.md`.

Boundaries: this is one public page through one owner-approved adapter. It is not general browsing or research, does not measure request counts or failure paths, and closes no stage. **Restart persistence is still unverified** — whether `running (health confirmed)` and the active proposal survive a Ryze restart, and whether the tool rehydrates the fixed recipe, has not been reported. The assistant's closing offer to browse "any public web page" was model wording; the enforced boundary is unchanged, and a bounded instruction tightening is included in the proposed next slice.

The next bounded Stage 3 gap is the origin independent watchdog (blueprint 3.7/3.8). `docs/stage-3-wp5-watchdog-proposal-2026-12-06.md` proposes a standalone Python monitor for four fixed loopback services, verified restarts of recorded processes only, bounded diagnostic JSON, an append-only `ryze_recovery_incidents` table written through a loopback-authenticated endpoint, dashboard and single-chat notification, and a `rollback_required` state that performs no unattended rollback. It is a proposal awaiting explicit owner authorization; no watchdog code, migration, endpoint, or notification path exists yet. Do not implement it without that authorization.

Stage 1 remains PARTIAL; Stage 2 is closed only for its approved signoff scope; Stage 3 remains INCOMPLETE; Stage 4 remains design-only.


## Current continuation checkpoint — WP-5 implementation and Windows package — 6 December 2026

The owner authorized the bounded WP-5 watchdog proposal and added this requirement: after every Ryze startup, including a watchdog restart, restore Telegram receiving and Browser Bridge according to their saved enabled/disabled state. OpenCode and FreeLLMAPI already start through Ryze's normal startup. The implementation is in the current branch; the proposal's former “awaiting authorization” status above is superseded by [`stage-3-wp5-watchdog-proposal-2026-12-06.md`](stage-3-wp5-watchdog-proposal-2026-12-06.md) and this checkpoint.

Current implementation adds a standard-library Python watchdog with fixed loopback probes; verified recorded-PID start paths; three consecutive failures, at most three restarts, a five-minute cooldown, single-instance lock, capped local incident JSON, and a `rollback_required` state that stops recovery without unattended rollback. Incidents are stored in an append-only SQLite table through a local-mode-only loopback/bearer-protected endpoint, shown in owner-scoped dashboard history, and optionally announced only to the permanent numeric private Telegram admin identity. No task scheduler is installed by default.

Telegram and Browser Bridge startup preferences are stored in a local versioned JSON file. Missing/corrupt/unknown-version preferences default off. Therefore, on an existing installation without this file, the owner must start each service they want enabled once after updating. Browser Bridge restoration runs before Telegram; temporary failure during automatic Bridge restoration retains enabled intent for the next Ryze start. The watchdog starts after Ryze health on normal startup when Python 3.12 is available. Normal Ryze stop stops the watchdog before its managed services.

Final sandbox validation: focused behavior tests 24/24; full Vitest 55 files/270 tests; `pnpm run check`; `pnpm run build:local` (existing non-fatal large chunk warning); worker tests 9/9; Python watchdog tests 15/15 plus compilation; and `git diff --check`. PowerShell parsing is unverified because PowerShell is not installed here. The audited source ZIP is [`RyzeFramework-Windows-WP5-Watchdog-20261206-a3425f3.zip`](/home/ubuntu/upload/RyzeFramework-Windows-WP5-Watchdog-20261206-a3425f3.zip), built from source revision `a3425f3ce03bf4e04a7fe7b3989132b57f82db57`, SHA-256 `6329982b1ce98106596b35ab754e08f2607b6608a05840509f1261596be632be`, 454 files. All package audits and pinned restore hashes passed. It is a source update ZIP, not a signed MSI or Windows acceptance.

Known append-only notification edge: the incident row is recorded before Telegram enqueue so duplicate incident IDs cannot produce multiple notices. If queue insertion fails, stored `notificationStatus=queued` means eligible/attempted, not confirmed delivery; the audit row is not mutated. See [`evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md`](evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md).

Keep stage status unchanged: Stage 1 **PARTIAL**; Stage 2 closed only for its approved signoff scope; Stage 3 **INCOMPLETE**; Stage 4 **design-only**. Windows watchdog crash/recovery and saved-preference restoration acceptance are pending owner execution. Do not claim Windows acceptance or advance/close a stage. Continue only on `feature/durable-owner-continuation`, commit with exactly one `Co-authored-by: Manus <dev-agent@manus.ai>` trailer, and push only that branch.

## Audit follow-up and next owner acceptance — 6 December 2026

The independent repository audit found that the core implementation and reported automated test totals are supported by the source and tests, with these corrections now included on the continuation branch: local JSON diagnostics are stored under `%LOCALAPPDATA%\RyzeFramework\watchdog\incidents` as the proposal specifies; failed/unresolved incident states no longer look successful in the dashboard; a `queued` Telegram notice is explicitly described as unconfirmed delivery; and the Windows source-package builder now requires WP-5 files, checks the exact revision marker, enforces consistent CRLF in `.ps1` and `.cmd` files, and writes a deterministic timestamp for the marker. The previous package hash remains the hash of the delivered ZIP at that time; rebuilding it can produce a different hash because the old builder used the current time for the revision-marker entry.

### Owner-run Windows acceptance checklist

Run this only on a disposable Windows test installation, not on the owner's live Ryze data. Keep the exact package revision and SHA-256 with the evidence. Do not include `.env` contents, credentials, Telegram session files, message contents, databases, or raw logs in evidence.

1. Install the source-update ZIP and confirm the installed source revision equals the package marker. Confirm the normal Ryze health check passes and that the watchdog starts only once.
2. In the owner dashboard, set Telegram receiving and Browser Bridge preferences on. Restart Ryze normally and verify Telegram receives only an authorized private test message and Browser Bridge returns to `callable active`. Repeat with each service preference off in turn; verify a disabled service stays off. Do not change OpenCode or FreeLLMAPI startup behavior.
3. In the disposable installation, trigger the proposal's controlled Ryze-process failure. Verify a single authorized restart, healthy re-probe, one local JSON record under `watchdog/incidents`, one SQLite incident row, one dashboard record, and at most one Telegram notification to the already-authorized private chat. Verify saved Telegram and Browser Bridge preferences are applied again after this watchdog-triggered Ryze restart.
4. Repeat controlled failures across the allowed restart attempts and cooldown windows. Verify that `rollback_required` is recorded and shown, no further restart occurs, and no application/source file is changed by the watchdog. Confirm a retry inside the cooldown is denied and that the cooldown behavior is bounded.
5. Use a harmless unrelated dummy process in the test installation to exercise the recorded-PID mismatch path. Verify the watchdog does not stop or restart that process and records the denial. Do not manipulate a live Ryze PID file or use a real unrelated process.
6. Record sanitized timestamps, service states, incident IDs, attempt/state values, dashboard result, whether a private test notification arrived, the package revision/hash, and before/after hashes for the application files used in the rollback-required check. Redact tokens, session IDs, paths containing personal names, message/page contents, and all secret values.

### Stage 3 requirements still open

WP-5 repository implementation is not Stage 3 acceptance. Part D §3.8 still requires evidence for all twelve items: registered Core/Evolving Skills; revision management; configuration separation; backup verification; controlled deployment; rollback; independent watchdog; crash detection; service recovery; diagnostic preservation; owner notification; and incident recording. The remaining operational gaps include controlled execution/testing/promotion/monitoring/rollback of evolving skills; a full versioned configuration lifecycle and memory backup integration; live deployment/rollback and preservation of newer valid memory; Windows crash/recovery acceptance for WP-4/WP-5; notification acknowledgement/retry and confirmed delivery; and an approved route for recovery incidents into Experience Memory. The Stage 2-to-Stage 3 correction/learning loop and capability-gap proposals remain missing; these must retain owner review and cannot silently grant permissions, modify protected System Memory, or activate skills. Consult `docs/stage-3-work-package-coverage-report-2026-12-01.md` and `docs/origin-blueprint.md`; preserve the distinction between repository, synthetic, disposable-Windows, and owner-reported evidence.

### Stage 4 design-only decisions and eventual acceptance

Do not implement or claim Stage 4 complete. Before implementation, define exact Slave restrictions; portable runtime/package and credential protection; Google Drive exchange/reconciliation; memory-branch provenance, privacy and conflict resolution; backup/restore; and how Master Migration and User Migration relate to Master Copy and Slave Copy. The eventual blueprint acceptance requires complete copy creation and Master/Slave selection, unique identities, migration to a compatible computer, independent operation and local memory branches, approved synchronization without silent overwrite/data loss, bounded offline operation, safe shutdown, and verified backup restoration. Google Drive is an exchange repository, not a shared live database. Stage 1 remains **PARTIAL**, Stage 2 remains closed only for its approved scope, Stage 3 remains **INCOMPLETE**, and Stage 4 remains **design-only**.

### Audit limits and merge/package workflow

Repository tests do not cover every Windows lifecycle or wrapper quoting failure, every endpoint owner/local-mode/loopback-denial case, every package-builder rejection case, or real Telegram delivery. Notification status is append-only: `queued` means the enqueue path was attempted/eligible, not delivered; enqueue failure has no retry or delivery acknowledgement. PowerShell parsing and Windows behavior remain unverified in the sandbox. For the current owner request, finish validation, re-fetch `origin/main`, fast-forward/merge the authorized feature branch into `main` only if ancestry remains valid, push the authorized result, and build the source-update ZIP from the merged `main` commit. Deliver it as a source ZIP, not a signed MSI; Windows acceptance remains pending.
