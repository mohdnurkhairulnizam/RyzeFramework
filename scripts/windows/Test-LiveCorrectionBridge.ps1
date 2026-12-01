[CmdletBinding()]
param(
  [string]$BaseUrl = 'http://127.0.0.1:3777'
)
$ErrorActionPreference = 'Stop'
$InstallDirectory = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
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
