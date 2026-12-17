# WS2 Windows out-of-process JavaScript runtime redesign proposal

The current Windows AppContainer provider cannot execute the JavaScript skill runtime. A compatibility matrix tested Node 20.20.2, 22.23.5 and 24.23.0. Each version aborted with exit `134` during native Node/V8 startup inside the zero-capability AppContainer. The Windows boundary itself passed its PowerShell-based isolation probe. The failure is therefore a runtime-boundary incompatibility, not a skill or network-probe defect.

This proposal keeps the existing governed lifecycle and replaces only the Windows JavaScript execution provider. The recommended first implementation is a **Hyper-V-isolated Windows container worker**. A full Hyper-V VM worker is the fallback when the target Windows edition, container base image or host configuration cannot provide a reliable container deployment.

## Requirements that do not change

The redesign must preserve the existing WS2 contract in `server/governedExecutableSkills.ts`, `server/governedExecutableSkillInspection.ts`, `server/governedExecutableSkillStore.ts` and `server/executableSkillApproval.ts`.

A Windows run remains eligible only when all of these checks pass:

- The owner-local source is inspected before execution.
- The manifest, source listing, content digest, permissions digest and findings digest are immutable.
- The exact tested revision is bound to fresh owner approval.
- The worker runs with no network capability.
- The worker receives bounded JSON input and returns only schema-validated JSON output.
- The source tree is read-only inside the worker.
- Only the dedicated run directory is writable.
- Process count, memory, output size and wall-clock time are bounded.
- Cancellation terminates the complete worker process tree.
- Evidence records the provider, runtime identity, image or VM identity, launcher identity, network result, file changes and output digest.
- Replay, stale approval, tamper, permission widening and provider identity changes fail closed.

The Windows AppContainer provider must remain available for helper operations that it can safely perform. It must not be reported as a JavaScript execution provider until a real Node payload passes the complete boundary probe.

## Candidate Windows execution boundaries

| Option | JavaScript compatibility | Isolation strength | Operational fit | Decision |
|---|---|---|---|---|
| Current AppContainer + Job Object | Fails with supported Node versions | Strong for tested native helpers | Simple host integration | Keep for helpers, not JavaScript execution |
| Process-isolated Windows container | Likely compatible with Node | Shares the host kernel | Simple container operations | Reject for hostile executable skills |
| Hyper-V-isolated Windows container | Compatible Node environment with a separate kernel | Strong hardware-backed boundary | Good service fit; image and host-version management required | Recommended first target |
| Windows Sandbox | Compatible full Windows environment | Hypervisor-backed and disposable | Good manual acceptance; one active instance and desktop-oriented lifecycle | Use for owner/manual fallback, not the primary worker |
| Dedicated Hyper-V VM worker | Compatible Node environment with maximum control | Strongest operational separation | Highest startup, memory and maintenance cost | Fallback when containers are unavailable |
| Node outside AppContainer with Job Object only | Compatible Node environment | Insufficient against hostile code | Easy to implement | Reject |
| WSL2 or a Linux VM | Compatible Node/Linux runtime | Strong if the VM boundary is independently verified | Changes the Windows execution target and owner prerequisites | Consider only as an explicit Linux-worker mode |

Microsoft documents two Windows container isolation modes. Process isolation shares the host kernel. Hyper-V isolation runs each container inside a highly optimized virtual machine with its own kernel.[1] Microsoft states that process-isolated containers do not provide a robust security boundary for hostile multi-tenant workloads, while hypervisor-isolated containers do.[2]

Windows Sandbox is a disposable, hypervisor-based environment. It starts from a clean Windows image and deletes state when it closes.[3] Networking is enabled by default and must be disabled through the Sandbox configuration. That setting must be explicit in any Ryze configuration.[4]

## Recommended architecture: Hyper-V-isolated container worker

### Control plane

The existing Ryze process remains the control plane. It performs inspection, staging, approval verification, activation, run journaling and rollback. It never loads untrusted skill code into its own Node process.

The control plane starts a short-lived worker through a Windows container manager or a narrowly scoped local worker service. It passes a run bundle containing:

```text
run-bundle/
  manifest.json
  source/                 read-only
  input.json              read-only
  approval-binding.json   read-only metadata
  run-request.json        read-only metadata
```

The bundle is created only after the active revision and approval binding have been revalidated. The control plane records the bundle digest before launch.

### Worker boundary

The worker runs in a Hyper-V-isolated Windows container. The image is pinned by digest and contains the exact Node runtime version used by the skill contract. The worker image contains no package manager, compiler, shell toolchain or network client beyond what the runtime requires.

The container is started with:

- Hyper-V isolation explicitly selected.
- No external network attachment.
- No host directory mounts except the run bundle and dedicated output directory.
- Read-only source and input paths.
- A writable output directory with a narrow ACL.
- A low-privilege container user.
- A process, memory, output and wall-clock limit.
- A kill-on-close or equivalent container termination policy.

The worker entrypoint loads the approved entrypoint from the read-only source directory, reads `input.json`, writes only the declared output file, validates the output schema and exits. It does not interpret arbitrary command strings from the manifest.

### Result channel

The preferred result channel is a bounded result file written to the dedicated output directory. The control plane reads the file after the worker exits, verifies its size and regular-file status, parses JSON, validates the approved schema and computes the output digest.

The channel must not persist raw stdout or stderr. The worker may write bounded diagnostic digests to an internal log, but the lifecycle evidence stores only status, exit code, byte counts, digests and a clipped reason.

A failed, timed-out or cancelled worker produces no accepted output. The control plane removes the temporary bundle after evidence is sealed.

### Provider identity

Add a provider identifier such as:

```text
windows-hyperv-container
```

The provider evidence must include:

```text
provider
container isolation mode
container image digest
Node runtime version and executable digest
Windows host/build compatibility marker
launcher or container-manager digest
network configuration digest
source bundle digest
run result summary
file-change summary
```

A change in image digest, runtime digest, launcher digest, network configuration or host compatibility must invalidate existing Windows test evidence and require retesting plus fresh approval.

## Alternative: dedicated Hyper-V VM worker

A dedicated VM worker is the fallback when Hyper-V-isolated containers cannot run on the owner’s Windows edition or the production host. The VM contains the pinned Node runtime and a small worker service. The control plane communicates with the VM through a narrow host-to-guest channel.

The VM should be reset from a known snapshot or disposable base image for each isolated run. The worker must not receive the host user profile, arbitrary host drives, interactive desktop access or unrestricted network access. Input and output transfer must use a one-time run directory or an authenticated broker channel.

This option is easier to reason about than a custom AppContainer launcher, but it costs more memory and has slower startup. It is suitable for low-concurrency owner installations and for the strongest Windows acceptance path.

## Alternative: Windows Sandbox worker

Windows Sandbox is useful for a manual owner acceptance mode because it supplies a clean, disposable Windows environment. A generated `.wsb` configuration should disable networking and map only the reviewed fixture directory as read-only. The control plane should transfer the bounded result through a dedicated mapped output directory or an explicit brokered channel.

Windows Sandbox has two limitations for the primary production worker. Microsoft documents that it is disposable and currently allows only one active instance. Its lifecycle is also oriented toward an interactive Windows desktop rather than a headless service. It is therefore a good owner-device fallback and compatibility harness, but not the first choice for concurrent background Telegram execution.

## Options to reject

### Process-isolated Windows containers

Process-isolated containers can run Node more flexibly, but they share the host kernel. That is not sufficient for hostile or owner-supplied executable skills. They may be used for development diagnostics only. They must not produce `verified` WS2 evidence.

### Job Object plus restricted token

A Job Object provides process-tree termination and resource limits. A restricted token can reduce privileges. Neither mechanism supplies the independent kernel boundary required for hostile JavaScript. This option would make Node start while weakening the security contract, so it is rejected.

### Broad AppContainer capabilities

Adding broad filesystem or profile capabilities to make Node start would invalidate the least-privilege design. It would also make the current probe evidence misleading. No broad capability should be added as a compatibility workaround.

## Implementation stages

### Stage A: provider seam

Refactor the provider interface so the lifecycle can select a Windows JavaScript provider without changing approval or evidence semantics. Keep `windows-appcontainer-job` as a helper provider. Add `windows-hyperv-container` as a separate provider identity.

Add explicit provider capabilities:

```text
supportsJavaScriptRuntime
supportsNetworkDeniedProbe
supportsReadOnlySource
supportsDedicatedWritableOutput
supportsCancellation
```

A provider that does not support JavaScript runtime execution cannot satisfy WS2 staging.

### Stage B: minimal worker image and launcher

Create a pinned Windows worker image with the selected Node runtime and a minimal worker entrypoint. Build the image from a reproducible definition. Record the image digest and Node executable digest in CI artifacts.

Implement a launcher that accepts only a structured run request. It must reject URLs, package installation, arbitrary shell commands, undeclared mounts, network configuration, unbounded timeouts and unbounded output.

### Stage C: provider probe

Add a Windows Hyper-V provider probe that runs a minimal Node payload and then a fixed probe with these checks:

- Node starts and exits successfully.
- TCP loopback is denied.
- HTTP loopback is denied.
- DNS resolution is denied or otherwise unavailable to the worker.
- Read-only source cannot be modified.
- Protected host files cannot be read.
- The granted input can be read.
- The dedicated output directory can be written.
- A descendant process inherits the boundary.
- Cancellation removes the complete worker tree.

The provider must report `blocked` when any check is unknown.

### Stage D: executable-skill lifecycle

Port the existing Windows lifecycle test to the new provider. The benign `bounded-math` fixture must reach `TESTED`, require exact owner approval, activate, run with `{ "value": 7 }`, return `{ "sum": 14 }`, record network denial, record `output.json`, reject replay and preserve rollback history.

Run the full Windows specialist workflow. Hosted CI remains provider evidence. It does not close owner-device acceptance.

### Stage E: owner acceptance

Update the owner runbook with the selected worker mode, required Windows edition/features, image or VM marker, reset procedure and evidence fields. Repeat the private owner approval flow against the installed build. Record the owner-device build marker separately from the hosted CI commit.

## Acceptance criteria for the redesign

The redesign is ready for another WS2 acceptance attempt only when all criteria pass:

1. Node 20, 22 or the pinned production runtime starts inside the new boundary.
2. The boundary probe reports an enforced `windows-hyperv-container` or approved VM provider.
3. The probe proves network denial, filesystem isolation, descendant coverage and cancellation.
4. The worker runs the benign fixture without loading it into the control-plane Node process.
5. Evidence binds the provider, runtime, image or VM, source, manifest, permissions and findings digests.
6. Activation still requires a fresh exact owner approval.
7. Tamper, replay, permission widening, stale approval and provider-identity changes fail closed.
8. Hosted Windows CI passes the full lifecycle and security workflow.
9. The owner-device run passes with the installed build.
10. The project disposition remains `STAGE 3 INCOMPLETE` until independent Stage 3 gates are closed.

## Recommendation

Implement the Hyper-V-isolated Windows container provider first. It gives the existing service a headless out-of-process Node environment while preserving a hardware-backed kernel boundary. Keep Windows Sandbox as a manual owner acceptance and fallback compatibility mode. Use a dedicated Hyper-V VM worker when container availability, image compatibility or owner Windows edition constraints make the container provider unreliable.

Do not modify the current AppContainer to grant broader capabilities, and do not replace it with Job Object-only execution. Both choices would make Node start at the cost of weakening the security contract that WS2 is intended to verify.

## References

[1]: https://learn.microsoft.com/en-us/virtualization/windowscontainers/manage-containers/hyperv-container "Microsoft Learn: Isolation modes"
[2]: https://learn.microsoft.com/en-us/virtualization/windowscontainers/manage-containers/container-security "Microsoft Learn: Secure Windows containers"
[3]: https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/ "Microsoft Learn: Windows Sandbox"
[4]: https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file "Microsoft Learn: Use and configure Windows Sandbox"
