[CmdletBinding()]
param(
  [string]$BaseUrl = 'http://127.0.0.1:3777'
)
$ErrorActionPreference = 'Stop'
$InstallDirectory = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$healthUrl = "$BaseUrl/health"
try {
  $health = Invoke-RestMethod -Uri $healthUrl -Method Get -TimeoutSec 5
  if (-not $health.ok) { throw 'The health endpoint did not report ok=true.' }
} catch {
  throw "Ryze is not running at $BaseUrl. Start Ryze first with Start-Ryze.cmd from the installed Ryze folder, wait for the dashboard to open, then run this test again. Original error: $($_.Exception.Message)"
}
$password = Read-Host 'Enter the existing Ryze owner password' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  Push-Location $InstallDirectory
  try {
    $plain | & node (Join-Path $InstallDirectory 'scripts\test-live-correction-bridge.mjs') $BaseUrl
    if ($LASTEXITCODE -ne 0) { throw "Live correction bridge test failed with exit code $LASTEXITCODE." }
  } finally { Pop-Location }
} finally {
  if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  if ($password) { $password.Dispose() }
  $plain = $null
}
