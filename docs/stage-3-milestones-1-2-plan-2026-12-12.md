# Stage 3 Milestones 1 and 2 Implementation Plan

Branch: `feature/stage3-governed-promotion`

Baseline: released commit `9d02328e0c27bfb94016be2f18444d6518a103c1`, tagged `v1.0.0-stage3-windows-stop-race-fix`.

## Scope

This branch begins the next Stage 3 slice without enabling a new provider, generic HTTP access, automatic promotion, unattended execution, or credential storage. Existing catalog-adapter persistence, static validation, owner approval, fixed-recipe activation, and owner-scoped dashboard controls remain the authority.

## Milestone 1 -- current-stage handoff reconciliation

Update `docs/current-stage-handoff.md` so its status matches the released Stage 3 evidence:

- Stage 1 is closed with owner sign-off for its documented scope.
- Stage 2 is closed with owner approval for its documented scope.
- The bounded independent watchdog and Windows lifecycle acceptance passed on the disposable synthetic profile.
- The unsigned source-update ZIP and production limitations remain explicit.
- The next active implementation is governed proposal inspection and promotion, not unrestricted capability expansion.

Milestone 1 exit criteria:

1. No stale instruction says that the completed watchdog acceptance is still pending.
2. Historical evidence remains preserved rather than rewritten.
3. The next branch and next implementation slice are named.

## Milestone 2 -- governed proposal inspection and promotion surface

Build the owner-facing inspection and promotion workflow on top of the existing `catalogAdapterPersistence.ts` and `catalogAdapterEvolution.ts` controls.

Initial implementation order:

1. Keep the command contract in `server/catalogAdapterPromotion.ts` pure and fail-closed.
2. Add server tests for command validation, owner confirmation, expected proposal hash, approval evidence, rollback checkpoint, and no-generic-network guardrails.
3. Add a dedicated `CatalogAdapterReviewPanel` component boundary; do not wire it into the dashboard until the tRPC contract and authorization tests are complete.
4. Add owner-scoped tRPC procedures in `server/routers/ryze.ts` only after the service contract is reviewed.
5. Reuse existing persistence functions for inspection, validation, approval, blocking, archiving, restoration, and fixed Browser Bridge activation. Do not create a second lifecycle store.
6. Add an audit event or durable decision reference before activation is exposed through the UI.

Milestone 2 exit criteria:

- A dashboard owner can inspect the complete immutable proposal snapshot, exact hash, validation evidence, approval reference, recipe key, and rollback checkpoint.
- Approve and activate remain separate explicit actions.
- Activation requires the expected proposal hash and explicit owner confirmation.
- Stale, cross-owner, unvalidated, unapproved, missing-recipe, and missing-checkpoint requests fail closed.
- Archived or blocked proposals cannot become callable.
- No generic HTTP, generated code execution, raw credential value, or automatic promotion is introduced.

## Initial file structure

```text
server/catalogAdapterPromotion.ts
server/catalogAdapterPromotion.test.ts
client/src/components/CatalogAdapterReviewPanel.tsx
docs/stage-3-milestones-1-2-plan-2026-12-12.md
docs/current-stage-handoff.md  # status reconciliation entry
```

The initial scaffold has been completed. The owner-scoped inspection query and approval/activation command contract are mounted through the live dashboard review panel. The command parser remains pure; persistence performs the authoritative owner-scope, lifecycle, recipe, rollback, and expected-hash checks.

Milestone 2 status: implemented and owner-live-tested on 13 December 2026. Sandbox validation passed the full 68-file/330-test suite, TypeScript check, and local build. The owner reported PASS for negative approval, negative activation, and final positive activation on the installed Windows build. The fixed Browser Bridge proposal is the only executable promotion path; additional providers and broader Stage 3 capabilities remain out of scope.

## Post-Milestone 2 request -- approval-gated Browser Bridge actions

The owner requested a future work package that can authorize broader Browser Bridge actions through either the dashboard or an authorized Telegram chat. The current approval mechanism is the Settings-configured master approval code; the earlier task-specific-code wording is superseded and must not be used for active testing. This request is documented for planning and is not implemented by Milestone 2. The current public-page and fixed-boundary restrictions remain enforced.

Before implementation, the work package must define action-specific allowlists, exact target/parameter binding, owner and channel authorization, expiring single-use confirmation, replay protection, cancellation, redacted audit evidence, and safe handling of secret verification material. Private pages, credentials, logins, purchases, financial actions, public posts, destructive actions, and irreversible actions require separate controls and cannot be authorized by a generic reusable code or blanket “owner approved” state.

## Clarified direction -- governed self-modification

The owner further clarified that the desired Stage 3 outcome is for Ryze to perform the same bounded self-improvement workflow used during Ryze development: inspect its implementation, prepare a proposed change, test it, show the exact diff and evidence, and apply it after explicit master-code approval through the dashboard or an authorized owner channel. The active next plan is [`stage-3-governed-opencode-self-evolution-plan-2026-12-14.md`](./stage-3-governed-opencode-self-evolution-plan-2026-12-14.md), which reuses OpenCode in an isolated workspace and adds durable action journaling, watchdog crash recovery, checkpoint rollback, and bounded retry. A build-level freeze that leaves all self-modification outside Ryze would not meet this goal.

The next design must therefore move from fixed-build-only enforcement toward a governed self-modification workspace without removing the safety boundary. Required controls include isolated source snapshots, file and scope allowlists, secret separation, patch/test/build gates, owner-visible diffs, checkpoint and rollback, one-time approval tied to the exact change, audit history, and recovery when a change fails. This is a future implementation direction; the current Milestone 2 Browser Bridge path does not yet grant Ryze self-modification authority.

## WP-6 -- Self-Capability Inspection

WP-6 adds a read-only self-scan so Ryze can answer what it can currently do from its installed state rather than from a manually supplied report. The first slice is `server/selfCapabilityScan.ts`.

The initial scan reports registered tool names and risk levels, presence/counts for allowlisted Ryze folders, presence of known service surfaces, and fixed plain-language limitations. It skips secret-like names and never reads file contents, databases, provider keys, Telegram sessions, `.env` files, or unrelated paths. It does not write, edit, delete, move, install, activate, or repair anything. `server/selfCapabilityInspection.ts` now combines that scan with bounded OpenCode/FreeLLMAPI, Browser Bridge, watchdog, and memory-provider status checks. Sensitive paths, configuration errors, hashes, keys, and raw diagnostics are excluded.

WP-6 acceptance target:

- `What is your current capability?` can be answered from a fresh owner-scoped `ryze.selfCapabilityInspection` request.
- Active, registered, missing, and unavailable capability states are not conflated.
- The scan reports limitations as clearly as capabilities.
- Secret-like entries are skipped and no sensitive content is returned.
- A scan leaves the filesystem unchanged.
- Missing folders, unavailable probes, and unhealthy services are reported honestly rather than inferred as healthy.
- Health output is bounded and redacted; it does not become a filesystem browser or diagnostic-secret channel.

WP-6 status: implemented and live-tested. The authenticated owner-scoped route is mounted in the dashboard as **My capability**, and the live registry includes the read-only `ryze_inspect_capabilities` tool.

## WP-7 -- Bounded Task Completion Loop

WP-7 will add a bounded attempt loop for safe task completion. It will check relevant prior task outcomes, select a suitable approved method, verify each result, and try a different method only when the first method failed for a reason that makes another method useful.

WP-7 must stop on success, unsafe or unauthorized action, exhausted time/attempt/cost limits, or when all suitable methods have already failed. Each method attempt needs a stable identity, a result, a bounded failure reason, and a no-repeat decision. Memory records must be owner-scoped, sanitized, and useful for future planning without treating one old result as permanent truth.

External, destructive, public, financial, credentialed, or irreversible actions remain separately gated even when the planning loop itself needs no approval. The marketing example may be planned and measured, but Ryze must not promise revenue or spend/send/publish without the action-specific control.

WP-7 status: implemented and live-tested. `server/boundedTaskCompletion.ts` now provides a finite allowlisted-method loop with stable method identities, owner-scoped prior-attempt lookup, no-repeat skipping for previously failed methods, result verification, sanitized memory records, attempt/time limits, and explicit stop reasons. The existing `retry demo` safe task path now uses two distinct methods (primary and fallback), so it demonstrates a real alternative-method completion without repeating the same failed method. Normal risky external, destructive, public, financial, credentialed, and irreversible actions remain outside this loop and retain their separate controls.
