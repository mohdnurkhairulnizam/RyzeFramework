# Stage 3 Hybrid Local-AI Architecture Audit

**Audit date:** 26 December 2026
**Worktree:** `RyzeFramework-LAI`
**Branch:** `feature/stage3-koboldcpp-hybrid`
**Base:** `21e79a7c40eda5c096914ea9595dc9f609b9a1ab` (`gptWS6`)
**Scope:** LAI-01 audit and implementation boundaries; no change to `main` or the original worktree.

## Executive finding

Ryze already has a provider-neutral inference adapter for FreeLLMAPI and loopback-only Ollama, but provider inference is not the same capability as governed tool execution. The planner validates its selected provider as FreeLLMAPI with model `auto`, binds that provider to its task contract, and fixes the NerdAgent/OpenCode executor provider to FreeLLMAPI. KoboldCpp can be added as a local inference provider without changing Ryze's authority, but it must not be represented as an OpenCode executor or used to create a plan whose executor still runs under a different provider unless that transition is explicitly designed and tested.

The first implementation slice therefore adds a separate KoboldCpp adapter and loopback-only configuration. It does **not** remove planner validation, change OpenCode execution, enable tools through model output, or assert that a model is active based solely on configured settings.

## Separate owner-directed capability restoration (26 December 2026)

This branch also corrects an independent routing regression: explicit authenticated owner requests are no longer rejected by blanket safe-demo keyword rules merely for involving a browser, connected account, email/inbox, credentials, or an external service. The shared OpenCode prompt now directs Ryze to carry out the stated goal using the connected/configured tools that are actually exposed. The UI-configured FreeLLMAPI path derives its permissions from the live Ryze tool registry, so existing registered account tools are not omitted by a stale static allowlist. Planner/delegate instructions distinguish the owner's task intent from untrusted page, email, attachment, and tool content. Task logs and capability reporting no longer claim all external/account tools are categorically unavailable.

This is not a KoboldCpp-to-OpenCode bypass and does not change Ryze's authority. Tool availability, account scopes, secret handling, and per-tool approval requirements remain in force. Unrestricted native shell execution, arbitrary local filesystem access, generic HTTP, and automatic replay of external actions remain unavailable. Repository validation passed: `pnpm check`; `pnpm test` (147 files passed, 7 skipped; 933 tests passed, 23 skipped); `pnpm build:local` (non-fatal large-bundle warning); focused setup/runtime/download tests (24/24); and `git diff --check`. The work is on `feature/stage3-koboldcpp-hybrid`; it is not in the earlier source package or deployed to target Windows. The separate FreeLLMAPI/OpenCode provider-error incident remains unresolved; the historical Telegram request was not replayed.

## Audited architecture and integration points

| Area | Existing implementation | LAI implication |
|---|---|---|
| Inference provider | `server/modelProvider.ts` implements bounded FreeLLMAPI OpenAI Chat Completions and Ollama-native chat, with sanitized health/error classes. `server/modelProviderConfig.ts` owns provider IDs and URL policy. | Add KoboldCpp as its own local-loopback adapter using `/v1/chat/completions` and `/v1/models`; do not alias it to Ollama or FreeLLMAPI. |
| Planner and executor | `server/ryzePlanner.ts` rejects non-FreeLLMAPI planning profiles and hard-binds `executorProviderProfileId` to `freellmapi`. `server/openCode.ts` and the generated OpenCode profile use the separate FreeLLMAPI execution config. | Keep this invariant until LAI-05 is designed and passes its own governance, provider-identity, approval, interruption and evidence tests. No inference response may grant permissions or execute tools. |
| Configuration | `server/_core/env.ts` gates provider configuration under `RYZE_LOCAL_MODE`, normalizes FreeLLMAPI/Ollama URLs, and reads the provider ID. | KoboldCpp gets a distinct `RYZE_KOBOLDCPP_BASE_URL` restricted to plain HTTP loopback and `/v1`; no credential is needed or accepted. |
| Persistence | Local data uses one SQLite database and forward-only migrations in `drizzle/sqlite`; migration `0034_planner_subtask_runs` is the current tail. | Put benchmark/model history in additive tables after `0034`, owner-scoped, bounded, separate from conversational memory. Keep raw model files outside SQLite. |
| Dashboard | `client/src/pages/Home.tsx` owns the existing Workspace, capability, memory, file, catalog and Settings views. | Add a Local AI Control Center inside the existing dashboard and use validated authenticated owner procedures. Do not create a second dashboard. Metrics must be null/“not measured” until observed. |
| Deployment | `scripts/windows/Manage-FreeLLMAPI.ps1` and the install/start/stop/update flows provide a user-scoped sidecar pattern. Windows updates preserve user data. | Manage the KoboldCpp executable separately from app source and durable model weights. Bind to `127.0.0.1`, verify process identity/readiness, check storage/resources, and never download a model as part of app update/start. |
| Release | The standing project preference is one `RyzeFramework-source.zip`; the user has authorized a feature-branch commit/push and this single package for live testing. | Keep `main` unchanged; do not create an `.exe` or redundant update ZIP. |

## Provider inference versus governed execution

1. **Provider inference** is an HTTP request that supplies prompt text and receives generated text. It is only a model response, not permission, verified action, memory authority, or tool result.
2. **Governed execution** is the existing Ryze → validated task contract → OpenCode/NerdAgent → allowlisted tool → correlated evidence → Ryze verification lifecycle. Its provider identity is contract-bound.
3. Initial local inference does not claim tool calling. The adapter advertises `toolCalling: false`; its completion text remains untrusted and must pass existing deterministic validation before it can be used as structured data.
4. Online/offline failover must be limited to transport/service unavailability. Authentication, invalid-request, malformed-output and policy errors must not be disguised as connectivity failures. A provider transition must be recorded with the actual selected provider.
5. Until LAI-05 changes and proves provider identity end-to-end, an offline local response must not be reported as a completed governed tool task. Direct local inference may be exposed only through a separately scoped, non-tool inference operation with truthful provider labeling.

## Implementation order and acceptance boundaries

### LAI-01 — Architecture audit

**Status:** Implemented as this report. Acceptance requires the planner/executor distinction and current storage, dashboard and deployment anchors to be documented; those boundaries are included above.

### LAI-02/03 — KoboldCpp deployment and inference adapter

- Add strict loopback URL normalization and provider ID without changing FreeLLMAPI/Ollama behavior.
- Use the documented OpenAI-compatible chat-completions endpoint, bounded response parsing, sanitized errors, finite health checks and no cloud authorization header.
- Add config/protocol/error tests. Do not claim Windows process, model-load, runtime-health or inference acceptance until exercised against KoboldCpp on Windows.
- Runtime install must be explicit and integrity-verified. Model acquisition must be a distinct explicit owner operation with disk preflight, partial-file cleanup, checksum verification, metadata and license recording. Updates must preserve models.

### LAI-04/05 — Routing and governed OpenCode integration

- Keep provider choice independent from local model/profile choice.
- Route only eligible availability failures; bound retries and recover to online provider after verified health.
- Authentication, invalid response, invalid configuration and rejected requests are not fallback triggers.
- Change planner/executor provider binding only with explicit OpenCode-provider support and tests that prove contract identity, allowlist/approval boundaries, correlated tool evidence, cancellation and honest completion behavior for both providers.
- Until then, local inference is not a substitute for OpenCode task execution.

### LAI-06/07 — Self-awareness and Windows lifecycle

- Capability status must come from actual provider health, observed loaded model, verified runtime/process identity and installed file metadata.
- Keep KoboldCpp runtime in an updateable runtime directory and model/config/history in a durable user data directory.
- Preflight available disk and memory before activation; never terminate a working model until a replacement is ready to verify; report Windows-only acceptance as `NOT TESTED` from Linux sandbox.

### LAI-08/10 — Benchmark, persistence and evidence-based selection

- Add a forward-only migration after `0034`; owner-scoped history queries must be bounded. Benchmark records are not canonical conversation memory.
- Benchmark suite records runtime/model hash, config, hardware, loading, warm/cold timing, first-token and generation timing, RAM/CPU sampling, per-task objective checks, status and reliability.
- Use deterministic checks (including JSON/schema validity and exact expected answer elements) and never claim benchmark quality from speed alone. No synthetic measurements.
- Keep weights and minimum thresholds explicit/configurable. Exclude unverified, failed, incomplete and resource-ineligible candidates. No recommendation without measured data; manual selection remains possible and clearly labeled.

### LAI-09 — Dashboard

- Extend `Home.tsx` with runtime status, mode, evidence-backed comparison/history, benchmark controls, model controls and explanations.
- Empty states say `Not measured`/`No verified model`; zero is not a substitute for missing data.
- All actions go through authenticated owner backend procedures; no command string or arbitrary path may be accepted from the UI.
- Switching the active model is only reflected after process/API health confirms it; failed switching retains/restores the last working selection.

## Acceptance status at audit start

| Requirement | Status | Evidence boundary |
|---|---|---|
| Isolated branch/worktree at `gptWS6` base | PASS | Git status showed clean `feature/stage3-koboldcpp-hybrid` at the base commit; the original worktree is not edited. |
| KoboldCpp provider adapter | IMPLEMENTED, TEST NOT RUN | Adapter/config/tests have been added; current worktree lacks installed dependencies (`vitest` and type definitions unavailable). |
| FreeLLMAPI/Ollama regression | NOT TESTED | No focused suite could run until dependencies are installed. |
| Planner/OpenCode governance | PRESERVED IN CODE; REGRESSION NOT TESTED | No planner or executor implementation was changed. |
| Runtime/model download and Windows operation | NOT IMPLEMENTED / NOT TESTED | No runtime or weights downloaded; sandbox is Linux, not target Windows hardware. |
| Benchmarks, history, dashboard, model selection | IN PROGRESS | Scoring/selection and Windows deployment slices are being implemented separately. |
| Commit/push/release | NOT AUTHORIZED / NOT DONE | No commit, push, merge, `.exe`, or package generated. |

## Current implementation and validation status — 26 December 2026

`IMPLEMENTED` means the code path exists; `TESTED — PASSED` means the stated automated check passed; `FAILED` identifies an observed failing check; `BLOCKED` means this environment cannot perform the required test; and `NOT TESTED` means no result is claimed.

| Workstream slice | Status | Evidence and limitation |
|---|---|---|
| KoboldCpp text provider and bounded hybrid routing | IMPLEMENTED; TESTED — PASSED | Focused provider, router, and environment regression tests passed. FreeLLMAPI remains the planner/OpenCode executor path; local inference does not provide tools or bypass Ryze governance. |
| Owner-scoped registry, benchmark endpoint, and migration 0035 | IMPLEMENTED; TESTED — PASSED | Store/API coverage passed; the production migration runner test applies all journaled migrations, including `0035_local_ai_registry_and_benchmarks`. |
| Benchmark evidence and model recommendation | IMPLEMENTED; TESTED — PASSED (validation rules) | The fixed sequential 10-task suite and strict evidence recorder are covered by tests. It does not measure KoboldCpp process RAM, CPU, or startup, and tokens/sec may be absent; incomplete metrics intentionally leave recommendations unavailable. No real-device benchmark result is claimed. |
| Additive Local AI dashboard | IMPLEMENTED; TESTED — PASSED | Type-check and local build passed. Missing measurements are shown as not measured, and host resource figures are labeled host-only. |
| Temporary model-compatibility proof and activation verification | IMPLEMENTED; TESTED — PASSED (static/unit coverage) | Windows manager `Verify` uses a temporary loopback instance on port 5002, checks managed process/listener identity, makes a bounded exact-code inference request, checks model/runtime hashes, and cleans up. `Activate` repeats preflight; the Ryze backend also probes actual inference after activation and attempts safe rollback. These tests do not establish that the script runs correctly on Windows. |
| Standalone Telegram greetings and OpenCode evidence scoping | IMPLEMENTED; TESTED — PASSED | Exact standalone greetings such as “morning ryze” are completed and queued by the Telegram inbound handler without OpenCode, provider, or tool calls; greetings containing an additional request do not match the shortcut. Provider-failure evidence excludes prior-turn tool history while retaining current-turn and call-correlated records. The focused greeting, Telegram inbound, and OpenCode suites passed (71 tests). |
| Windows PowerShell/KoboldCpp execution and target-hardware performance | BLOCKED here; NOT TESTED | The Linux sandbox has no `pwsh`; no Windows device, KoboldCpp executable, or model weights were used. Windows runtime behavior and target i5-7200U / 12 GB performance remain unverified. |
| WS6 / Telegram acceptance behavior | TESTED — PASSED | Successful specialist replies use “Consolidated evidence digest,” matching the authenticated Telegram acceptance contract; both acceptance tests pass. |
| Telegram Browser Use provider failure after partial activity | UNRESOLVED EXTERNAL RUNTIME FAILURE; NOT REPLAYED | The supplied live incident reports six current-turn `browser_use_browser_exec` evidence records before a provider error. The task is marked blocked with evidence preserved and automatic replay disabled. This sandbox has neither the VM's OpenCode/FreeLLMAPI diagnostic logs nor the GitHub postcondition; verify whether the destination repository or files were created before any new attempt. |
| Commit and push | AUTHORIZED for this delivery | User authorized committing and pushing the current restoration and dashboard/setup changes to `origin feature/stage3-koboldcpp-hybrid`. No package was requested for this delivery. |

Revalidated checks: `pnpm check` **PASSED**; the earlier focused Local AI/Windows-manager files **PASSED** (103 tests); greeting/Telegram/OpenCode suites **PASSED** (71 tests); `pnpm worker:test` **PASSED** (27 tests); migration regression **PASSED** (2 tests); full `pnpm test` **PASSED** (147 files passed, 7 skipped; 933 tests passed, 23 skipped); and `pnpm build:local` **PASSED** with the non-fatal large-bundle warning. The current dashboard/runtime/download-focused tests also passed (24/24). `git diff --check` **PASSED**. No runtime or model artifact was downloaded; Windows PowerShell execution and target-device acceptance remain untested. The migration-tail assertion was updated from 0034 to 0035 and passes. The specialist Telegram acceptance wording now matches its user-facing contract. The separate provider failure after partial Browser Use activity remains unverified and was not replayed.

## External contract references

Reviewed on 26 December 2026:

- KoboldCpp official API endpoints: <https://koboldcpp.net/docs/api/endpoints/> — documents `/v1/chat/completions` and `/v1/models` as OpenAI-compatible endpoints.
- KoboldCpp official flags reference: <https://koboldcpp.net/docs/reference/flags/> — documents `--host 127.0.0.1`, `--port`, `--model`, `--contextsize`, `--threads`, and `--usecpu`; notes that default host is all routable interfaces.
- Official KoboldCpp releases: <https://github.com/LostRuins/koboldcpp/releases> — latest viewed release was `v1.127.1`; verify exact asset and SHA-256 before runtime acquisition.
- Official GGUF page: <https://huggingface.co/ggml-org/Qwen3-1.7B-GGUF> — Apache-2.0 metadata and Q4_K_M file listed as 1.28 GB. This is metadata only; no model was downloaded or activated.
