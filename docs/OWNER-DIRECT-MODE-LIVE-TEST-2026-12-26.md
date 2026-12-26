# Ryze live test guide — Owner Direct Mode, automations, sub-agents

Date: 26 December 2026
Branch: `feature/stage3-koboldcpp-hybrid`
Package revision: `6bc06902b43dd7c5d5e853e6f1170446e22c35f8` (`6bc0690`)
Package: `RyzeFramework-Windows-x64-UpdatePackage-6bc0690.zip` (790 files)
SHA-256: `f8a63e6f375c487a9aba19e965c07febc57b03d51e13fb5252a7e1c595bf11b8`

This is an **existing-install source-update package**. It contains application source, scripts and migrations; it does not contain Node, OpenCode, FreeLLMAPI or model weights, and it does not touch your data. Run each step in order. If a step fails, stop and paste the output back; do not continue.

Evidence levels used below: **sandbox-tested** = covered by automated tests in the Linux sandbox against a temporary SQLite database; **needs owner Windows test** = this guide is the first real Windows run.

---

## Step 1 — Verify, extract and update (PowerShell)

Save the ZIP to your Downloads folder, then paste this whole block into PowerShell:

```powershell
$zip = Join-Path $env:USERPROFILE 'Downloads\RyzeFramework-Windows-x64-UpdatePackage-6bc0690.zip'
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
"Downloaded SHA256: $hash"
if ($hash -ne 'f8a63e6f375c487a9aba19e965c07febc57b03d51e13fb5252a7e1c595bf11b8') { throw 'SHA-256 mismatch. Re-download the ZIP; do not edit or re-zip it.' }
$dest = Join-Path $env:TEMP 'RyzeUpdate-6bc0690'
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
Expand-Archive -LiteralPath $zip -DestinationPath $dest
Get-Content (Join-Path $dest 'RyzeFramework\ryze-source-revision.txt')
```

**PASS** when the SHA-256 line equals the hash above and the last line is `6bc06902b43dd7c5d5e853e6f1170446e22c35f8`.

Then run the updater from the extracted folder (double-click or paste):

```powershell
& (Join-Path $env:TEMP 'RyzeUpdate-6bc0690\RyzeFramework\Update-Ryze.cmd')
```

**PASS** when the updater finishes with exit code 0 and reports the installed revision as `6bc0690`. **FAIL** output includes `unexpected SHA-256` (you re-zipped or edited files — extract the original ZIP again) or any PowerShell error.

## Step 2 — Start Ryze and check health (PowerShell)

```powershell
& (Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework\Start-Ryze.cmd')
Start-Sleep -Seconds 15
(Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:3777/').StatusCode
Get-Content (Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework\ryze-source-revision.txt')
```

**PASS**: status code `200` and revision `6bc06902b43dd7c5d5e853e6f1170446e22c35f8`. Open `http://127.0.0.1:3777/` in the browser and log in with your owner password.

## Provider prerequisite — complete before rerunning Steps 3–7

Steps 3–7 are dashboard-chat tests, so they require a working planning model in addition to the Ryze server and OpenCode bridge. In **Settings**, check the selected FreeLLMAPI profile and its models/health status, then send one ordinary short chat message. The status endpoint alone is not sufficient: a provider can report a catalog while rejecting completions because of quota, rate limit, invalid model selection, or an upstream outage.

**PASS**: the provider is configured and an ordinary chat receives a model reply. **FAIL/remediation**: if the activity entry says `OpenCode reported a provider/model rate limit` or `OpenCode reported a model/provider error`, do not interpret that as a direct-mode failure and do not repeatedly replay automation or sub-agent prompts. Wait for the provider quota window, repair the selected FreeLLMAPI profile/model, or select a reachable local provider supported by this installation, restart Ryze, and verify one ordinary chat reply first. The exact provider error, provider key, and private response body must not be pasted.

For a provider-only failure, an owner may use this non-secret loopback check from PowerShell (it prints status and response headers, not the response body):

```powershell
$base = 'http://127.0.0.1:31415/v1'
$key = (Get-Content (Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework\.env') | Where-Object { $_ -match '^RYZE_FREELLMAPI_API_KEY=' } | Select-Object -Last 1)
if ($key -match '^RYZE_FREELLMAPI_API_KEY="(.*)"$') { $token = $Matches[1] } else { $token = '' }
if ([string]::IsNullOrWhiteSpace($token)) { throw 'FreeLLMAPI key is not configured; use Settings to configure the selected provider.' }
$r = Invoke-WebRequest -UseBasicParsing -Uri "$base/models" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 10
"Provider models status: $($r.StatusCode)"
"Provider remaining quota header: $($r.Headers['X-RateLimit-Remaining'])"
```

This check is only a prerequisite. A `200` response does not prove a chat completion works; send the short ordinary chat and wait for a real answer before continuing.

## Step 3 — T2 Owner Direct Mode is ON (dashboard + prompt)

Open **Settings** in the dashboard. A banner appears at the top of the local settings panels:

**PASS**: banner reads `Owner Direct Mode: ON`, `policy owner-direct-v1`, `source environment` or `source default`.

Then, in the dashboard chat, paste:

```text
What can you do now? Use ryze_inspect_capabilities and tell me the status of owner.direct_mode, owner.automations and owner.subagents.
```

**PASS**: the answer names `owner.direct_mode` as enabled, and `owner.automations` and `owner.subagents` as enabled/registered. (This answer comes from the runtime capability inventory, not model memory.)

## Step 4 — T3 single approval: an L2 tool runs in one call (chat prompt)

Paste in the dashboard chat:

```text
Use ryze_simulate_controlled_script with scriptName owner-direct-test.ps1, scriptText "Write-Output hello-from-owner-direct-mode", dryRun true. Run it now and show me the tool result.
```

**PASS**:
- The tool returns a completed simulation: `simulated: true`, `exitCode: 0`, stdout contains `No process was started.`
- Ryze does **not** stop and ask for a confirmation, and no new row appears in the dashboard's pending approvals list.
- The task activity log contains a decision entry with `"decision":"owner_direct_mode"`.

**FAIL**: Ryze replies that owner confirmation is required, or a 409/confirmation request appears. That means direct mode is off — check that `.env` in `%LOCALAPPDATA%\Programs\RyzeFramework` does not contain `RYZE_OWNER_DIRECT_MODE=0`. If the activity instead says `OpenCode reported a provider/model rate limit` or `OpenCode reported a model/provider error`, the tool was not reached; complete the provider prerequisite above and rerun this prompt once.

## Step 5 — T4 automation loop (chat prompt)

Paste:

```text
Create a recurring automation named "Direct mode heartbeat" that runs every 2 minutes with this instruction: "List my Ryze files with ryze_list_files and reply with the number of files." Then list my automations and show me the automationId and nextRunAt.
```

**PASS (first part)**: `ryze_schedule_automation` returns an `automationId` starting with `automation_`, `status: "active"`, `intervalMinutes: 2`, and `ryze_list_automations` shows it.

Wait 3–4 minutes (keep Ryze running), then paste:

```text
Call ryze_list_automations and show me runCount, lastOutcome and lastRunAt for "Direct mode heartbeat". Also open the newest session named "Automation: Direct mode heartbeat #1 ..." and tell me its task status.
```

**PASS (second part)**: `runCount` is at least 1, `lastOutcome` is `completed`, and the automation session shows a completed task with the file count in its summary.

Then pause it:

```text
Pause the automation "Direct mode heartbeat" with ryze_set_automation_status and confirm its status is paused.
```

**PASS**: returned status is `paused`, and a further `ryze_list_automations` shows `paused` and no new runs.

## Step 6 — T5 spawn a sub-agent (chat prompt)

Paste:

```text
Spawn a sub-agent with ryze_spawn_subagent. Goal: "List the files in the owner's Ryze file store with ryze_list_files and report how many files there are." Then call ryze_subagent_status and show me the sub-agent's id, status and summary. If it is still running, check again until it finishes.
```

**PASS**:
- `ryze_spawn_subagent` returns immediately with a `subagentId` starting with `subagent_` and `status: "running"`.
- A later `ryze_subagent_status` shows that id with `status: "completed"` and a non-empty summary.
- A separate session named `Sub-agent ...` exists with a completed task.

**FAIL**: the spawn call errors, or the sub-agent stays `running` for more than ~5 minutes with no model output (check the Ryze console / OpenCode is running and the provider prerequisite above is PASS). A provider rate-limit/model error is not evidence that spawning or automation authorization failed; repair the provider before retrying, and inspect the preserved partial evidence first if the activity entry reports it.

## Step 7 — T6 GitHub skill acquired as Ryze's own executable ability (chat prompt)

Prerequisite: a **public** GitHub repository you control that contains `skill.json`, `index.mjs` and `test.mjs` at its root (the files in `docs/ws2-live-fixture` of this repository are a known-good fixture), and its full 40-character commit SHA. Acquisition requires the exact commit, not a branch name.

Paste (replace the three placeholders):

```text
Use ryze_skill_acquire_github_revision with repository "<owner>/<repo>", ref "main", commit "<40-character-commit-sha>". Show me the returned revisionId, status and the approvalId in approvalRequirement. Then call ryze_skill_test_github_revision with that revisionId and approvalId, show me its status and evidence digest. Then call ryze_skill_activate_executable with the same revisionId and approvalId, and finally run it with ryze_skill_run_executable using skillId "bounded-math" and input {"value": 21}. Show every tool result.
```

**PASS**:
- `ryze_skill_acquire_github_revision` returns a `revisionId` starting with `skill_revision_` and an `approvalRequirement.approvalId`.
- `ryze_skill_test_github_revision` returns `TESTED` with an evidence digest and **no** confirmation prompt (Owner Direct Mode issues and consumes the single-use approval for that exact binding).
- `ryze_skill_activate_executable` returns `ACTIVE`.
- `ryze_skill_run_executable` returns a completed result whose output contains `sum: 42` (the fixture writes `{"sum": input.value * 2}`).

**Expected on a VM without Hyper-V**: the evidence names the provider `unsafe-host` and boundary `authorized-unsafe` (owner-authorized direct host execution, default on Windows). If activation instead fails closed with a sandbox-provider message, paste the exact message back — that is the WS2 containment gate, not a direct-mode failure.

**FAIL**: any step returns `confirmation_required` (direct mode off), a digest/binding mismatch (re-run the previous step and reuse the approvalId it returned), or the acquire step rejects the repository/commit. If the whole prompt is blocked before the first tool result by a provider/model error, this is an untested provider failure, not a GitHub-skill result; repair the provider and rerun once.

## Step 8 — T7 migration: dashboard migration controls (dashboard)

In **Settings**, use the panel headed **Target Windows computer baseline**. Its **Run operational baseline** action is a safe diagnostic rehearsal: it writes a protected baseline and tests a temporary copy without replacing live data. It is not a migration package and cannot be restored from the migration controls.

The portable migration controls in the same panel are:

- **Create full Ryze migration snapshot** — creates the secret-bearing portable migration ZIP from current Ryze state. Protect it during transfer.
- **Migrate from a backup** — selects a discovered snapshot, with the newest backup selected by default.
- **Migrate from selected backup** — queues a replacement restore for the next start and creates a protected rollback copy first. This is the destructive/replacement action; do not run it during a rehearsal.
- **Computer migration** → **Export portable JSON** — exports database-backed sessions, tasks, logs, memory, skills, settings and a file manifest. Reconfigure secrets locally after migration; this is an export, not a full secret-bearing ZIP restore.

**PASS (safe rehearsal)**: `Run operational baseline` completes, or an existing snapshot is listed with its name and timestamp. Do not run **Migrate from selected backup** unless you intend to replace this installation's portable Ryze state on the next start. A migration snapshot contains secrets and provider keys when present; do not paste its contents or path if it exposes private data.

## Step 9 — T8 boundaries (not tested in the previous run)

- Ryze will not add fingerprint spoofing, stealth, or CAPTCHA/anti-bot bypass. When a site shows a CAPTCHA or access restriction, Ryze stops and reports it.
- Interactive browser control uses Browser Use MCP when installed (`Setup-BrowserUse.cmd`); desktop control in the live tool registry is still limited to `ryze_desktop_list_windows` (visible-window metadata). Mouse/keyboard injection and screen capture are not implemented.
- Sub-agents and automations run while Ryze is running; automations do not fire while Ryze is stopped.

This step remains **not tested**. Do not mark Stage 3 complete from the previous Windows run. If you choose to test it later, record only the observed browser/desktop boundary behavior and stop at any CAPTCHA or anti-bot restriction.

## Step 10 — What to paste back

For each step, paste: the step number, PASS or FAIL, and the console/chat output lines named in the PASS criteria above (trim secrets; never paste `.env`, API keys or passwords). If something fails, open **Settings → Master diagnostic console**, click **Copy log**, and paste that complete redacted log here. It refreshes automatically and correlates the recorded Ryze action, task status, actor, severity, timestamp and failure message. Do not paste raw `server.log`, `opencode.log`, `.env`, API keys, provider response bodies, passwords, migration ZIP contents or private file contents; if the master log is unexpectedly showing sensitive text, stop and report that before sharing it.

## Rollback to strict confirmations

Add this line to `%LOCALAPPDATA%\Programs\RyzeFramework\.env`, then restart Ryze with `Stop-Ryze.cmd` and `Start-Ryze.cmd`:

```text
RYZE_OWNER_DIRECT_MODE=0
```
