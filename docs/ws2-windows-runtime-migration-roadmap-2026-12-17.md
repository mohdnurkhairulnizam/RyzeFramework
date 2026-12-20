# WS2 Windows runtime migration and implementation roadmap

WS2 should migrate Windows JavaScript skill execution from the current AppContainer launcher to a separate hypervisor-backed worker provider. The immediate implementation should begin with a provider-neutral run bundle and capability seam, followed by a disposable Hyper-V-isolated Windows container spike. Production activation must remain blocked on Windows until the new provider passes the complete boundary and lifecycle gates.

## Migration decision

Use `windows-hyperv-container` as the primary target. Use a dedicated Hyper-V VM worker when the owner device or production host cannot provide a reliable Hyper-V-isolated Windows container. Keep `windows-appcontainer-job` for PowerShell and other helper operations that it can prove safely.

Do not use process-isolated Windows containers for hostile executable skills. They share the host kernel. Do not use a Job Object with a restricted token as the JavaScript boundary. Do not add broad AppContainer capabilities to make Node start.

The existing Linux provider remains unchanged. Existing Linux revisions keep their current provider evidence. A revision tested under one provider must not be activated under another provider without retesting and a fresh exact owner approval.

## Compatibility-spike findings

The hosted Windows Hyper-V spike built a custom Server Core worker with Node `20.20.2` and successfully started Node inside `--isolation=hyperv`. Read-only source protection, writable output transfer and the basic worker lifecycle also worked.

The network boundary did not pass. Docker `--network=none` denied DNS but still allowed the HTTP probe. A Docker NAT network reporting `Internal=true` also allowed DNS and HTTP egress. Microsoft documents `--internal` as unsupported on Windows Server 2022,[5] so that setting is not accepted as evidence of isolation. Proxy variables were cleared in both uppercase and lowercase forms before the final probe.

Decision: do not implement `windows-hyperv-container` on the current Docker/HNS network path. The worker image and Hyper-V startup remain reusable, but the production target now moves to a dedicated Hyper-V VM worker with its virtual NIC disabled or an independently verified host-level egress-deny policy. The AppContainer, Job Object-only and broad-capability alternatives remain rejected.

## Migration rules

The migration changes the Windows execution provider, not the governed lifecycle. The following remain authoritative:

- `server/governedExecutableSkillInspection.ts` for source and manifest inspection;
- `server/governedExecutableSkills.ts` for staging, testing, activation and execution policy;
- `server/governedExecutableSkillStore.ts` for durable revisions, evidence and events;
- `server/executableSkillApproval.ts` for exact owner approval binding;
- the existing Telegram owner controls for status, stage, request, approve, activate, run and rollback.

The current Windows provider remains fail-closed for JavaScript. If the new provider is absent, misconfigured, unverified or incompatible, staging returns blocked and activation remains unavailable. There is no automatic fallback from the new provider to AppContainer or Job Object-only execution.

## Workstream 0: confirm host prerequisites before coding the provider

Create a Windows host checklist and run it on one hosted Windows worker and one owner-device candidate.

Check:

- Windows edition and build;
- Hyper-V availability and virtualization state;
- Windows container or Docker/HCS availability;
- Hyper-V-isolated Windows container support;
- compatible Windows base image;
- ability to start and destroy a disposable container without administrative access beyond installation;
- ability to run Node inside the isolated worker;
- ability to disable network access;
- ability to transfer a read-only source bundle and a writable output directory;
- cancellation latency and process-tree termination;
- memory and startup time under the expected owner-device limits.

The first proof command is a benign Node payload inside a Hyper-V-isolated worker. It must print a fixed marker, exit zero and leave no host-side file except the explicitly mapped output. This is a compatibility spike, not WS2 acceptance.

The spike has two outcomes:

- **Pass:** proceed with `windows-hyperv-container`.
- **Fail:** stop container work and use the dedicated Hyper-V VM worker as the target. Do not fall back to process isolation.

## Workstream 1: provider-neutral run bundle and capability seam

This is the next implementation slice and can be developed on the current sandbox without a Windows host.

### Deliverables

Add a provider capability model to `server/sandboxBoundary.ts`:

```text
supportsJavaScriptRuntime
supportsNetworkDeniedProbe
supportsReadOnlySource
supportsDedicatedWritableOutput
supportsCancellation
```

Add a provider-neutral run-bundle builder. It should create:

```text
run-bundle/
  manifest.json
  source/
  input.json
  approval-binding.json
  run-request.json
```

The builder must:

- accept only a previously inspected revision;
- verify the revision content, manifest, permissions and findings digests;
- verify the active approval binding before creation;
- copy source files from the immutable staged tree;
- write input and approval metadata with bounded sizes;
- calculate a bundle digest;
- mark source and input as read-only in the provider request;
- create a separate writable output directory;
- remove the bundle after evidence is sealed or the run is cancelled.

Add a fake provider for unit tests only. It must be explicit in test names and must never be returned by production provider discovery. Use it to test bundle construction, provider capability checks, result-file validation and cleanup.

### Exit gate

The existing 51 focused tests still pass. New tests prove that a provider without `supportsJavaScriptRuntime` cannot stage or activate a JavaScript revision. Linux behavior remains unchanged. No Windows production behavior is enabled by this slice.

## Workstream 2: minimal Hyper-V worker image

Create a reproducible Windows worker image definition under a dedicated sandbox directory. The image should contain:

- the pinned Node runtime;
- the minimal worker entrypoint;
- no package manager;
- no compiler;
- no arbitrary shell entrypoint;
- no application secrets;
- no network dependency for the fixture;
- a low-privilege worker account.

The worker entrypoint accepts one structured run request. It must reject:

- URLs and remote code;
- package installation;
- arbitrary command strings;
- undeclared source or output paths;
- network configuration;
- unbounded timeout, memory or output values;
- manifest permissions outside the inspected revision.

The image digest, Node executable digest, worker entrypoint digest and base image marker must be available to the provider evidence.

### Exit gate

A disposable Hyper-V-isolated worker runs the fixed Node marker successfully. A second run proves that the worker cannot reach loopback or external network endpoints. A third run proves that the worker cannot modify read-only source or read an unmounted protected file.

## Workstream 3: provider implementation

Add `server/sandboxWindowsHypervProvider.ts` with provider ID:

```text
windows-hyperv-container
```

Keep the existing `server/sandboxWindowsProvider.ts` unchanged except for shared utility extraction where necessary. The new provider should expose the existing `VerifiedSandboxProvider` contract and add provider-specific evidence through a typed result or evidence extension.

The provider must:

1. validate the structured run request;
2. verify the image digest and host compatibility marker;
3. create a unique worker identity for the run;
4. attach only the read-only source/input bundle and writable output directory;
5. disable external and loopback network access;
6. start the worker with resource and timeout limits;
7. stream no raw output into durable lifecycle records;
8. terminate the complete worker on cancellation or timeout;
9. collect only bounded status and digest metadata;
10. destroy the worker and temporary transfer state after evidence is sealed.

The provider must return `blocked` or `launch_failed` when any required boundary fact is unknown. It must never return `enforced` merely because the container command succeeded.

## Workstream 4: independent provider probe

Add a fixed probe for the new provider. The probe must be independent of the skill source and must test:

- Node startup;
- TCP loopback denial;
- HTTP loopback denial;
- DNS denial or equivalent no-network result;
- read-only source protection;
- protected host-file denial;
- granted-input access;
- dedicated-output write access;
- descendant process network denial;
- descendant process filesystem denial;
- cancellation and complete process-tree termination.

The probe evidence should include:

```text
provider
isolation mode
image digest
runtime version and executable digest
host/build marker
launcher digest
network configuration digest
check results
exit code
bounded stdout/stderr byte counts and digests
probe timestamp and duration
```

The boundary is `enforced` only when every expected check passes. An unknown check blocks the provider.

## Workstream 5: governed lifecycle integration

Update `server/governedExecutableSkills.ts` to request a provider with all required capabilities. The lifecycle should refuse JavaScript staging when the provider lacks:

```text
supportsJavaScriptRuntime
supportsNetworkDeniedProbe
supportsReadOnlySource
supportsDedicatedWritableOutput
supportsCancellation
```

Replace the direct Windows Node launch path with the run-bundle provider call. Keep the existing output validation and file-change checks. The provider must return a structured run result rather than raw process output.

Extend evidence with:

```text
provider
isolationMode
imageDigest or vmIdentityDigest
runtimeVersion
runtimeExecutableDigest
hostCompatibilityMarker
networkConfigurationDigest
bundleDigest
```

Include all of these fields in the approval and evidence integrity checks. A change in any field invalidates testing evidence and requires fresh owner approval.

## Workstream 6: lifecycle and security tests

Port the benign `bounded-math` fixture to the new provider and add Windows tests for:

- stage reaches `TESTED` only after the real worker and probe pass;
- activation without the canonical approval verifier is blocked;
- exact owner approval activates only the tested revision;
- run returns `{ "sum": 14 }` through the validated output file;
- network evidence is denied;
- source remains unchanged;
- `output.json` is the only declared changed file;
- malformed or oversized output is rejected;
- invalid input is rejected before worker launch;
- tampered source, manifest, bundle or evidence blocks activation;
- stale provider or image identity blocks activation;
- replayed approval and run requests fail;
- cancellation terminates descendants and returns no successful output;
- rollback retains both revisions and records the provider evidence.

The current AppContainer boundary tests remain in the workflow as helper-boundary tests. The executable-skill lifecycle test must name and assert the new provider explicitly.

## Workstream 7: CI and owner migration

Update hosted Windows CI in this order:

1. build or retrieve the pinned worker image;
2. record its digest as an artifact;
3. run the provider probe;
4. run the executable-skill lifecycle test;
5. run existing ACL, network, worker and TypeScript checks;
6. publish bounded evidence and the image/runtime markers.

The hosted workflow must fail if the image cannot be built, the provider cannot be verified or any lifecycle assertion fails. The compatibility matrix remains a diagnostic workflow and must not be used as acceptance evidence.

Update the owner runbook with:

- required Windows edition and virtualization settings;
- worker image or VM marker;
- backup and stop/restart procedure;
- local fixture transfer procedure;
- exact status, stage, approval, activation and run commands;
- expected provider identity;
- expected `{ "sum": 14 }` output;
- network-denied evidence;
- cancellation, replay and rollback checks;
- reset and cleanup procedure.

Hosted CI remains separate from owner-device acceptance. Both records are required.

## Migration and rollback controls

### Data migration

No destructive database migration is required for the first provider implementation. Add nullable provider metadata fields or a versioned evidence extension. Existing revisions retain their original provider identity.

Existing Windows revisions tested under `windows-appcontainer-job` are not eligible for JavaScript activation. They must be retested under `windows-hyperv-container` or the approved VM provider. Retesting creates a new immutable revision or a new provider-bound evidence record according to the store contract. Fresh owner approval is mandatory.

### Feature activation

Keep the new provider disabled by default until the hosted probe and lifecycle test pass. Enable it through explicit deployment configuration with a fail-closed default. Do not select a fallback provider based on availability alone.

### Rollback

If the new worker fails after deployment:

- stop new Windows executable-skill staging;
- leave existing active revisions blocked unless their provider evidence remains valid;
- preserve the failed evidence and worker identity for diagnosis;
- disable the new provider through configuration;
- keep Linux execution unchanged;
- restore service availability without enabling AppContainer or Job Object-only JavaScript execution.

Rollback is a provider configuration change. It must not rewrite revision history or owner approvals.

## Exit criteria for WS2 completion

WS2 is ready for owner live testing only after all of these conditions pass:

1. The new provider runs Node out of process inside a verified Hyper-V-isolated container or approved Hyper-V VM.
2. The independent probe proves network, filesystem, descendant and cancellation boundaries.
3. The governed Windows lifecycle reaches `TESTED`, exact approval, `ACTIVE` and validated execution.
4. The evidence binds the provider, runtime, image or VM, bundle, source and approval digests.
5. Replay, tamper, stale-provider, invalid-input and permission-widening tests fail closed.
6. The full hosted Windows security workflow is green.
7. The owner-device run succeeds against the installed build.
8. The project disposition can then be reviewed separately from the overall `STAGE 3 INCOMPLETE` status.

## Recommended next implementation slice

Implement Workstream 1 first: the provider capability seam, immutable run-bundle builder and fake-provider tests. This slice is platform-independent, preserves the current fail-closed behavior and gives the Hyper-V worker a stable contract.

Immediately after that slice, run Workstream 0 on a Windows host. The hosted spike has confirmed Node startup but rejected the available Docker/HNS network modes. Therefore do not build the production container provider around those modes. Switch the target to a dedicated Hyper-V VM with a verified disabled or broker-only virtual NIC before implementing Workstream 3.

## References

The boundary choice follows Microsoft’s distinction between process-isolated and Hyper-V-isolated Windows containers. Process isolation shares the host kernel, while Hyper-V isolation runs the container in a virtual machine with its own kernel.[1] Microsoft describes hypervisor-isolated containers as the robust boundary for hostile multi-tenant workloads and does not consider process-isolated containers sufficient for that use.[2]

Windows Sandbox is hypervisor-backed and disposable. It is useful for manual owner acceptance, but its default networking must be disabled and its interactive, single-instance lifecycle is a poor fit for a concurrent background worker.[3] [4]

[1]: https://learn.microsoft.com/en-us/virtualization/windowscontainers/manage-containers/hyperv-container "Microsoft Learn: Isolation modes"
[2]: https://learn.microsoft.com/en-us/virtualization/windowscontainers/manage-containers/container-security "Microsoft Learn: Secure Windows containers"
[3]: https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/ "Microsoft Learn: Windows Sandbox"
[4]: https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file "Microsoft Learn: Use and configure Windows Sandbox"
[5]: https://learn.microsoft.com/en-us/virtualization/windowscontainers/container-networking/architecture "Microsoft Learn: Windows container networking architecture; --internal is unsupported on Windows Server 2022"

### WS2 dedicated Hyper-V VM worker (commit cd8b559) — 2026-12-17 continuation

- Added the provider-neutral structured run-bundle worker protocol (`ryze-hyperv-worker-protocol-v1`, `server/workerProtocol.ts`) with strict request/response validation, bounded limits and a bounded result file (≤32 KB).
- Added the VM-side runtime `scripts/sandbox/worker/worker.mjs` and the PowerShell Direct launcher `scripts/sandbox/ryze-hyperv-vm-worker.ps1` (ASCII + CRLF; parsed by hosted Windows CI).
- Added the fail-closed `windows-hyperv-vm` provider (`server/sandboxHypervWorkerProvider.ts`): verify-before-use of VM state, generation, secure boot, pinned image digest, pinned Node digest, reviewed worker runtime digest, non-admin account, firewall profiles and absence of network adapters. It never falls back to AppContainer, Job Objects or unrestricted Node.
- Added the independent worker boundary probe (`server/sandboxWorkerBoundaryProbe.ts`) covering 12 observation checks plus cancellation-tree termination; worker identity and probe digest are bound into revision evidence, approval/replay and stale-identity checks (`sandboxWorkerIdentityDigest`, `sandboxBundleDigest`).
- Added `server/sandboxFakeWorkerProvider.ts` (test-only; a regression test proves no production module imports it).
- Validation: full vitest 732 passed / 17 skipped (skips are Windows-only files), `tsc --noEmit` clean, `git diff --check` clean.
- Hosted-CI status: hosted `windows-2022` runners cannot create Hyper-V VMs (run 50063533366), so the probe harness reports `blocked` there by design. Real VM acceptance requires the owner device or a self-hosted nested-virtualization host: see [WS2 owner runbook](ws2-owner-runbook-hyperv-vm-worker.md).
- **WS2 is NOT closed.** The real Windows VM probe, Windows lifecycle and owner-device acceptance evidence are still outstanding.
