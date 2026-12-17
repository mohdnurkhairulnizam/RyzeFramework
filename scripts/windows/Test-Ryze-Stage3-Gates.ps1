# RyzeFramework Stage 3 owner validation helper
# Run from the extracted update package root or the installed Ryze directory.
# This script does not change configuration, start services, or approve actions.
# It stops at the first failed local check. BLOCKED means an external prerequisite
# is missing; it is never reported as PASS.
[CmdletBinding()]
param(
  [switch]$RunOwnerDeviceTests,
  [switch]$RunBrowserTests
)

$ErrorActionPreference = 'Stop'
$script:Step = 0
function Step([string]$name) {
  $script:Step++
  Write-Host ("[{0}] {1}" -f $script:Step, $name) -ForegroundColor Cyan
}
function Pass([string]$message) { Write-Host ("PASS: {0}" -f $message) -ForegroundColor Green }
function Blocked([string]$message) { Write-Host ("BLOCKED: {0}" -f $message) -ForegroundColor Yellow }
function Fail([string]$message) { throw ("FAIL: {0}" -f $message) }
function Run([string]$name, [string]$file, [string[]]$arguments) {
  Step $name
  & $file @arguments
  if ($LASTEXITCODE -ne 0) { Fail ("command failed with exit code {0}" -f $LASTEXITCODE) }
  Pass $name
}

Step 'Confirm package/repository revision marker'
$marker = Join-Path (Get-Location) 'ryze-source-revision.txt'
if (-not (Test-Path -LiteralPath $marker)) { Fail 'ryze-source-revision.txt is missing. Run this from the extracted update package root or installed source root.' }
$revision = (Get-Content -LiteralPath $marker -Raw).Trim()
if ($revision -notmatch '^[0-9a-f]{40}$') { Fail 'revision marker is not a 40-character Git SHA-1.' }
Write-Host ("Revision: {0}" -f $revision)
Pass 'revision marker is present and well-formed'

Step 'Confirm required local commands'
foreach ($command in @('node', 'pnpm')) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { Fail ("{0} is not on PATH." -f $command) }
}
Pass 'node and pnpm are available'

Run 'Run provider-neutral worker protocol and launcher tests' 'pnpm' @('exec','vitest','run','server/workerProtocol.test.ts','server/sandboxLauncherScript.test.ts','server/governedExecutableSkills.worker.test.ts')
Run 'Run TypeScript validation' 'pnpm' @('exec','tsc','--noEmit')

Step 'Check execution provider configuration'
$unsafeHost = $env:RYZE_UNSAFE_HOST_EXECUTION_ENABLED -eq '1'
if ($unsafeHost) {
  Write-Host 'UNSAFE: owner-authorized direct host execution is enabled; Hyper-V isolation is bypassed.' -ForegroundColor Red
  Write-Host 'UNSAFE: code may access files, network resources and processes available to the Ryze Windows account.' -ForegroundColor Red
} else {
$requiredHyperv = @('RYZE_HYPERV_WORKER_ENABLED','RYZE_HYPERV_WORKER_VM_NAME','RYZE_HYPERV_WORKER_CREDENTIAL_FILE','RYZE_HYPERV_WORKER_IMAGE_DIGEST','RYZE_HYPERV_WORKER_ACCOUNT','RYZE_HYPERV_WORKER_PROBE_HOST','RYZE_HYPERV_WORKER_SCRIPT')
$missing = @($requiredHyperv | Where-Object { [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($_)) })
if ($missing.Count -gt 0 -or $env:RYZE_HYPERV_WORKER_ENABLED -ne '1') {
  Blocked ("WS2 real Hyper-V VM validation is not configured. Missing/disabled: {0}" -f (($missing + @('RYZE_HYPERV_WORKER_ENABLED=1') | Select-Object -Unique) -join ', '))
  if ($RunOwnerDeviceTests) { Fail 'RunOwnerDeviceTests was requested but the dedicated Hyper-V VM configuration is incomplete.' }
} else {
  if (-not (Test-Path -LiteralPath $env:RYZE_HYPERV_WORKER_CREDENTIAL_FILE)) { Fail 'RYZE_HYPERV_WORKER_CREDENTIAL_FILE does not exist.' }
  if (-not (Test-Path -LiteralPath $env:RYZE_HYPERV_WORKER_SCRIPT)) { Fail 'RYZE_HYPERV_WORKER_SCRIPT does not exist.' }
  Run 'Run independent Hyper-V VM worker boundary probe' 'pnpm' @('exec','tsx','scripts/sandbox/windows-hyperv-vm-probe.ts')
  if ($RunOwnerDeviceTests) {
    Run 'Run real owner-device Hyper-V lifecycle acceptance' 'pnpm' @('exec','vitest','run','server/governedExecutableSkills.hypervVm.windows.test.ts')
  } else {
    Blocked 'VM probe was available; lifecycle acceptance was not requested. Re-run with -RunOwnerDeviceTests.'
  }
}
}

Step 'Check browser origin configuration'
$origins = [Environment]::GetEnvironmentVariable('RYZE_BROWSER_ALLOWED_ORIGINS')
if ([string]::IsNullOrWhiteSpace($origins)) {
  Blocked 'WS4 interactive browser acceptance needs RYZE_BROWSER_ALLOWED_ORIGINS set to exact HTTPS origins. No browser session was opened.'
} else {
  Write-Host ("Configured origin entry count: {0}" -f (($origins -split ',').Where({ $_.Trim() }).Count))
  Pass 'browser origin configuration is present; /browser doctor and live session checks remain required'
}

if ($RunBrowserTests) {
  Run 'Run browser policy, store, registry and doctor tests' 'pnpm' @('exec','vitest','run','server/governedBrowserPolicyStore.test.ts','server/governedBrowserTools.test.ts','server/governedBrowserDoctor.test.ts','server/governedBrowserIntegration.test.ts')
  Write-Host ''
  Write-Host 'NOT YET TESTED: perform the owner-visible WS4 session steps manually:' -ForegroundColor Yellow
  Write-Host '  1. In the private owner chat send: /browser doctor'
  Write-Host '  2. Open a session to the exact allowlisted HTTPS origin.'
  Write-Host '  3. Read a page, prepare an action, approve the exact digest in the dashboard, and verify replay/wrong-digest rejection.'
  Write-Host '  4. Send /browser sessions, then /browser close <sessionId>.'
}

Write-Host ''
Write-Host 'Validation summary:' -ForegroundColor Cyan
Pass 'All requested local checks completed without failure.'
Write-Host 'A BLOCKED or NOT YET TESTED item is not a Stage 3 gate PASS.' -ForegroundColor Yellow
Write-Host 'Do not claim Stage 3 complete until WS2/WS4/WS5/WS6/WS7 evidence is attached.' -ForegroundColor Yellow
