# Windows KoboldCpp sidecar management

KoboldCpp is an optional, separately managed local sidecar. Its persistent user data is stored outside the Ryze application directory at `%LOCALAPPDATA%\RyzeFramework\RyzeTools\KoboldCpp\`:

```text
runtime/   versioned KoboldCpp executables
models/    explicitly registered GGUF model files
config/    sidecar state and PID
logs/      sidecar stdout and stderr
```

Ryze install, start, stop, and update do not install, download, activate, or automatically start KoboldCpp or model weights. Updating Ryze copies application source only; runtime/model data stays under the current Windows user's Local AppData. The standard source package contains manager scripts and documentation only, not KoboldCpp executables or GGUF weights.

## Defaults and safety boundaries

The manager binds only to `127.0.0.1:5001`, with CPU-only execution (no GPU-offload flags), 2 CPU threads, and a 2,048-token context. Operator overrides are limited to 1-4 threads and context 512-4,096. The port and host are fixed; the manager accepts no arbitrary command line. It checks available physical memory and a disk safety margin before activation. Its initial memory estimate requires the GGUF file size plus 2 GiB of currently available memory; this is a conservative preflight, not a guarantee that a model will fit.

The manager checks executable identity, model identity, host, and port before stopping a process. `Verify` checks resources and starts a temporary instance on `127.0.0.1:5002`, verifies that the expected managed process owns the listener, sends a bounded exact-code inference request, rechecks model/runtime hashes, and stops the temporary instance. It emits compatibility evidence only after those checks. `Activate` repeats this preflight before touching the active process. For a replacement while a model is running, it also probes candidate health on port 5002; if ready, the old process is stopped and the selected model is started on port 5001. If replacement fails, the previously saved state is retained and the previous model is restarted when possible. Do not run separate KoboldCpp instances manually on these ports.

Only GGUF files with the expected `GGUF` magic are accepted by the local model-registration helper. This is a format check, not a malware scan or a compatibility/quality certification. Treat model files as untrusted and obtain them from sources you trust. Models are never downloaded by this manager.

## Explicit operator workflow

Run commands from an elevated PowerShell prompt only if a specific file permission problem requires it; normal operation is per-user and does not require administrator rights.

1. Review the official KoboldCpp release page at `https://github.com/LostRuins/koboldcpp/releases` and select a Windows executable asset from that repository's Releases. The script accepts only an HTTPS direct asset URL under `github.com/LostRuins/koboldcpp/releases/download/` with a KoboldCpp `.exe` asset name.
2. Obtain the expected SHA-256 independently from a trusted source. The current deployment does **not** pin a changing release and does not have a checked-in audited release manifest. The operator-supplied hash is mandatory. The manager compares the downloaded bytes to that value, but cannot authenticate the publisher of the hash or verify an upstream release signature; a hash calculated from the same untrusted download only detects later byte changes, not source authenticity.
3. Install only when explicitly requested, replacing placeholders with an actual official release URL and independently obtained 64-digit hash:

   ```powershell
   .\Manage-KoboldCpp.cmd -Action InstallRuntime -RuntimeUri 'https://github.com/LostRuins/koboldcpp/releases/download/<release>/<official-windows-executable>.exe' -ExpectedSHA256 '<64-hex-sha256>'
   ```

4. Place a model file on local storage yourself, then explicitly register it. The helper copies it to the managed models folder, checks disk space, checks the GGUF signature, and compares source/staged hashes. It does not contact a model host:

   ```powershell
   .\Manage-KoboldCpp.cmd -Action AddModel -ModelSource 'C:\Models\candidate.gguf' -ModelName 'candidate'
   ```

5. Explicitly verify actual inference before activation. The command starts a temporary managed process on port 5002 and leaves the active model unchanged:

   ```powershell
   .\Manage-KoboldCpp.cmd -Action Verify -ModelName 'candidate'
   ```

6. Activate only after verification succeeds. `Activate` performs its own fresh temporary preflight before starting or replacing the model on port 5001:

   ```powershell
   .\Manage-KoboldCpp.cmd -Action Activate -ModelName 'candidate'
   ```

7. Inspect, health-check, and explicitly stop the managed runtime as needed:

   ```powershell
   .\Manage-KoboldCpp.cmd -Action Status
   .\Manage-KoboldCpp.cmd -Action Health
   .\Manage-KoboldCpp.cmd -Action Stop
   ```

`Verify` and `Activate -ModelName <name>` operate only on an explicitly registered model. Through Ryze, activation is an owner-confirmed action and the backend also sends an actual inference probe to the active managed model before reporting success. `Status` lists registered local models and hashes; no benchmark scores or model recommendations are produced by this Windows deployment manager. Registration alone is not compatibility verification.

## Validation status

The implementation includes a bounded manager bridge: `Verify` is limited to 150 seconds and `Activate` to 360 seconds. In the current Linux sandbox, the PowerShell runtime (`pwsh`) is unavailable. Static Vitest deployment-boundary checks and TypeScript tests have **PASSED**, but Windows PowerShell 5.1 syntax/runtime acceptance, KoboldCpp release behavior, real API readiness, actual model loading, Windows ACL behavior, temporary port-5002 inference, and performance on the target i5-7200U / 12 GB laptop are **NOT TESTED**. Windows execution is therefore **BLOCKED** in this environment and requires the target Windows device plus a separately acquired runtime and model. No Windows executable or model is included in the source package.
