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

The initial scaffold is intentionally non-operative: the client panel is not mounted and the command contract does not call persistence or external services. The next implementation commit should add the reviewed owner-scoped tRPC procedures and their integration tests before mounting the panel.
