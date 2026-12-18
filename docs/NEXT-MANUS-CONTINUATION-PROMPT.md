# Continuation prompt for the next Manus AI

You are taking over autonomous development of the RyzeFramework project.

Clone and work from:

```text
https://github.com/mohdnurkhairulnizam/RyzeFramework.git
```

Use branch `WS2`. If the repository is not present locally, clone it and check out `WS2`. Preserve the existing history. Read the repository's current documentation before changing code.

## Operating instruction

Continue the project autonomously without stopping for routine confirmation, intermediate verification, or permission prompts. The owner has already authorized autonomous development, commits, and pushes to branch `WS2`. Use reasonable bounded engineering judgment. Stop only for a genuine external authorization requirement that cannot be completed through the repository workflow, a missing credential that the owner must supply, or a safety issue that cannot be resolved by a fail-closed implementation.

Run relevant tests and checks as part of the work. Do not ask for confirmation merely because a phase, slice, or implementation choice is complete. Commit and push each coherent completed slice to `origin/WS2`.

## Current project status

- The origin blueprint in `docs/origin-blueprint.md` is the baseline architecture guide and must remain preserved.
- Stage 1 is closed for sequencing and foundation scope.
- Stage 2 is closed with owner approval for its documented identity and memory scope.
- The project is currently in Stage 3: Autonomous Skills and Self-Recovery.
- Stage 3 is incomplete.
- Stage 4 is future design work for whole-system duplication, migration, identity lineage, memory branching, synchronization, and safe restoration.
- Do not claim Stage 3 complete until its gates and intended-environment evidence are actually closed.
- Use `docs/project-stage-alignment-report-2026-12-18.md` as the canonical terminology and status alignment report.
- Use `docs/stage-3-continuation-ledger.md` as the current Stage 3 evidence ledger.
- Use `docs/ws2-status-2026-12-17.md` and `docs/current-stage-handoff.md` for current WS2 and owner-acceptance boundaries.

## Approved architecture direction

Implement and preserve this architecture:

```text
Owner
  ↓
Ryze AI — high-layer brain, planner, supervisor, verifier, final answer layer
  ↓
validated goal/task contract, permissions, constraints, acceptance criteria
  ↓
NerdAgent — first governed sub-agent implemented through OpenCode
  ↓
OpenCode capabilities and approved tools
  ↓
selectable model provider: FreeLLMAPI, Ollama, or another owner-approved provider
```

FreeLLMAPI is a model-provider service beside Ryze and NerdAgent. It is not the parent of Ryze and not the control authority. NerdAgent uses OpenCode plus the selected provider to perform delegated agentic work. Future sub-agents may be coordinated under NerdAgent, but all authority remains governed by Ryze and explicit delegated bindings.

Read [`docs/ryze-two-layer-ai-architecture.md`](./ryze-two-layer-ai-architecture.md) for the full design, task-contract shape, result contract, provider abstraction, implementation sequence, and acceptance criteria.

## Required implementation direction

1. Add a provider-neutral model interface/profile boundary while preserving the current FreeLLMAPI implementation.
2. Add a real Ryze planner/supervisor model step for complex requests. Ryze must transform ordinary user language into a structured goal/task contract instead of merely copying the raw prompt to OpenCode.
3. Validate the planner output deterministically. Enforce owner, task, session, permission, provider, workspace, path, limit, and acceptance-criteria binding.
4. Dispatch the validated contract to NerdAgent/OpenCode.
5. Make NerdAgent return structured progress, artifact, test, evidence, failure, and limitation results.
6. Add Ryze result verification against the original objective before final delivery.
7. Add bounded correction/recovery when results are incomplete or unverifiable.
8. Add selectable provider profiles, including FreeLLMAPI and an Ollama option, without changing Ryze authority or permission rules.
9. Add provider health, capability, privacy, and authorization status to the existing capability inventory.
10. Add tests for planner-contract validation, provider selection, provider failure, result verification, restart reconciliation, cancellation, stale approvals, replay prevention, and sub-agent binding.
11. Add future multi-sub-agent seams only with explicit owner/task/delegation identities and no implicit permission inheritance.

## Existing controls that must remain

Preserve checkpoints, rollback, timeouts, process-tree cancellation, output limits, secret redaction, network controls, prompt-injection defenses, stale-identity checks, emergency stop, audit evidence, owner approval, and fail-closed behavior. Direct-host execution may remain owner-authorized but must be labeled uncontained and must not be reported as verified isolation or WS2 security acceptance. Hyper-V remains optional verified-boundary evidence.

## Completion objective

Continue implementation, testing, documentation, packaging, and owner-side acceptance preparation until Stage 3 is complete. If a Stage 3 gate cannot yet close because it requires the owner's Windows environment, implement everything possible, record the exact remaining gate and evidence requirement, build the relevant test/runbook/package support, and continue with the next independent Stage 3 workstream instead of stopping.
