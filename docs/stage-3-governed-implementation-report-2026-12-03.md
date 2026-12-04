# Stage 3 governed implementation report — 3 December 2026

## Catalog access from Ryze

The live OpenCode registry exposes `ryze_search_public_api_catalog` as a bounded `L0_READ` tool. The managed FreeLLMAPI/OpenCode configuration and the Windows plugin generator allow this tool while retaining global and agent-level deny-all defaults.

Ryze can use the tool during task planning to search the vendored catalog by text, category, authentication type, HTTPS support, and CORS metadata. The tool returns catalog metadata and documentation URLs only. It does not call a listed provider, obtain or store provider credentials, activate an adapter, grant arbitrary network access, create a generic HTTP capability, or claim that a provider is usable without a separate provider-specific adapter check.

The vendored snapshot is under `docs/vendor/public-apis/README.md` with its `LICENSE` and is loaded locally. The snapshot was fetched from the upstream repository on 3 December 2026; README SHA-256 is `c1a8c4efffee8ab44694f069de66aae4cfba111a03774a4814a8e8871d245949` and LICENSE SHA-256 is `07704fa08e479d81930b0ad53c7c1d634c766736d27f725044949f982c1c9447`.

## First provider-specific adapter: current weather

Ryze now includes `server/weatherAdapter.ts` and the live tool `ryze_get_weather`. This is the first approved provider-specific public API adapter. It uses Open-Meteo only and is not a generic HTTP facility.

The adapter has the following controls:

- fixed HTTPS origins: `https://geocoding-api.open-meteo.com` and `https://api.open-meteo.com`;
- fixed GET paths: `/v1/search` and `/v1/forecast`;
- validated location and optional ISO country-code input;
- common `UK`/`U.K.` normalization for ordinary natural-language prompts;
- fixed weather variables and units rather than caller-selected arbitrary query parameters;
- an 8-second per-request timeout and a 64 KiB response limit;
- schema validation for geocoding and forecast responses;
- bounded normalized output with no raw provider response or diagnostic body;
- no API key, credential, secret, or credential persistence path;
- safe provider failure, timeout, malformed-response, not-found, and oversized-response errors.

The tool is registered as bounded read-only access because this adapter performs no side effects and only reaches the two fixed allowlisted Open-Meteo endpoints. The adapter does not accept a URL, host, method, arbitrary path, arbitrary headers, or arbitrary query parameters from the model or owner. Global and agent-level deny-all permissions remain in force for every other capability.

The exact ordinary-goal path is now available: `What is the weather today in UK?` can cause Ryze to select the weather capability, normalize `UK` to `United Kingdom`, call `ryze_get_weather`, and report only the validated provider result. The current conditions are returned with the provider timestamp and timezone, so Ryze must not present stale data as a live result if the provider call fails.

Evidence collected on 3 December 2026:

- mocked adapter tests: 7 passed;
- live-tool and FreeLLMAPI configuration tests: 4 passed;
- TypeScript check: passed;
- `git diff --check`: passed;
- live Open-Meteo smoke test for `London, GB`: passed;
- live Open-Meteo smoke test for `UK, GB`: passed and resolved to the country-level location returned by the provider.

Provider contract references used during implementation: [Open-Meteo Forecast API](https://open-meteo.com/en/docs) and [Open-Meteo Geocoding API](https://open-meteo.com/en/docs/geocoding-api).

## Governed catalog-adapter self-evolution

The repository now includes `server/catalogAdapterEvolution.ts`, which connects catalog discovery to the existing Stage 3 mutation and skill-registry policies. Ryze can use `ryze_prepare_catalog_adapter_proposal` to select one HTTPS catalog match and produce a bounded proposal containing a provider key, fixed origins, fixed paths, method, input/output contracts, timeout, response-size limit, and authentication mode. The tool is proposal-only: it does not contact the provider, execute generated code, read credentials, or promote an adapter.

The lifecycle is explicit. A proposal is statically checked, isolated validation records sanitized evidence without loading or running generated code, and a validated skill-registry revision can be prepared. Promotion requires a matching explicitly registered provider recipe, passed validation, an owner approval reference, and a rollback checkpoint reference. Only then can the in-process adapter registry execute the recipe. A catalog row by itself never becomes executable capability, and there is no generic HTTP fallback.

This is the intended evolution model: Ryze can identify a capability gap and prepare a candidate adapter proposal instead of requiring the owner to name implementation steps or requiring this repository to hard-code every future catalog entry. The provider-specific execution recipe remains a separate reviewed boundary. That separation is necessary because catalog metadata does not define a trustworthy request/response contract or prove that a provider is safe to call.

The new governed evolution tests cover safe proposal generation, unsafe-boundary rejection, isolated validation, skill-registry preparation, missing-recipe rejection, owner-approval and rollback requirements, and execution only after promotion. With the new proposal tool, the managed OpenCode configuration now exposes six bounded tools; global and agent-level deny-all permissions remain in force for everything else.

## Remaining Stage 3 work

This implementation does not complete all of Stage 3. Governed self-mutation persistence and isolated executable promotion, provider configuration UI/persistence, independent production watchdog integration, and disposable Windows crash/restart/rollback acceptance remain outstanding. Additional public API adapters require separate review and separate fixed boundaries. No generic HTTP tool is authorized.


## Approval-gated controlled-script simulation and Windows VM bootstrap — 4 December 2026

The live bounded registry now includes `ryze_simulate_controlled_script` at risk `L2_CONTROLLED_EXECUTION`. It accepts only `dryRun: true`, requires the durable owner-approval workflow, and returns synthetic output stating `simulated: true`, `exitCode: 0`, and `No process was started.` It never invokes a shell, starts a process, reads arbitrary files, or changes the host. Focused registry, policy, executor, and integration tests passed; this is a simulation of the approval lifecycle, not controlled execution capability.

The owner began target-Windows testing in Oracle VirtualBox with a Windows 11 (64-bit) guest named `Ryze Ecosystem`. VirtualBox showed the unattended-installation form and then reported `BdsDxe: No bootable option or device was found` because a bootable Windows ISO/operating system was not mounted. The recovery steps and NAT/manual-installation procedure are recorded in `docs/evidence/windows-vm-bootstrap-2026-12-04.md` and `docs/windows-vm-testing-guide-2026-12-04.md`.

No Ryze installer, FreeLLMAPI sidecar, OpenCode session, approval request, or Windows production acceptance was run in that checkpoint. The source package `ryze-windows-source-20261204-996197f.zip` passed Linux/sandbox source-package validation only; target-Windows acceptance remains pending.
