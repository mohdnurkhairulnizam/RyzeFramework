# WS2 owner runbook: dedicated Hyper-V VM worker (Windows executable skills)

Status of this document: operational instructions for the owner. Following it produces evidence; it does not by itself close Stage 3. Hosted GitHub `windows-2022` runners cannot create Hyper-V VMs (diagnostic run 50063533366: `VirtualizationFirmwareEnabled=false`, `vmCreationAllowed=false`), so the real Windows gate can only be executed on the owner device or a self-hosted Windows host with nested virtualization.

## Why a dedicated VM

AppContainer is not approved for governed JavaScript: Node aborts inside an AppContainer token (exit 134, documented). Docker/HNS container network modes were rejected because `--network=none` with Hyper-V isolation still allowed HTTP. The approved target is a dedicated generation-2 Hyper-V VM with no network adapters. The VM worker runs `scripts/sandbox/worker/worker.mjs` through PowerShell Direct; the host never falls back to AppContainer, Job Objects or unrestricted Node.

## 1. Host prerequisites

- Windows 10/11 Pro/Enterprise, Hyper-V feature enabled, `vmms` running.
- The dedicated VM must be:
  - generation 2 with Microsoft secure boot enabled;
  - **no network adapters attached to any switch** (the provider blocks any adapter whose `SwitchName` is non-empty);
  - integrated services / PowerShell Direct working for a **non-admin** worker account;
  - containing Node at `C:\node\node.exe` (pin its SHA-256) and the reviewed worker runtime at `C:\ryze-runtime\worker.mjs`;
  - `C:\ryze-probe\outside.txt` may exist for the outside-file probe target (created by you; never inside the transfer dir).
- All Hyper-V firewall profiles enabled on the host.

## 2. Prepare the pinned image and digests

1. Build the VM, install Node, copy `scripts/sandbox/worker/worker.mjs` to `C:\ryze-runtime\worker.mjs` in the guest, shut it down.
2. Record the VM disk image digest and pin it:
   ```powershell
   (Get-FileHash -Algorithm SHA256 -Path 'C:\Hyper-V\Virtual Hard Disks\ryze-worker.vhdx').Hash.ToLower()
   ```
3. Record the guest Node digest and the worker runtime digest:
   ```powershell
   Invoke-Command -VMName ryze-worker -Credential $cred { (Get-FileHash -Algorithm SHA256 C:\node\node.exe).Hash.ToLower() }
   (Get-FileHash -Algorithm SHA256 scripts\sandbox\worker\worker.mjs).Hash.ToLower()
   ```
   The runtime digest must match `server/workerRuntimeDigestLocal()`; the provider blocks an unreviewed digest.
4. Store the worker credential as a DPAPI-protected file (owner account only):
   ```powershell
   ConvertFrom-SecureString (Read-Host -AsSecureString) | Set-Content -NoNewline C:\Ryze\secrets\worker.cred
   'ryze-worker-account' | Set-Content -NoNewline C:\Ryze\secrets\worker.account
   ```

## 3. Environment (host process running Ryze)

```powershell
$env:RYZE_HYPERV_WORKER_ENABLED = '1'
$env:RYZE_HYPERV_WORKER_VM_NAME = 'ryze-worker'
$env:RYZE_HYPERV_WORKER_CREDENTIAL_FILE = 'C:\Ryze\secrets\worker.cred'
$env:RYZE_HYPERV_WORKER_IMAGE_DIGEST = '<sha256 of the pinned vhdx>'
$env:RYZE_HYPERV_WORKER_ACCOUNT = 'ryze-worker-account'
$env:RYZE_HYPERV_WORKER_PROBE_HOST = '<IPv4 of the worker switch gateway; not 127.0.0.1 or 0.0.0.0>'
$env:RYZE_HYPERV_WORKER_RUNTIME_DIGEST = '<sha256 of C:\node\node.exe>'   # optional pin
$env:RYZE_HYPERV_WORKER_SCRIPT = 'C:\Ryze\scripts\sandbox\ryze-hyperv-vm-worker.ps1'
```

Note: the VM has no NIC, so the probe host address must be reachable from the guest only through the host switch gateway that the provider verifies; if your setup cannot provide it, the provider stays blocked and that is the correct fail-closed result. Do not enable a switch adapter on the VM to make it pass.

## 4. Independent probe

```powershell
pnpm exec tsx scripts/sandbox/windows-hyperv-vm-probe.ts
```

Expected `enforced` result: all 12 observation checks plus cancellation checks pass, source unchanged, guest transfer cleaned. Anything else leaves `windows-hyperv-vm` unavailable and the AppContainer path unchanged.

## 5. Lifecycle acceptance

```powershell
pnpm exec vitest run server/governedExecutableSkills.hypervVm.windows.test.ts
pnpm exec vitest run server/workerProtocol.test.ts server/sandboxLauncherScript.test.ts server/governedExecutableSkills.worker.test.ts
pnpm exec tsc --noEmit
```

A skipped owner test (`enabled` false) is NOT evidence. Attach the probe report (`windows-hyperv-vm-probe.json`), the vitest output and the revision `evidence.json` `worker` blocks to the owner acceptance record.

## 6. What this does not close

Even after a PASS on the owner device, WS4/WS5/WS6/WS7 gates listed in `docs/stage-3-continuation-ledger.md` still need their own evidence. Do not mark Stage 3 complete on the strength of this runbook alone.
