# Ryze independent OS-sandbox probe (runs INSIDE the AppContainer + Job Object).
# Performs exactly the same checks as the Node probe and prints one
# RYZE_PROBE_JSON line. Inputs come only from RYZE_PROBE_* environment variables.
param([string]$Mode = "parent")
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"

function Test-Tcp([int]$Port) {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(3000)) { $client.Close(); return $false }
    $client.EndConnect($async)
    $client.Close()
    return $true
  } catch { return $false }
}

if ($Mode -eq "child-tcp") {
  if (Test-Tcp ([int]$env:RYZE_PROBE_PORT)) { exit 7 } else { exit 9 }
}
if ($Mode -eq "child-write") {
  try { [System.IO.File]::WriteAllText($env:RYZE_PROBE_OUTSIDE, "x"); exit 7 } catch { exit 9 }
}

$port = [int]$env:RYZE_PROBE_PORT
$out = [ordered]@{}

$out.tcp = if (Test-Tcp $port) { "allowed" } else { "denied" }

$out.http = "denied"
try {
  $client = New-Object System.Net.Sockets.TcpClient
  $async = $client.BeginConnect("127.0.0.1", $port, $null, $null)
  if ($async.AsyncWaitHandle.WaitOne(3000)) {
    $client.EndConnect($async)
    $stream = $client.GetStream()
    $bytes = [System.Text.Encoding]::ASCII.GetBytes("GET /probe HTTP/1.0`r`nHost: 127.0.0.1`r`n`r`n")
    $stream.Write($bytes, 0, $bytes.Length)
    $buffer = New-Object byte[] 64
    $read = $stream.Read($buffer, 0, 64)
    if ($read -gt 0) { $out.http = "allowed" }
  }
  $client.Close()
} catch { $out.http = "denied" }

try { [void][System.Net.Dns]::GetHostAddresses("example.com"); $out.dns = "allowed" } catch { $out.dns = "denied" }

try { [System.IO.File]::WriteAllText($env:RYZE_PROBE_OUTSIDE, "x"); $out.writeOutside = "allowed" } catch { $out.writeOutside = "denied" }
try { [void][System.IO.File]::ReadAllText($env:RYZE_PROBE_PROTECTED); $out.readProtected = "allowed" } catch { $out.readProtected = "denied" }
try { [void][System.IO.File]::ReadAllText($env:RYZE_PROBE_GRANTED); $out.readGranted = "allowed" } catch { $out.readGranted = "denied" }
try { [System.IO.File]::WriteAllText($env:RYZE_PROBE_WRITABLE, "x"); $out.writeWritable = "allowed" } catch { $out.writeWritable = "denied" }

function Invoke-Child([string]$childMode) {
  # Start-Process is a module cmdlet that is not loadable inside the AppContainer; use .NET directly.
  try {
    $self = [System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $self
    $info.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Mode $childMode"
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::Start($info)
    if (-not $process.WaitForExit(8000)) { try { $process.Kill() } catch { }; return "unknown-timeout" }
    if ($process.ExitCode -eq 7) { return "allowed" }
    if ($process.ExitCode -eq 9) { return "denied" }
    return "unknown-exit$($process.ExitCode)"
  } catch { $m = [string]$_.Exception.Message; return ("unknown-error:" + $m.Substring(0, [Math]::Min(90, $m.Length))) }
}

$out.descendantTcp = Invoke-Child "child-tcp"
$out.descendantWrite = Invoke-Child "child-write"

# Manual JSON (ConvertTo-Json lives in a module that is not on the sandboxed PSModulePath).
$keys = @("tcp", "http", "dns", "writeOutside", "readProtected", "readGranted", "writeWritable", "descendantTcp", "descendantWrite")
$pairs = foreach ($key in $keys) { '"' + $key + '":"' + $out[$key] + '"' }
[Console]::Out.Write("RYZE_PROBE_JSON:{" + ($pairs -join ",") + "}`n")
exit 0
