# Ryze two-layer AI architecture and planner-supervisor design

**Status:** Approved architecture direction
**Date:** 18 December 2026
**Repository:** `mohdnurkhairulnizam/RyzeFramework`
**Branch:** `WS2`

## Architectural decision

Ryze is the high-layer AI controller and system authority. NerdAgent is the first governed sub-agent. NerdAgent is implemented through OpenCode and uses a selectable model provider. FreeLLMAPI is one provider/service option beside Ryze and NerdAgent. It is not the parent of Ryze and it is not conceptually underneath Ryze as a control layer.

The intended relationship is:

```text
                         +-----------------------------+
                         |         Ryze AI              |
                         | high-layer brain/controller  |
                         | planner, supervisor, verifier|
                         +--------------+--------------+
                                        |
                         task contracts, prompts,
                         permissions, corrections,
                         result-validation instructions
                                        |
                         +--------------v--------------+
                         |       NerdAgent              |
                         | first governed sub-agent     |
                         | OpenCode execution agent     |
                         +--------------+--------------+
                                        |
                         tools, workspace, execution,
                         sub-agent coordination
                                        |
          +-----------------------------+-----------------------------+
          |                                                           |
+---------v----------+                                  +-------------v----------+
| Selectable model   |                                  | Future sub-agents       |
| provider service   |                                  | spawned by NerdAgent    |
| FreeLLMAPI         |                                  | governed by Ryze        |
| Ollama             |                                  | and coordinated by     |
| another provider   |                                  | NerdAgent               |
+--------------------+                                  +------------------------+
```

The diagram shows control and service relationships separately. Ryze controls the flow. The model provider supplies inference. NerdAgent performs the delegated agentic work.

## Responsibilities of each layer

### Ryze AI: high-layer brain and authority

Ryze receives the owner's natural-language request and understands the intended objective. It creates a detailed, goal-oriented task contract for NerdAgent instead of forwarding the raw request unchanged.

Ryze is responsible for:

- Understanding the user's objective and expected end product.
- Separating the desired outcome from incidental wording.
- Identifying required subtasks, inputs, constraints, and acceptance criteria.
- Selecting whether to answer directly or delegate to NerdAgent.
- Selecting an approved model-provider profile for the work.
- Applying owner, task, channel, workspace, and permission scope.
- Sending the task contract and execution instructions to NerdAgent.
- Receiving structured progress and result evidence.
- Checking the result against the original objective.
- Requesting bounded correction when the result is incomplete.
- Rejecting unverifiable or scope-expanding results.
- Furnishing the final user-facing answer or artifact.
- Recording the task, plan, evidence, and outcome in Ryze's durable records.

Ryze's planner is an AI capability supported by deterministic controls. The model may propose a plan, but fixed Ryze code validates the plan's schema, scope, permissions, provider, paths, limits, and expected output before execution.

### NerdAgent: first governed sub-agent

NerdAgent is the first subordinate agent that receives a Ryze-generated task contract. NerdAgent is implemented through the OpenCode execution layer.

NerdAgent is responsible for:

- Reading the approved task contract.
- Planning the execution steps within the contract.
- Using its own registered OpenCode capabilities.
- Inspecting approved workspaces and inputs.
- Running approved tools, tests, and bounded processes.
- Producing structured progress, evidence, and artifacts.
- Reporting completion, blockage, uncertainty, or failure to Ryze.
- Coordinating future subordinate agents only within the permissions delegated by Ryze.

NerdAgent cannot change the owner's objective, widen the approved scope, approve its own promotion, or declare verified completion without evidence.

### Model provider service: inference option beside both layers

A model provider supplies inference to Ryze's planner and to NerdAgent's OpenCode agent. The provider is a replaceable service boundary.

The first supported provider is FreeLLMAPI. Future provider profiles may include:

- Ollama.
- A direct OpenAI-compatible endpoint.
- A local model runtime.
- Another owner-approved hosted provider.

The provider must not own Ryze's task authority or permission policy. It returns model responses. Ryze and NerdAgent apply the system rules around those responses.

## Normal request flow

For a simple request, Ryze may answer directly using its planner model or fixed application logic:

```text
Owner → Ryze → direct verified answer → Owner
```

For an agentic request, the intended flow is:

```text
1. Owner sends a natural-language request to Ryze.
2. Ryze creates a planning context.
3. The Ryze planner produces a structured task contract.
4. Fixed Ryze validation checks the contract.
5. Ryze applies permissions, scope, provider, and approval requirements.
6. Ryze sends the approved contract to NerdAgent.
7. NerdAgent uses OpenCode and the selected model provider.
8. NerdAgent executes approved tools and records evidence.
9. NerdAgent returns a structured execution report to Ryze.
10. Ryze verifies the report against the original objective.
11. Ryze requests a bounded correction or recovery when permitted.
12. Ryze furnishes the verified final result to the owner.
```

## Ryze task-contract format

The planner should produce a structure equivalent to:

```json
{
  "objective": "Produce the requested end product",
  "userIntent": "Plain-language interpretation of the owner's request",
  "deliverables": [
    {
      "type": "markdown",
      "description": "Expected report",
      "path": "docs/example-report.md"
    }
  ],
  "subtasks": [
    {
      "id": "inspect",
      "description": "Inspect the approved source and evidence",
      "completionCriteria": ["Required files read", "Evidence recorded"]
    }
  ],
  "inputs": ["Approved repository paths"],
  "constraints": [
    "Do not expose secrets",
    "Do not modify files outside the approved paths"
  ],
  "permissions": ["L0_READ", "L1_LOCAL_WRITE"],
  "workspace": {
    "allowedPaths": ["docs/"],
    "maxFiles": 10
  },
  "providerProfile": "owner-selected-provider",
  "acceptanceCriteria": ["Artifact exists", "Validation passes"],
  "escalation": "Return BLOCKED with the reason when a required gate is unavailable"
}
```

This is a design contract, not a request to grant arbitrary access. Fixed Ryze validation must reject malformed, over-broad, owner-mismatched, stale, or permission-escalating plans.

## Progress and result contract

NerdAgent should return structured execution information such as:

```json
{
  "status": "COMPLETED",
  "objectiveDigest": "...",
  "planDigest": "...",
  "artifacts": [
    {
      "path": "docs/example-report.md",
      "sha256": "...",
      "verified": true
    }
  ],
  "steps": [
    {
      "id": "inspect",
      "status": "PASSED",
      "evidenceDigest": "..."
    }
  ],
  "tests": [
    {
      "command": "pnpm check",
      "status": "PASSED"
    }
  ],
  "limitations": [],
  "nextAction": null
}
```

Ryze must verify artifact existence, hashes, scope, test evidence, objective binding, task binding, and provider/session identity before furnishing a success result.

## Future sub-agent model

NerdAgent is the first sub-agent. In the future, NerdAgent may request or coordinate additional sub-agents, but Ryze remains the high-layer authority.

The future relationship is:

```text
Ryze
  ├── NerdAgent / OpenCode executor
  │     ├── Research sub-agent
  │     ├── Implementer sub-agent
  │     ├── Reviewer sub-agent
  │     └── Specialist sub-agent
  └── Direct Ryze services and provider profiles
```

Future sub-agents must receive explicit owner/task/delegation bindings from the governed orchestration layer. They must not inherit permissions simply because NerdAgent created them. Ryze must be able to cancel, inspect, reassign, reject, and reconcile their work.

## Replaceable model-provider architecture

The model-provider layer should use a normalized provider profile rather than hard-coding FreeLLMAPI into the planner or agent design.

A provider profile should contain:

- Provider identifier and display name.
- API compatibility type.
- Base URL or local runtime address.
- Credential reference held outside ordinary prompts.
- Selected model or automatic-selection policy.
- Capability metadata such as tool calling, structured output, vision, and context size.
- Network and privacy classification.
- Owner authorization state.
- Health and last-test result.

The normalized path should be:

```text
Ryze Planner / NerdAgent
          ↓
     ModelProvider interface
          ↓
FreeLLMAPI | Ollama | OpenAI-compatible provider | future provider
```

FreeLLMAPI remains the current Windows gateway and sidecar integration. Ollama should be added as a provider option through the same profile and health-check boundary, not through a special-case rewrite of Ryze's planner or NerdAgent.

Provider selection must be visible in the capability inventory and execution evidence. A model response must identify the provider profile or a safe provider digest without exposing credentials.

## Permission and safety boundary

The two-layer architecture increases planning quality and delegation clarity. It does not remove Ryze's controls.

- Ryze owns the final permission decision.
- NerdAgent receives only the approved task contract.
- The model provider receives prompts and model requests but no authority to grant permissions.
- Tool permissions remain outside model reasoning.
- External actions require their existing prepared-action and approval gates.
- Source or skill promotion requires checkpoint, exact digest binding, owner approval, verification, and rollback.
- Direct-host execution remains explicitly uncontained when selected.
- Hyper-V or another verified OS boundary remains separate security evidence.
- Prompt-injection content is treated as untrusted task data.
- A sub-agent cannot approve or promote its own output.

## Implementation sequence

1. Add a provider-neutral `ModelProvider` contract and provider-profile status model.
2. Preserve FreeLLMAPI as the current provider implementation.
3. Add a bounded Ryze planner call that returns a validated task contract.
4. Add task-contract persistence with owner, session, provider, plan, and digest binding.
5. Change NerdAgent/OpenCode dispatch to accept the validated contract.
6. Add structured progress and result-report ingestion.
7. Add Ryze result verification and final-answer furnishing.
8. Add bounded correction and recovery loops.
9. Add an Ollama provider profile and local health check.
10. Add multi-sub-agent delegation only after the first NerdAgent flow is accepted.
11. Add restart reconciliation, cancellation, and duplicate-prevention tests.
12. Perform owner-side Windows acceptance for each provider and execution boundary.

## Acceptance criteria

The architecture is accepted only when:

- A normal-language owner request produces a distinct Ryze task contract.
- The contract is persisted and digest-bound to the owner and task.
- NerdAgent receives the contract rather than only the raw user text.
- NerdAgent executes through OpenCode within the approved scope.
- The selected provider is visible and replaceable through configuration.
- Ryze verifies the structured result against the original objective.
- Failed or incomplete work is reported honestly or recovered through a bounded path.
- A provider change does not change Ryze's authority or permission policy.
- An Ollama profile can be tested without changing the planner contract.
- Future sub-agents receive explicit delegated bindings and cannot inherit authority implicitly.
- The full flow survives restart, cancellation, stale approval, replay, and provider failure tests.

## Current status

This document records the approved architecture direction and implementation plan. The bounded planner/verifier now provides provider-neutral FreeLLMAPI and loopback-only Ollama profiles, strict schema validation, server-owned owner/task/session/provider/permission/workspace/limit bindings, contract digesting, NerdAgent/OpenCode contract dispatch, redacted structured tool-result previews, and evidence-bound verifier output. A durable SQLite lifecycle record is created before dispatch, uses owner/task uniqueness and compare-and-set transitions, binds the full contract snapshot and digest, and interrupts uncertain prepared/dispatched work during application startup without replay. Verification reuses the same in-memory provider instance used for planning. Only explicit terminal-success tool statuses and exact call/name correlation can reach verification. Planner output may receive one pre-dispatch correction only for malformed JSON or schema-invalid plans; that request reuses the same provider and bounded request and carries only deterministic schema issue codes, never rejected response values. Verifier output may receive one separate correction only when returned text or deterministic schema/binding checks fail; it reuses the same provider, original criteria and correlated evidence, and issue codes only. This corrects verifier formatting/binding output only; it never resumes, replays, or changes executor work, and valid `incomplete`/`rejected` outcomes remain intact. Provider/transport failures, executor dispatches, cancellations, and uncertain outcomes are not retried. Contract identity, provider, permissions, workspace, limits, and escalation remain server-owned. The single NerdAgent handoff now carries a server-generated `delegationIdentity` derived from the durable contract row (contract UUID, owner, task, session, and digest); the prompt builder validates it before OpenCode session acquisition and the same envelope is included in task evidence. This ID is correlation only and grants no authority. The provider selector still applies to Ryze planning and verification only: NerdAgent/OpenCode uses its separate FreeLLMAPI profile, explicitly recorded as the executor provider.

Bounded **execution** correction/recovery and OpenCode provider unification remain open. Owner/task-bound active-run cancellation code is implemented and tested; a live Linux run has now confirmed OpenCode's interruption acknowledgement and disconnection from a held local-provider response, with Ryze recording a cancelled task and no completion claim. This does not establish process-tree termination or intended Windows acceptance. Planner approval rows now persist server-derived contract/task/digest identity and enforce DB-level stale/replay rejection (commit `077dd7c659b6c41d74a25e826e90515547031f1e`); the local real-HTTP/SQLite owner-procedure test covers approval resolution and replay denial. A real OpenCode process/plugin/bridge harness now passes on Linux against a scripted local provider, with five unique correlated calls. Live remote inference, owner-facing dashboard acceptance, and intended Windows acceptance remain open. Future multi-agent fan-out still requires distinct persisted delegation and execution identities; the single-dispatch correlation ID is not a specialist assignment, process identity, or proof of per-tool attribution. Store-level cancellation, replay rejection, and restart-reconciliation primitives are tested, but they do not prove complete process/owner-device acceptance. Hyper-V/OS containment remains open, direct-host execution remains uncontained, and Stage 3 is incomplete.

The approval-expiry implementation was recorded at commit `b2398733a184bd0c80352b69fbaf00a133d11255`: a shared 15-minute TTL bounds generic bridge, executable-skill, and account-action approvals (the latter also by prepared-action expiry). At that point planner task/contract binding was still open; the follow-up at commit `077dd7c659b6c41d74a25e826e90515547031f1e` is documented below. These are sandbox/repository results, not Windows owner acceptance or containment evidence; Stage 3 remains incomplete.


### Generic approval persistence regression evidence — 18 December 2026

At the time of test-only commit `599eee27b9c21d412fbfcb8e56bc6cfedf171cbd`, the real-SQLite suite added coverage for generic approval expiry, pending filtering, single-use consumption, expired-request rejection, and post-expiry replacement. The new suite passed 5/5; existing approval-helper and OpenCode bridge tests passed 5/5; TypeScript and diff checks passed. At that checkpoint planner approval rows still lacked task/contract identity; the later implementation is recorded below. No Windows owner acceptance or containment evidence was added; Stage 3 remained incomplete and direct-host execution remained uncontained.


### Per-contract OpenCode session binding — 18 December 2026

Commit `f6ae269127eb1ea8515c3ea9927b732ed7f238fc` adds migration `0032_planner_opencode_sessions` and durable one-session-per-planner-contract mapping. Mapping writes require an integrity-validated `PREPARED` contract; resolution checks the immutable snapshot/digest and owner/task/session identities. The bridge accepts a mapped planner session only while its server-derived contract is `DISPATCHED`; callers do not provide a contract ID. Ordinary-session support remains, and ambiguous/reused mappings fail closed. Real-SQLite focused tests passed (5 files / 19 tests); full Vitest passed (138 files / 804 tests, 6 files / 17 skipped); all 33 migrations and type, schema, worker, build, and diff checks passed. This is repository/sandbox evidence, not owner-device acceptance. At this session-mapping checkpoint, explicit task/contract identity on approval rows remained open; commit `077dd7c659b6c41d74a25e826e90515547031f1e` subsequently added it. Windows owner acceptance and Hyper-V/OS containment remain open; direct-host execution remains uncontained and Stage 3 remains incomplete.


### Planner approval task/contract identity binding — 19 December 2026

Commit `077dd7c659b6c41d74a25e826e90515547031f1e` adds migration `0033_approval_planner_identity`. Generic approval rows now store the planner contract ID, task ID, and contract digest; legacy rows are backfilled only via consistent trusted planner-session and contract records. New rows derive identity from the server-side OpenCode-session mapping, and owner resolution/consumption revalidate the durable contract and require its live `DISPATCHED` status. Stale or tampered planner approvals expire, and conditional single-use consumption rejects cross-contract replay. Focused real-SQLite tests passed 7 files / 32 tests; final full Vitest passed 139 files / 810 tests (6 files / 17 skipped); all 34 migrations, type/schema checks, worker tests (25/25), build, and diff checks passed.

This implements approval-row planner identity and DB-level stale/replay controls. End-to-end live bridge/owner approval acceptance is still unverified, as are intended Windows owner acceptance and Hyper-V/OS containment. These remain repository/sandbox results only; direct-host execution remains uncontained and Stage 3 remains incomplete.


### Local planner approval bridge and owner-procedure acceptance — 19 December 2026

Test-only code commit `475bbc9290c9cd7141624355f1de937b755413e5` adds a real loopback HTTP/SQLite test of the planner-bound OpenCode bridge and the actual owner `ryze.resolveApprovalRequest` tRPC procedure. It confirms server-derived contract/task/digest identity, owner approval, one-time consumption, stale terminal-contract expiry, and replay/cross-contract denial; denied replay attempts return to `confirmation_required`. The test tool is dry-run-only and does not start a process. Focused adjacent validation passed 4 files / 28 tests and `pnpm check` passed.

This is repository integration evidence, not an actual OpenCode process/provider round-trip or owner-facing dashboard session. Bounded correction/recovery, executor-provider unification, active-run cancellation integration, future multi-agent identity seams, intended Windows owner acceptance, and Hyper-V/OS-containment gates remain open. Direct-host execution remains uncontained. Stage 3 remains incomplete.


## Real OpenCode integration evidence — 19 December 2026

Harness code commit `44017ab59e56d6ee057db069a6ad19752c4cd7f6` is pushed to `origin/WS2`. The corrected conditional harness passed 8/8 tests on Linux arm64 with OpenCode v2.3.0, its real `ryze-agent` plugin, the production Ryze HTTP bridge and task lifecycle, temporary migrated SQLite, and a scripted local streaming provider. The run recorded five unique structured tool-call IDs. Memory writes/reads and duplicate handling completed with correlated evidence; approval-required work remained resumable; text-only output did not verify action completion.

This exercises the local Ryze → validated task → NerdAgent/OpenCode → structured evidence → Ryze lifecycle, but not live remote inference or the intended Windows owner environment. Owner dashboard acceptance, remote FreeLLMAPI/Ollama acceptance, provider unification, bounded correction/recovery, active-run cancellation, and persistent identities for future multi-agent fan-out remain open. Hyper-V/OS containment remains a separate gate; direct-host execution remains uncontained. Stage 3 remains incomplete. The run summary and detailed JSON trace are in [`docs/evidence/ws1-live-opencode-2026-12-18.md`](evidence/ws1-live-opencode-2026-12-18.md) and the sibling JSON file.


### Owner/task-bound active OpenCode cancellation — 19 December 2026

Code commit `6055cc71c3402e0b1451bae8885103b92df6a053` (`Wire owner cancellation into active OpenCode runs`) adds an owner-scoped cancellation mutation, active-run owner/task binding, abort-aware prompt transport and poll delays, and OpenCode V2 session interruption. A positive boolean acknowledgement leads to durable planner/task `CANCELLED`; uncertain interruption leads to planner `INTERRUPTED` and task `BLOCKED`. Neither outcome counts as verification or replays the run. The V2 endpoint contract is documented at [OpenCode API](https://opencode.ai/docs/api), but no live server interruption was exercised.

`pnpm check` passed and focused tests passed 3 files / 38 tests. The full Vitest run was not clean: 139 files passed, 1 failed, 6 skipped (816 passed, 1 failed, 17 skipped). The failure was a Chromium startup error in `server/governedBrowserIntegration.test.ts`; that test passed when rerun alone. This remains repository evidence. Live provider interruption, owner dashboard acceptance, intended Windows owner acceptance, process-tree/OS containment, remote inference, and Telegram delivery remain open. Direct-host execution remains uncontained and Stage 3 remains incomplete.


### Live OpenCode interruption evidence — 19 December 2026

Code commit `bf04d07d16e8d59f044b1e840b226310fdb079ed` (`Verify live OpenCode interruption handling`) is pushed to `origin/WS2`. The full conditional acceptance file passed 1 file / 9 tests after its first run found a stale completion timestamp; the cancellation handler now clears action, response, and task-completion markers. `pnpm check`, focused tests (3 files / 38 tests), and `git diff --check` passed. The full Vitest suite was not rerun for this slice.

The run used real OpenCode v2.3.0, its Ryze plugin, production bridge/task lifecycle, and temporary migrated SQLite on Linux arm64, with a local scripted provider and no remote inference. The actual owner procedure received the positive interruption acknowledgement, OpenCode closed its connection to the held provider response, and Ryze stored `FAILED` / `CANCELLED` with no completion timestamps, no success claim, and no repeated request. See [`docs/evidence/ws1-live-opencode-2026-12-19.md`](evidence/ws1-live-opencode-2026-12-19.md) and its JSON trace.

This is evidence that the tested OpenCode client stopped the in-flight provider request on Linux; it is not evidence of descendant-process termination, OS containment, dashboard owner interaction, Windows owner acceptance, remote inference, or Telegram delivery. Intended Windows and Hyper-V/OS containment remain open; direct-host execution remains uncontained. Stage 3 remains incomplete.
