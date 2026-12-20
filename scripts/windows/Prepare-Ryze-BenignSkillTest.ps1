[CmdletBinding()]
param(
    [string]$InstallationPath = (Get-Location).Path,
    [string]$TestFolder = "$env:TEMP\ryze-bounded-math-live",
    [string]$RevisionId,
    [string]$ApprovalId,
    [switch]$Clean
)

$ErrorActionPreference = 'Stop'

function Fail([string]$Message) {
    Write-Host "FAIL: $Message" -ForegroundColor Red
    exit 1
}

function Pass([string]$Message) {
    Write-Host "PASS: $Message" -ForegroundColor Green
}

Write-Host 'Ryze benign executable-skill test helper' -ForegroundColor Cyan
Write-Host 'This prepares the documented bounded-math fixture and prints owner-private Telegram commands.'
Write-Host 'It never sends a message, approves a revision, activates a skill, or runs unknown code.'
Write-Host ''

if (-not (Test-Path -LiteralPath $InstallationPath -PathType Container)) {
    Fail "Installation path does not exist: $InstallationPath"
}
$InstallationPath = (Resolve-Path -LiteralPath $InstallationPath).Path
$FixturePath = Join-Path $InstallationPath 'docs\ws2-live-fixture'

if (-not (Test-Path -LiteralPath (Join-Path $FixturePath 'skill.json') -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $FixturePath 'index.mjs') -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $FixturePath 'test.mjs') -PathType Leaf)) {
    Fail "The documented benign fixture was not found at $FixturePath. Do not use another skill; record: No benign fixture found."
}

$manifest = Get-Content -LiteralPath (Join-Path $FixturePath 'skill.json') -Raw | ConvertFrom-Json
if ($manifest.name -ne 'bounded-math' -or $manifest.version -ne '1.0.0' -or $manifest.origin -ne 'local test fixture; no remote source') {
    Fail 'The fixture manifest is not the expected local bounded-math fixture.'
}
if (@($manifest.dependencies).Count -ne 0) {
    Fail 'The fixture declares dependencies. Refusing to prepare it.'
}

if ($Clean) {
    if (Test-Path -LiteralPath $TestFolder) {
        Remove-Item -LiteralPath $TestFolder -Recurse -Force
        Pass "Removed prepared fixture: $TestFolder"
    } else {
        Write-Host "Nothing to remove: $TestFolder"
    }
    exit 0
}

if (Test-Path -LiteralPath $TestFolder) {
    Remove-Item -LiteralPath $TestFolder -Recurse -Force
}
New-Item -ItemType Directory -Path $TestFolder -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $FixturePath 'skill.json') -Destination $TestFolder
Copy-Item -LiteralPath (Join-Path $FixturePath 'index.mjs') -Destination $TestFolder
Copy-Item -LiteralPath (Join-Path $FixturePath 'test.mjs') -Destination $TestFolder
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $TestFolder 'input.json'), '{"value":7}', $utf8NoBom)

Pass 'Verified the local bounded-math fixture (no remote source and no dependencies).'
Pass "Prepared isolated owner-local copy: $TestFolder"
Write-Host 'The fixture input is value 7 and the expected bounded result is { "sum": 14 }.'
Write-Host ''
Write-Host 'In the owner-private Telegram chat, send these commands one at a time:' -ForegroundColor Cyan
Write-Host ''
Write-Host "/skills executable stage `"$TestFolder`""
Write-Host ''
Write-Host 'The reply must say that staging/testing completed and must identify provider unsafe-host or boundary authorized-unsafe.'
Write-Host 'Copy the revision value from that reply, then run this helper again with -RevisionId, or send this command manually:'
Write-Host '/skills executable request <revisionId>'
Write-Host ''
Write-Host 'Copy the approval id from the reply, then send:'
Write-Host '/skills executable approve <approvalId>'
Write-Host '/skills executable activate <revisionId> <approvalId>'
Write-Host ''
Write-Host 'After activation, run the bounded skill:'
Write-Host '/skills executable run bounded-math --input ''{"value":7}'''
Write-Host ''
Write-Host 'Expected result: sum = 14.'
Write-Host 'Stop immediately if Ryze reports an unexpected provider, network access, credential access, or unrelated-file access.' -ForegroundColor Yellow
Write-Host 'This is owner-authorized direct host execution, not Hyper-V isolation and not WS2 security acceptance.' -ForegroundColor Yellow
Write-Host ''
Write-Host "When finished, remove the temporary fixture with:"
Write-Host "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`" -TestFolder `"$TestFolder`" -Clean"

if ($RevisionId) {
    Write-Host ''
    Write-Host "Next command for revision ${RevisionId}:" -ForegroundColor Cyan
    Write-Host "/skills executable request $RevisionId"
}
if ($ApprovalId -and $RevisionId) {
    Write-Host ''
    Write-Host "Approval/activation commands for revision ${RevisionId}:" -ForegroundColor Cyan
    Write-Host "/skills executable approve $ApprovalId"
    Write-Host "/skills executable activate $RevisionId $ApprovalId"
}
