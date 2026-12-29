import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const manager = readFileSync(path.join(root, "scripts", "windows", "Manage-KoboldCpp.ps1"), "utf8").replace(/\r\n/g, "\n");
const localAiControl = readFileSync(path.join(root, "server", "localAiControl.ts"), "utf8");

function section(source: string, start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
}

describe("KoboldCpp multi-model activation integration contracts", () => {
  const activation = section(manager, "function Invoke-Activate()", "function Get-InstalledModels()");
  const orchestration = section(localAiControl, "export async function activateLocalAiModel", "export async function runLocalAiBenchmarkForModel");
  const inferenceProbe = section(localAiControl, "async function proveActualInference", "function fixedWindowsModelsDirectory");

  it("replaces a different healthy model once, then restores it after inference verification failure", () => {
    expect(activation).toContain("Stop-ManagedProcess $priorState");
    expect(activation).toContain("$oldStopped = $true");
    expect(activation).toContain("Start-Instance $runtimePath $modelPath $DefaultPort");
    expect(activation).toContain("if ($oldStopped -and $priorRuntimePath -and $priorModelPath)");
    expect(activation).toContain("Start-Instance $priorRuntimePath $priorModelPath $DefaultPort");
    expect(activation).toContain("'rollback_starting'");
    expect(activation).toContain("'rollback_succeeded'");
    expect(activation).toContain("The requested model activation failed; the previous model was restored");
  });

  it("keeps a healthy same-model process in place while the server performs actual inference verification", () => {
    expect(activation).toContain("$priorProcess -and [String]::Equals([string]$priorState.activeModel, $targetModel");
    expect(activation).toContain("KoboldCpp already serves $targetModel");
    expect(orchestration).toContain("await proveActualInference(name)");
    expect(orchestration).toContain("The previously active matching model was left running; rollback was not needed.");
    const sameModelRollback = section(orchestration, "if (previous.activeModel.toLowerCase() === name.toLowerCase())", "} else {");
    expect(sameModelRollback).not.toContain('await runKoboldCppManager("Activate", previous.activeModel);');
  });

  it("stops an unverified replacement when no prior healthy model exists", () => {
    expect(activation).toContain("if ($oldStopped -and $priorRuntimePath -and $priorModelPath)");
    expect(activation).toContain("Stop-ProcessByIdentity ([int]$currentTarget.ProcessId) $runtimePath $modelPath $DefaultPort -ClearPid");
    expect(orchestration).toContain('await runKoboldCppManager("Stop");');
    expect(orchestration).toContain("The unverified model was stopped after inference verification failed.");
  });

  it("does not mark a model compatible until the actual inference probe and identity recheck finish", () => {
    expect(inferenceProbe).toContain("signal: AbortSignal.timeout(20_000)");
    expect(inferenceProbe).toContain('new URL("chat/completions"');
    expect(inferenceProbe).toContain("RYZE-LOCAL-INFERENCE-VERIFIED-31");
    expect(orchestration).toContain("const confirmed = await requireManagedModelIdentity(model);");
    expect(orchestration).toContain("await store.recordCompatibilityAfterInference");
    expect(orchestration.indexOf("await proveActualInference(name)")).toBeLessThan(orchestration.indexOf("await store.recordCompatibilityAfterInference"));
  });

  it("keeps rollback decisions tied to the pre-activation model rather than the requested model", () => {
    expect(orchestration).toContain("const previous = (await readManagerStatus()).status;");
    expect(orchestration).toContain("previous.activeModel.toLowerCase() === name.toLowerCase()");
    expect(orchestration).toContain('await runKoboldCppManager("Activate", previous.activeModel);');
    expect(orchestration).toContain("The previously active model was reactivated after inference verification failed.");
  });
});
