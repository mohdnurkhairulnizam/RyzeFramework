import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const manager = readFileSync(path.join(root, "scripts", "windows", "Manage-KoboldCpp.ps1"), "utf8").replace(/\r\n/g, "\n");
const install = readFileSync(path.join(root, "scripts", "windows", "Install-Ryze.ps1"), "utf8");
const start = readFileSync(path.join(root, "scripts", "windows", "Start-Ryze.ps1"), "utf8");
const stop = readFileSync(path.join(root, "scripts", "windows", "Stop-Ryze.ps1"), "utf8");
const update = readFileSync(path.join(root, "scripts", "windows", "Update-Ryze.ps1"), "utf8");
const packageBuilder = readFileSync(path.join(root, "scripts", "package-windows-source.py"), "utf8");
const cmd = readFileSync(path.join(root, "Manage-KoboldCpp.cmd"), "utf8");
const setupService = readFileSync(path.join(root, "server", "localAiSetup.ts"), "utf8");
const localAiControl = readFileSync(path.join(root, "server", "localAiControl.ts"), "utf8");
const localAiStore = readFileSync(path.join(root, "server", "localAiStore.ts"), "utf8");
const router = readFileSync(path.join(root, "server", "routers", "ryze.ts"), "utf8");
const dashboard = readFileSync(path.join(root, "client", "src", "components", "LocalAiControlCenter.tsx"), "utf8");

describe("Windows KoboldCpp sidecar deployment boundary", () => {
  it("keeps the runtime, models, config, and logs in user Local AppData, separate from app updates", () => {
    expect(manager).toContain("RyzeFramework\\RyzeTools\\KoboldCpp");
    for (const directory of ["runtime", "models", "config", "logs"]) expect(manager).toContain(`'${directory}'`);
    for (const appScript of [install, start, stop, update]) expect(appScript).not.toMatch(/Manage-KoboldCpp|koboldcpp\.exe|\.gguf/i);
    expect(manager).toContain("ordinaryRyzeUpdateDownloadsRuntimeOrModels = $false");
  });

  it("exposes runtime download only as an explicit action and requires official release URL plus operator SHA-256", () => {
    expect(manager).toContain("ValidateSet('Status','InstallRuntime','AddModel','SelectModel','Start','Activate','Verify','Stop','Health')");
    expect(manager).toContain("InstallRuntime requires both -RuntimeUri and an independently obtained -ExpectedSHA256");
    expect(manager).toContain("$uri.Host -ine 'github.com'");
    expect(manager).toContain("^/LostRuins/koboldcpp/releases/download/");
    expect(manager).toContain("$actualHash -ne $ExpectedSHA256.ToLowerInvariant()");
    expect(manager).toContain("This workflow does not independently attest the hash publisher");
    expect(manager).not.toMatch(/releases\/latest|latest\.download|winget|choco/i);
  });

  it("requires explicit local GGUF registration and selection; never downloads model weights", () => {
    expect(manager).toContain("AddModel requires an explicit local -ModelSource GGUF file");
    expect(manager).toContain("SelectModel requires an explicit -ModelName");
    expect(manager).toContain("[Text.Encoding]::ASCII.GetString($magic) -eq 'GGUF'");
    expect(manager).toContain("Move-Item -LiteralPath $stage -Destination $targetFull");
    expect(manager).not.toMatch(/huggingface\.co|Invoke-WebRequest[^\r\n]*(?:model|gguf)/i);
  });

  it("uses fixed loopback CPU defaults and bounded resource parameters", () => {
    expect(manager).toContain("$DefaultHost = '127.0.0.1'");
    expect(manager).toContain("$DefaultPort = 5001");
    expect(manager).toContain("$DefaultThreads = 2");
    expect(manager).toContain("$DefaultContextSize = 2048");
    expect(manager).toContain("[ValidateRange(1,4)]");
    expect(manager).toContain("[ValidateRange(512,4096)]");
    expect(manager).toContain("'--host', $DefaultHost");
    expect(manager).toContain("'--threads', \"$ThreadCount\", '--contextsize', \"$Context\"");
    expect(manager).toContain("'--contextsize', \"$Context\", '--jinja'");
    expect(manager).toContain("cpuOnly = $true");
    expect(manager).not.toMatch(/--usegpu|--gpulayers|0\.0\.0\.0|ngrok|tunnel/i);
  });

  it("treats a valid loopback API response as ready even when its model list is empty", () => {
    const healthStart = manager.indexOf("function Get-Health([int]$Port)");
    const healthEnd = manager.indexOf("function Test-ManagedProcess", healthStart);
    const health = manager.slice(healthStart, healthEnd);
    expect(health).toContain("Invoke-RestMethod -Uri $url -TimeoutSec 3");
    expect(health).toContain("apiResponse = 'valid'");
    expect(health).not.toContain("@($models).Count -gt 0");
  });

  it("checks memory and disk before activation and health-checks before persisting active state", () => {
    const activationStart = manager.indexOf("function Invoke-Activate()");
    const activationEnd = manager.indexOf("function Get-InstalledModels()");
    const activation = manager.slice(activationStart, activationEnd);
    expect(activation).toContain("Assert-ActivationResources $modelPath");
    expect(activation).toContain("Do not call");
    expect(activation).not.toContain("Invoke-VerifyModel $targetModel");
    expect(activation).not.toContain("Get-AvailableProbePort");
    expect(activation).toContain("Stop-ManagedProcess $priorState");
    expect(manager).toContain("function Get-AvailableMemoryBytes()");
    expect(manager).toContain("$requiredMemory = $modelBytes + (2GB)");
    expect(manager).toContain("Assert-FreeDisk $ModelsRoot (1GB)");
    expect(activation.indexOf("(Get-Health $DefaultPort).state -ne 'healthy'")).toBeLessThan(activation.indexOf("Write-State $state"));
    expect(activation).toContain("The prior state file was not replaced");
    expect(activation).toContain("the previous model was restored");
  });

  it("proves actual inference on a temporary loopback sidecar before any model is activated", () => {
    expect(manager).toContain("'Verify'");
    expect(manager).toContain("function Invoke-VerifyModel([string]$RequestedName)");
    expect(manager).toContain("$probePort = Get-AvailableProbePort");
    expect(manager).toContain("Test-ListenerOwnedByProcess $probePort $probeProcess.ProcessId");
    expect(manager).toContain("/v1/chat/completions");
    expect(manager).toContain("chat_template_kwargs = @{ enable_thinking = $false }");
    expect(manager).toContain("RYZE-LOCAL-INFERENCE-VERIFIED-31");
    expect(manager).toContain("compatibility remains unverified");
    expect(manager).toContain("Stop-AllManagedProcesses $runtimePath $modelPath $probePort");
    expect(manager).toMatch(/active model was not replaced/i);
  });

  it("normalizes state paths and falls back when Windows File.Replace rejects them", () => {
    expect(manager).toContain("$temporaryFull = [IO.Path]::GetFullPath($temporary)");
    expect(manager).toContain("$statePathFull = [IO.Path]::GetFullPath($StatePath)");
    expect(manager).toContain("[IO.File]::Replace($temporaryFull, $statePathFull, $null, $true)");
    expect(manager).toContain("Copy-Item -LiteralPath $temporaryFull -Destination $statePathFull -Force -ErrorAction Stop");
  });

  it("persists phase, elapsed-time, process, and live log-tail diagnostics", () => {
    expect(manager).toContain("function Write-ManagerDiagnostic");
    expect(manager).toContain("koboldcpp-$Port-diagnostics.jsonl");
    expect(manager).toContain("koboldcpp-$Port-status.json");
    for (const phase of ["launching", "process_started", "waiting_for_health", "process_exited", "healthy", "health_timeout", "verify_inference", "persisting_state", "activate_failed", "rollback_failed"]) {
      expect(manager).toContain(`'${phase}'`);
    }
    expect(manager).toContain("stdoutTail");
    expect(manager).toContain("stderrTail");
    expect(manager).toContain("elapsedSeconds");
  });

  it("reports same-model inference rejection as activation failure without a false rollback failure", () => {
    expect(localAiControl).toContain("actual inference verification did not complete successfully");
    expect(localAiControl).toContain("rollback was not needed");
    expect(localAiControl).not.toContain("The previously active matching model was not stopped after the inference probe failed.");
  });

  it("disables model reasoning in the bounded actual-inference probe", () => {
    expect(localAiControl).toContain('chat_template_kwargs: { enable_thinking: false }');
    expect(localAiControl).toContain('max_tokens: 32');
    expect(localAiControl).toContain('RYZE-LOCAL-INFERENCE-VERIFIED-31');
  });

  it("verifies process executable, model, host and port identity before stopping a sidecar", () => {
    expect(manager).toContain("function Test-ManagedProcess($Candidate");
    expect(manager).toContain("function Get-ManagedListenerProcess");
    expect(manager).toContain("Get-NetTCPConnection -LocalPort $Port -State Listen");
    expect(manager).toContain("KoboldCpp release launchers can hand the listening API to a child process");
    expect(manager).toContain("Set-Content -LiteralPath $PidPath -Value ([int]$listenerProcess.ProcessId)");
    expect(manager).toContain("$managedProcess.ProcessId");
    expect(manager).toContain("$newProcess.ProcessId");
    expect(manager).not.toContain("$newProcess.Id");
    expect(manager).not.toContain("$probeProcess.Id");
    expect(manager).toContain("function Stop-ProcessByIdentity(");
    expect(manager).toContain("if (-not (Test-ManagedProcess $current $RuntimePath $ModelPath $Port))");
    expect(manager).toContain("the new process was left untouched and the PID file was preserved");
    expect(manager).toContain("--host\\s+127\\.0\\.0\\.1");
    expect(manager).not.toMatch(/Stop-Process\s+-Id\s+\$recordedPid/);
  });

  it("keeps the KoboldCpp manager as a separately invoked Windows tool", () => {
    expect(cmd).toContain('Manage-KoboldCpp.ps1');
    expect(cmd).toContain('-File "%SCRIPT%" %*');
    expect(start).not.toContain("Manage-KoboldCpp.ps1");
    expect(stop).not.toContain("Manage-KoboldCpp.ps1");
    expect(update).not.toContain("Manage-KoboldCpp.ps1");
  });

  it("exposes runtime and public GGUF setup through authenticated dashboard procedures with explicit consent", () => {
    for (const procedure of ["localAiModelSearch", "localAiModelFiles", "localAiRuntimeRelease", "localAiInstallRuntime", "localAiDownloadModel", "localAiSetupJob"]) {
      expect(router).toContain(`${procedure}: protectedProcedure`);
    }
    expect(setupService).toContain('const HF_API = "https://huggingface.co/api"');
    expect(setupService).toContain('const GITHUB_API = "https://api.github.com/repos/LostRuins/koboldcpp"');
    expect(setupService).toContain("?blobs=true&revision=");
    expect(setupService).toContain("release.tag !== expected.tag || release.sizeBytes !== expected.sizeBytes || release.sha256 !== expected.sha256.toLowerCase()");
    expect(setupService).toContain("job.ownerId !== ownerId");
    expect(dashboard).toContain('aria-labelledby="local-ai-setup-heading"');
    expect(dashboard).toContain("Local AI setup & model downloads");
    expect(dashboard).toContain("Install official KoboldCpp");
    expect(dashboard).toContain("Download this exact public GGUF file?");
    expect(dashboard).toContain("It will NOT be selected or activated.");
    expect(setupService).not.toContain('runKoboldCppManager("Activate"');
  });

  it("keeps Verify & activate available when the active model is still unverified", () => {
    expect(dashboard).toContain('const activationBlockedByActive = isActive && !unverified;');
    expect(dashboard).toContain("activationBlockedByActive || !activationEnabled");
    expect(dashboard).toContain("an active unverified model may be reverified");
  });

  it("retains failed benchmark diagnostics without treating them as verified evidence", () => {
    expect(localAiStore).toContain('const verified = output.status === "SUCCESS";');
    expect(localAiStore).toContain('output.status, verified ? 1 : 0');
    expect(dashboard).toContain("Failure category:");
    expect(dashboard).toContain("Objective checks did not pass.");
    expect(localAiControl).toContain("reason: task.reason");
  });

  it("includes only source management files in the audited source ZIP, never runtime executables or weights", () => {
    expect(packageBuilder).toContain('"Manage-KoboldCpp.cmd"');
    expect(packageBuilder).toContain('"scripts/windows/Manage-KoboldCpp.ps1"');
    expect(packageBuilder).toContain('"docs/windows-koboldcpp-deployment.md"');
    expect(packageBuilder).toContain(String.raw`\.gguf$`);
    expect(packageBuilder).toContain("koboldcpp(?:[-_][^/]+)?\\.exe");
    expect(packageBuilder).not.toContain("vendor/koboldcpp");
  });
});
