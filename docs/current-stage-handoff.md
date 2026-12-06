# Current Stage Handoff

## Owner-approved governed Stage 3 implementation checkpoint — 3 December 2026

The owner approved the blueprint-compatible Stage 3 scope: self-generated skill mutation proposals with isolated validation; executable promotion only after explicit owner approval and a retained rollback checkpoint; a versioned `public-apis` catalog; provider-specific adapters with per-provider allowlists and credential isolation; no generic HTTP tool; and an independent bounded watchdog with restart limits, cooldown, rollback decisioning, and acceptance tests.

The first implementation slice added pure governed-mutation and promotion policy primitives, a read-only public-apis Markdown catalog parser/search boundary, and a bounded watchdog state machine with focused tests. The current implementation now also includes the first reviewed provider-specific adapter: `ryze_get_weather`, backed only by fixed Open-Meteo geocoding and forecast endpoints. It validates inputs and provider responses, enforces request and response bounds, uses no credentials, and returns safe errors without exposing provider diagnostics. The new `catalogAdapterEvolution` layer lets Ryze prepare and statically validate future catalog-adapter proposals, create validated skill-registry revisions, and block promotion unless an explicit provider recipe, owner approval, and rollback checkpoint are present.

Ryze’s ordinary-goal instructions and managed Windows/OpenCode configuration now allow it to infer the weather workflow from a request such as `What is the weather today in UK?`. The model does not need to name the internal tool. The adapter normalizes the UK alias, resolves a provider location, and returns validated current conditions. When a capability is missing, Ryze can now prepare a bounded proposal from one HTTPS catalog match without executing it. The public-apis catalog remains discovery metadata; it does not grant arbitrary access or replace provider-specific review.

The generic HTTP tool is explicitly not authorized. Public API execution remains provider-specific and allowlisted. Stage 3 remains incomplete until governed mutation persistence and executable promotion, provider adapter configuration UI/persistence, independent supervisor integration, and disposable Windows crash/restart/rollback acceptance gates are completed. Additional providers must be added as separate reviewed adapters rather than by widening this weather adapter or introducing a generic network capability.

## VirtualBox Windows 11 bootstrap checkpoint — 4 December 2026

The owner began the target-Windows test using Oracle VirtualBox and selected a Windows 11 (64-bit) guest named `Ryze Ecosystem`. The recommended setup is manual Windows installation, Adapter 1 = NAT for laptop-provided internet, and a clean snapshot before Ryze installation. VirtualBox displayed the unattended-installation form and then reported `BdsDxe: No bootable option or device was found` because no bootable Windows ISO/OS was mounted yet. The recovery steps are documented in [`windows-vm-testing-guide-2026-12-04.md`](./windows-vm-testing-guide-2026-12-04.md) and [`evidence/windows-vm-bootstrap-2026-12-04.md`](./evidence/windows-vm-bootstrap-2026-12-04.md).

This is VM bootstrap evidence only. No Ryze installer, FreeLLMAPI sidecar, OpenCode session, controlled-script simulation, or production acceptance was run on Windows in this checkpoint. The Linux/sandbox package and approval tests remain separate evidence classes.


## Governed catalog-adapter persistence checkpoint — 6 December 2026

The authorized next Stage 3 slice is implemented: `ryze_catalog_adapter_proposals` is now a durable SQLite table with owner foreign-key scope, owner/proposal-hash idempotency, serialized catalog/boundary/proposal metadata, lifecycle status, validation evidence, approval reference, rollback checkpoint reference, and provider/status indexes. `server/catalogAdapterPersistence.ts` validates owner scope and proposal boundaries before persistence, lists and retrieves only the owning user’s metadata, and fails closed on malformed JSON or invalid lifecycle transitions.

The allowed durable lifecycle is bounded: `proposed → isolated → validated → approved → active`, with `blocked` as the terminal failure state. Active persistence requires validation evidence, an owner-approval reference, and a rollback-checkpoint reference. No executable function, generated code, credential value, generic HTTP capability, live adapter execution, automatic promotion, or MemPalace authority is persisted or enabled. The existing fixed weather adapter remains the only approved provider adapter.

Validation on the sandbox branch passed: focused persistence tests 2/2; full Vitest 45 files/215 tests; Python worker tests 9/9; `pnpm check`; `pnpm build:local`; and `git diff --check`. This advances Stage 3 governed proposal persistence only. Stage 1 remains pending intended-environment Windows acceptance, and Stage 3 remains incomplete pending owner-facing inspection/promotion integration, independent supervisor integration, and acceptance evidence.

## Browser Bridge OpenCode tool-discovery diagnosis — 6 December 2026

The owner-supplied Windows evidence showed the bridge process running and an active/callable SQLite proposal, while the live Ryze conversation said no approved Browser Bridge tool was available. Repository inspection found that the backend live registry included `ryze_browser_bridge_browse`, but the Windows-generated OpenCode plugin did not declare the tool and both managed OpenCode permission lists omitted it. Thus, dashboard callable state did not prove that OpenCode had loaded a callable tool schema; the conversation evidence does not show a bridge request or retrieval.

The continuation branch now exposes the fixed `{ url }` Browser Bridge tool through the generated plugin and named allowlists under the existing deny-by-default policy. The server's active SQLite approval, validation, rollback, owner-scope, and fixed-endpoint gates remain unchanged. Sandbox validation passed: 13 focused tests across 5 files, full Vitest 49 files/235 tests, TypeScript check, local build, and `git diff --check`. No Windows retest or live bridge request has been performed. See [`browser-bridge-tool-discovery-2026-12-06.md`](./evidence/browser-bridge-tool-discovery-2026-12-06.md).

Stage status remains unchanged: Stage 1 PARTIAL; Stage 2 CLOSED WITH OWNER APPROVAL for the recorded scope; Stage 3 INCOMPLETE; Stage 4 design-only. Exact installed package/source revision, restart status, and a post-fix owner-run Windows request/result remain pending.

## Latest Browser Bridge failure and registry controls — 6 December 2026

The owner’s latest chat reports `success: false`, no returned URL/markdown, and `Ryze rejected the tool request.` The associated dashboard snapshot shows the adapter still `active`, but the local Browser Bridge service only **prepared**, with **Start Browser Bridge** available. This makes a stopped sidecar a likely explanation if the tool ran, but the evidence does not prove that Ryze issued the tool request or that the sidecar received it. The pre-follow-up OpenCode plugin collapsed any non-completed tool result or non-2xx tool-bridge response into the same generic error, so the message alone cannot isolate policy rejection from execution/transport failure.

The current continuation change adds safe failure categorization to the generated plugin (bounded result status or HTTP code; no raw errors) and distinct owner controls. **Block** leaves a `blocked` audit row visible. **Remove** archives it from the default view, first transitioning it to `blocked`, while retaining the SQLite row. **Restore** makes it visible again but does not restore callable status. The migration adds only a nullable archive timestamp column. Focused validation passed 35 tests across 7 relevant files; full Vitest passed 49 files/236 tests; TypeScript and standalone build passed (existing non-fatal chunk warning). These are sandbox results, not Windows acceptance.

Before the next owner retest, collect the original failed-run package/source revision or ZIP hash and whether Ryze/OpenCode were restarted. Install the refreshed source package, start the Browser Bridge from the dashboard, and wait for status `running` before repeating the exact `https://example.com` request. Record only the selected tool, sanitized result, and any new safe status category/HTTP code. Never request secrets, private databases, or unredacted logs. See [`browser-bridge-tool-discovery-2026-12-06.md`](./evidence/browser-bridge-tool-discovery-2026-12-06.md) for the full evidence boundary and follow-up sequence.

Stage status remains unchanged: Stage 1 PARTIAL; Stage 2 closed only for its approved signoff scope; Stage 3 INCOMPLETE; Stage 4 design-only.

## Browser Bridge success-envelope and health-checkpoint — 6 December 2026

Repository inspection of the owner's 19:46 failure found a defect that would have defeated any successful retest: the packaged sidecar reported `"error": None` for a successful crawl, while the governed adapter required a string, so a real success was rejected as an invalid envelope and recorded as `execution_failed`. This was reproduced in the sandbox against the recipe with the sidecar's actual success shape; the existing mocked test had hidden it by using `error: ""`.

The same checkpoint found that the dashboard derived `running` from an in-memory child handle, so a detached sidecar left running by an earlier Ryze session showed as **prepared, not running** — the state in the owner's snapshot — and **Start** spawned a second uvicorn on a busy port and reported success immediately. Status is now confirmed from the sidecar's fixed `GET http://127.0.0.1:8000/health` contract; **Start** reuses a healthy bridge, refuses to start over a different service on port 8000, records the spawned PID, and waits up to 30 s for health; **Stop** ends the supervised child or the recorded PID only while that contract answers. The sidecar now returns `error: ""` on success, bounds markdown to 128 KiB, and uses a 12 s page timeout inside the adapter's 15 s abort. `Start-Ryze.ps1` now restarts a reused OpenCode process when the managed plugin/config hash changes, so a refreshed tool schema is actually loaded.

Validation: new focused tests 19 across 2 files; full Vitest **52 files / 256 tests**; `pnpm run check`; `pnpm run build:local` (existing non-fatal chunk warning); worker tests 9/9; `git diff --check`; and a static PowerShell 7.4 parser check of all 20 Windows scripts. These are sandbox results. No Windows run, sidecar process, OpenCode session, or live page request was performed here. Details: [`browser-bridge-envelope-health-2026-12-06.md`](./evidence/browser-bridge-envelope-health-2026-12-06.md).

Stage status is unchanged: Stage 1 **PARTIAL**; Stage 2 closed only for its approved signoff scope; Stage 3 **INCOMPLETE**; Stage 4 **design-only**. Owner-run Windows evidence is still required for tool selection, the sanitized result, health-confirmed status, and survival across a Ryze restart.

## Owner-reported updater rejection and package verification — 6 December 2026

The owner supplied the console output of the `b64fb7f` update. `Update-Ryze.cmd` stopped at its first gate: `The extracted update package has an unexpected SHA-256 for scripts/windows/Apply-RyzeRestore.ps1`, followed by the documented statement that the local database and configuration were preserved. No application file was replaced, so **the earlier Browser Bridge tool-discovery and diagnostics fixes were never installed**, and the 19:46 conversation ran the earlier code. This resolves the open question about which revision the failed retest used.

The cause is line endings: `restore-deployment-manifest.json` pins the CRLF hash `099FD1C22CD3C79EED080091D0E9CD3C59B2AE3EEF0B0993400066A5D94949AF` of `Apply-RyzeRestore.ps1`, while the LF form hashes to `9AFA28E3660F5EC7916C69951A5C062854013A0C41FA58C63B4B8B128B207EB2`. A source ZIP assembled without applying the repository's `.gitattributes` rules ships the LF form. A sandbox negative test reproduced that rejection and delivered no ZIP.

`scripts/package-windows-source.py` now builds the package with `git archive` and refuses to emit a ZIP unless ZIP integrity, required files, forbidden content, path rules, CRLF endings for every PowerShell script, and every critical manifest hash pass. `Update-Ryze.ps1` reports the expected and found hashes and states that no file was changed. The verified package is `RyzeFramework-Windows-BrowserBridge-EnvelopeHealth-20261206-a047859.zip` (revision `a047859`, SHA-256 `1106e1387161d68030909e85c1263dd747cbbf22a48627eecfeea116791cafb9`, 439 files). See [`browser-bridge-envelope-health-2026-12-06.md`](./evidence/browser-bridge-envelope-health-2026-12-06.md).

Stage status is unchanged: Stage 1 **PARTIAL**; Stage 2 closed only for its approved signoff scope; Stage 3 **INCOMPLETE**; Stage 4 **design-only**.

## Owner-reported live Browser Bridge pass — 6 December 2026

The owner installed `RyzeFramework-Windows-BrowserBridge-EnvelopeHealth-20261206-a047859.zip`; `Update-Ryze.cmd` reported **complete**, so the manifest gate that rejected the previous package passed. The governed adapter registry showed the Browser Bridge as **callable active**. From an authorized private Telegram chat, Ryze selected `ryze_browser_bridge_browse` and returned `success: true`, URL `https://example.com/`, a correct sanitized summary of the Example Domain page, and an empty error; the same reply appeared on the dashboard and the task log recorded the bounded owner-scoped workflow completion.

This closes the bounded live check that had been pending since the morning: tool discovery, the execution gate, the fixed loopback request, the sidecar read, and the envelope acceptance now work end to end on the target Windows machine. It is one public page through one owner-approved adapter. It is not general browsing, not a request-count or error-path measurement, and not evidence for any other stage criterion. **Restart persistence remains unverified**: whether `running (health confirmed)` and the active proposal survive a Ryze restart, and whether the tool rehydrates the fixed recipe afterwards, has not been reported. The assistant's closing offer to "read, research, or analyze any public web page" was model-level wording; the enforced boundary is unchanged and a bounded instruction tightening is proposed below.

Evidence: [`browser-bridge-live-windows-2026-12-06.md`](./evidence/browser-bridge-live-windows-2026-12-06.md).

## Stage 3 WP-5 watchdog proposal — 6 December 2026

With the Browser Bridge slice live, the largest remaining Stage 3 gap is the origin blueprint's independent watchdog (3.7) and the Stage 3 completion criteria (3.8): separate recovery process, crash detection, service recovery, diagnostic preservation, owner notification, and recovery-incident recording. The existing `server/stage3Watchdog.ts` is only an in-memory decision machine.

[`stage-3-wp5-watchdog-proposal-2026-12-06.md`](./stage-3-wp5-watchdog-proposal-2026-12-06.md) maps every open criterion to a bounded first slice: a standalone Python process, four fixed loopback probes, verified restarts of recorded processes only, bounded diagnostic JSON, an append-only `ryze_recovery_incidents` table written through a loopback-authenticated endpoint, dashboard and single-chat notification, and a `rollback_required` state that never performs unattended application rollback. It is a **proposal awaiting explicit owner authorization**; nothing in it is implemented.

Stage status is unchanged: Stage 1 **PARTIAL**; Stage 2 closed only for its approved signoff scope; Stage 3 **INCOMPLETE**; Stage 4 **design-only**.


## Stage 3 WP-5 bounded watchdog implementation checkpoint — 6 December 2026

The owner authorized the exact bounded watchdog proposal and added a restart preference requirement: on each Ryze startup, including a watchdog restart, restore Telegram receiving and Browser Bridge according to their last saved enabled/disabled choices. OpenCode and FreeLLMAPI retain their existing startup behavior. The source now includes a standalone fixed-target Python watchdog, verified recorded-PID restart paths, cooldown/attempt bounds, capped JSON incidents, append-only SQLite incident history, a local-only authenticated incident route, owner-scoped dashboard history, and a single-recipient Telegram notice path. No unattended rollback or scheduled task is installed by default.

A versioned local preference file defaults both services off when missing or invalid. Existing installations therefore need the owner to start each desired service once after updating, which saves that service's preference. Browser Bridge is restored before Telegram; if automatic Bridge startup temporarily fails, the saved enabled preference is retained for the next Ryze start. No extra OpenCode or FreeLLMAPI startup work was added.

Sandbox validation after the migration fix: focused watchdog/preferences/API/migration tests passed; full Vitest passed 55 files / 270 tests; TypeScript check passed; local build passed with the existing non-fatal large-bundle warning; worker tests passed 9/9; watchdog Python tests and compilation passed; `git diff --check` passed. PowerShell is unavailable in the sandbox, so PowerShell parsing and all Windows runtime behavior remain unverified. The source ZIP's hashes, line endings, exclusions, ZIP integrity, and Windows-path audits are to be reported separately from Windows acceptance.

One audit limitation is documented: incident rows are append-only and are written before Telegram enqueue. If enqueue fails, `notificationStatus=queued` can remain although delivery did not happen; that status records eligibility/attempt, not confirmed delivery. This does not affect the incident record or permit a second notice for a duplicate incident ID.

Stage status is unchanged: Stage 1 **PARTIAL**; Stage 2 closed only for its approved signoff scope; Stage 3 **INCOMPLETE**; Stage 4 **design-only**. Target-Windows watchdog crash/recovery acceptance is pending the owner's run. See [`evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md`](evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md).


WP-5 source package: [`RyzeFramework-Windows-WP5-Watchdog-20261206-a3425f3.zip`](/home/ubuntu/upload/RyzeFramework-Windows-WP5-Watchdog-20261206-a3425f3.zip), source revision `a3425f3ce03bf4e04a7fe7b3989132b57f82db57`, SHA-256 `6329982b1ce98106596b35ab754e08f2607b6608a05840509f1261596be632be`, 454 files. ZIP, exclusions, paths, CRLF, and both pinned restore-file hash audits passed. This is a source update package only. Do not claim Windows acceptance; parsing/run/recovery testing on Windows is pending owner execution. The owner should start Telegram receiving and/or Browser Bridge once after updating if the old installation has no saved preference file.

## WP-5 independent audit and merged source release — 6 December 2026

The `feature/durable-owner-continuation` branch was fast-forwarded into `main`; merged source commit: `9d4f23ff341ad3d23396a07716aa324e767c85a8`. `main` was pushed, and the feature branch is preserved. Audit corrections align local JSON incidents with the proposal's `watchdog/incidents` subdirectory, make failed/unresolved dashboard states visually distinct from recovery, clarify that Telegram enqueue status is not delivery confirmation, and make the source package builder stricter and reproducible.

Final source update ZIP: [`RyzeFramework-Windows-WP5-Release-20261206-9d4f23f.zip`](/home/ubuntu/upload/RyzeFramework-Windows-WP5-Release-20261206-9d4f23f.zip). It is built from the merged source commit above, has 454 files and 8,393,914 bytes, and SHA-256 `9d060eda3a9424de51524e9d71301322fc493b77d09f67abb1daedefd30cae23`. The marker matches the merged revision; integrity, exclusion/path, all 38 script CRLF checks, repeat-build byte identity, and both critical restore hashes passed. This is a **source update ZIP**, not a signed MSI.

Validation: focused API/preferences/storage tests 20/20; full Vitest 55 files / 270 tests; type check; local build (existing non-fatal chunk warning); worker tests 9/9; watchdog Python tests 15/15 and compilation; `git diff --check`; package audit passed. PowerShell parsing is unavailable in the sandbox. No Windows install, watchdog crash/restart acceptance, saved-preference acceptance, or Telegram delivery test was performed. The independent audit coverage limits and exact owner checklist are in [`evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md`](evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md) and [`next-ai-continuation-prompt-2026-12-06.md`](next-ai-continuation-prompt-2026-12-06.md).

Stage status remains: Stage 1 **PARTIAL**; Stage 2 closed only for its approved scope; Stage 3 **INCOMPLETE**; Stage 4 **design-only**. Windows acceptance remains pending owner execution.
