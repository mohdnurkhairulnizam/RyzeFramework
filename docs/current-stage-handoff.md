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
