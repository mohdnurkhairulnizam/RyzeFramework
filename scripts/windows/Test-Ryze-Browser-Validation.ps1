[CmdletBinding()]
param(
    [string]$Origin = 'https://example.com',
    [switch]$OpenTestPage,
    [switch]$ClearOrigin
)

$ErrorActionPreference = 'Stop'

function Fail([string]$Message) {
    Write-Host "FAIL: $Message" -ForegroundColor Red
    exit 1
}

function Pass([string]$Message) {
    Write-Host "PASS: $Message" -ForegroundColor Green
}

Write-Host 'Ryze browser validation helper' -ForegroundColor Cyan
Write-Host 'This script configures the allowlist and checks the local browser only.'
Write-Host 'It does not prove interactive browser acceptance by itself.'
Write-Host ''

if ($ClearOrigin) {
    [Environment]::SetEnvironmentVariable('RYZE_BROWSER_ALLOWED_ORIGINS', $null, 'User')
    Remove-Item Env:RYZE_BROWSER_ALLOWED_ORIGINS -ErrorAction SilentlyContinue
    Pass 'RYZE_BROWSER_ALLOWED_ORIGINS was cleared for the current user.'
    Write-Host 'Restart Ryze if it is running.'
    exit 0
}

try {
    $uri = [Uri]$Origin
} catch {
    Fail "Origin is not a valid URL: $Origin"
}

if ($uri.Scheme -ne 'https') {
    Fail 'The origin must use HTTPS, for example https://example.com.'
}
if ([string]::IsNullOrWhiteSpace($uri.Host)) {
    Fail 'The origin must contain a host name.'
}
if ($uri.AbsolutePath -ne '/' -or $uri.Query -or $uri.Fragment) {
    Fail 'Use only the origin, without a path, query, or fragment. Example: https://example.com'
}
if ($Origin -match '[*]') {
    Fail 'Wildcards are not allowed.'
}

$canonicalOrigin = "https://$($uri.Host.ToLowerInvariant())"
if ($uri.IsDefaultPort -eq $false) {
    $canonicalOrigin = "https://$($uri.Host.ToLowerInvariant()):$($uri.Port)"
}

[Environment]::SetEnvironmentVariable('RYZE_BROWSER_ALLOWED_ORIGINS', $canonicalOrigin, 'User')
$env:RYZE_BROWSER_ALLOWED_ORIGINS = $canonicalOrigin
Pass "Saved exact browser origin: $canonicalOrigin"

$browserCandidates = @(
    @{ Name = 'Microsoft Edge'; Paths = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe"
    ) },
    @{ Name = 'Google Chrome'; Paths = @(
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    ) }
)

$found = @()
foreach ($candidate in $browserCandidates) {
    foreach ($path in $candidate.Paths) {
        if ($path -and (Test-Path -LiteralPath $path -PathType Leaf)) {
            $found += [PSCustomObject]@{ Name = $candidate.Name; Path = $path }
            break
        }
    }
}

if ($found.Count -gt 0) {
    Pass 'A supported local browser was found:'
    $found | Format-Table -AutoSize
} else {
    Write-Host 'BLOCKED: Microsoft Edge or Google Chrome was not found in the usual locations.' -ForegroundColor Yellow
    Write-Host 'Install or repair Edge/Chrome, then run this script again.'
}

Write-Host ''
Write-Host 'Next steps:' -ForegroundColor Cyan
Write-Host '1. Restart Ryze so it reads the user-level setting.'
Write-Host '2. In the owner-private Telegram chat, send:'
Write-Host '   /browser doctor'
Write-Host '3. Then send:'
Write-Host '   /browser status'
Write-Host '   /browser sessions'
Write-Host "4. If interactive control is available, open exactly: $canonicalOrigin"
Write-Host '5. Read only the public page title/text, then close the session.'
Write-Host '6. Record either Bridge retrieval PASS, Interactive browser PASS, or BLOCKED.'
Write-Host ''
Write-Host 'Important: Browser Bridge health is not interactive browser acceptance.' -ForegroundColor Yellow
Write-Host 'Do not use login pages, credentials, uploads, downloads, or sensitive data.'

if ($OpenTestPage -and $found.Count -gt 0) {
    Start-Process $canonicalOrigin
    Write-Host "Opened $canonicalOrigin in the default browser. This only checks ordinary browser access; it is not Ryze interactive-control evidence."
}
