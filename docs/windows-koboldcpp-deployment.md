# Windows KoboldCpp sidecar management

KoboldCpp is an optional, separately managed local inference sidecar. Ryze remains authoritative for planning, tool permissions, provider routing, governance, and final responses; KoboldCpp does not replace FreeLLMAPI or bypass OpenCode governance. The sidecar's persistent user data is stored outside the Ryze application directory at `%LOCALAPPDATA%\RyzeFramework\RyzeTools\KoboldCpp\`:

```text
runtime/   versioned KoboldCpp executables
models/    explicitly registered GGUF model files
config/    sidecar state and PID
logs/      sidecar stdout and stderr
```

Ryze install, start, stop, and update do not silently download or activate KoboldCpp/model assets. Ryze source packages contain the manager and dashboard code, not KoboldCpp executables or GGUF weights. The dashboard is the normal, authenticated setup route; it avoids manually entering download URLs, hashes, model paths, or environment variables. Runtime installation and every model download still require a separate explicit owner confirmation.

## Recommended: setup from Ryze's authenticated dashboard

This flow is available in the local Windows build. Sign in to Ryze, choose **Local AI** in the dashboard navigation, then use **Local AI setup & model downloads**.

1. **Review and install the runtime.** Choose **Check official runtime**. The panel displays the current official `LostRuins/koboldcpp` release, exact `koboldcpp-nocuda.exe` asset, size, SHA-256 digest, and GitHub release page. Review the release and select **Install runtime**; confirm the exact release shown. Ryze rechecks that the release tag, size, and digest are unchanged, checks disk space, and asks the existing Windows manager to download and verify the CPU-only runtime. This step does not download, select, or activate a model. It works only on Windows; if official metadata has no published asset digest, Ryze refuses the installation.
2. **Find a public GGUF model.** Search from the dashboard and select **Inspect GGUF files** for a repository. Ryze shows the license metadata (when supplied), immutable repository revision, eligible `.gguf` files, sizes, and trusted SHA-256 values. Private/gated repositories and files lacking bounded size or trusted digest metadata are not offered. Review the repository and its license: community model content is not malware-scanned or behavior-certified by Ryze.
3. **Download only the file you approve.** Select **Download** beside a specific file and confirm its repository, filename, revision, license, size, and digest. Ryze checks available storage plus a 1 GiB reserve, downloads only from approved HTTPS Hugging Face domains, streams to a private staging file, checks byte count/SHA-256/GGUF magic, then atomically places and registers the verified file in the managed model directory. The dashboard shows byte-level progress for model downloads and status/phase for runtime installation. Failed staged downloads are removed. No model is implicitly selected or activated.
4. **Verify and activate separately, if wanted.** Review the registered model in **Managed models & benchmark history**. The **Verify & activate** action requires its own confirmation and uses the manager's bounded resource and temporary loopback inference checks before it changes the active sidecar. Download/registration by itself never starts inference.

Setup jobs are authenticated and owner-scoped. The local runtime and models remain under the current Windows user's Local AppData and are preserved separately from ordinary Ryze source updates. No separate manual KoboldCpp configuration is required for this dashboard flow, although the local Windows Ryze installation and authenticated dashboard must already be running.

## Runtime and resource boundaries

The manager binds only to `127.0.0.1:5001`, uses CPU-only execution (no GPU-offload flags), 2 CPU threads, and a 2,048-token context. Operator overrides are limited to 1–4 threads and context 512–4,096. The host and port are fixed; the manager accepts no arbitrary command line. It checks available physical memory and a disk safety margin before activation. Its initial memory estimate requires the GGUF file size plus 2 GiB of currently available memory; this is a conservative preflight, not a guarantee that a model will fit.

The manager checks executable identity, model identity, host, and port before stopping a process. `Verify` starts a temporary instance on `127.0.0.1:5002`, verifies that the expected managed process owns the listener, sends a bounded exact-code inference request, rechecks model/runtime hashes, and stops the temporary instance. It emits compatibility evidence only after those checks. `Activate` repeats this preflight before touching the active process. For a replacement while a model is running, it also probes candidate health on port 5002; if ready, the old process is stopped and the selected model is started on port 5001. If replacement fails, the previously saved state is retained and the previous model is restarted when possible. Do not run separate KoboldCpp instances manually on these ports.

Only GGUF files with the expected `GGUF` magic are accepted by the local model-registration helper. This is a format check, not a malware scan or compatibility/quality certification. Treat model files as untrusted and obtain them from sources you trust. No model is automatically downloaded.

## Standalone manager fallback

The authenticated dashboard is preferred because it obtains official release metadata and checks the GitHub-published asset digest. The standalone PowerShell utility remains available for manual recovery or maintenance. Unlike the dashboard, its runtime workflow requires an operator-supplied hash obtained independently; this manual step does not authenticate whoever supplied the hash, and calculating a hash from the same untrusted download only detects later byte changes.

Run from a normal PowerShell prompt; administrator elevation is not required unless a specific file-permission repair requires it. Supply only an official direct release asset URL and independently verified 64-digit SHA-256:

```powershell
.\Manage-KoboldCpp.cmd -Action InstallRuntime -RuntimeUri 'https://github.com/LostRuins/koboldcpp/releases/download/<release>/<official-windows-executable>.exe' -ExpectedSHA256 '<64-hex-sha256>'
```

To register a local model file without using the dashboard, copy the file to local storage and explicitly import it:

```powershell
.\Manage-KoboldCpp.cmd -Action AddModel -ModelSource 'C:\Models\candidate.gguf' -ModelName 'candidate'
```

Explicitly verify actual inference before activation. Verification starts a temporary managed process on port 5002 and leaves the active model unchanged:

```powershell
.\Manage-KoboldCpp.cmd -Action Verify -ModelName 'candidate'
```

Activate only after verification succeeds. `Activate` performs its own fresh temporary preflight before starting or replacing the model on port 5001:

```powershell
.\Manage-KoboldCpp.cmd -Action Activate -ModelName 'candidate'
```

Inspect, health-check, and explicitly stop the managed runtime as needed:

```powershell
.\Manage-KoboldCpp.cmd -Action Status
.\Manage-KoboldCpp.cmd -Action Health
.\Manage-KoboldCpp.cmd -Action Stop
```

Through Ryze, activation is an owner-confirmed action and the backend also sends an actual inference probe to the active managed model before reporting success. `Status` lists registered local models and hashes; no benchmark scores or model recommendations are fabricated. Registration alone is not compatibility verification.

## Validation boundary

Repository checks and static PowerShell tests do not prove Windows PowerShell 5.1 execution, runtime startup, model loading, Windows ACL behavior, temporary port-5002 inference, or performance on the target i5-7200U / 12 GB laptop. Those require owner-run acceptance on the intended Windows device with the runtime/model explicitly acquired. No Windows executable or model is included in the source package.
