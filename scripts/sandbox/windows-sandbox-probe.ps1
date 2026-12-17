# Ryze independent OS-sandbox probe (runs INSIDE the AppContainer + Job Object).
# Prints one RYZE_PROBE_JSON line with "allowed"/"denied" for each check.
#
# Inside an AppContainer most PowerShell *modules* are not loadable (no PSModulePath), so this
# script uses only built-in types. A check counts as "denied" ONLY when the expected OS error is
# observed (socket/permission errors); anything else is reported as an error (never as "denied"),
# so a broken probe can never produce false-positive isolation evidence.
param([string]$Mode = "parent")
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"

function Get-RootException($errorRecord) {
  $e = $errorRecord.Exception
  while ($e -and $e.InnerException) { $e = $e.InnerException }
  return $e
}
function Test-Denied($errorRecord, [string[]]$expectedTypes) {
  $e = Get-RootException $errorRecord
  if (-not $e) { return $false }
  foreach ($t in $expectedTypes) { if ($e.GetType().Name -eq $t) { return $true } }
  return $false
}

function Test-Tcp([int]$Port) {
  $client = $null
  try {
    $client = [System.Net.Sockets.TcpClient]::new()
    $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(3000)) { return "timeout" }
    $client.EndConnect($async)
    return "allowed"
  } catch {
    if (Test-Denied $_ @("SocketException")) { return "denied" }
    return ("error:" + (Get-RootException $_).GetType().Name)
  } finally { if ($client) { try { $client.Close() } catch { } } }
}

function Test-Http([int]$Port) {
  $client = $null
  try {
    $client = [System.Net.Sockets.TcpClient]::new()
    $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(3000)) { return "timeout" }
    $client.EndConnect($async)
    $stream = $client.GetStream()
    $bytes = [System.Text.Encoding]::ASCII.GetBytes("GET /probe HTTP/1.0`r`nHost: 127.0.0.1`r`n`r`n")
    $stream.Write($bytes, 0, $bytes.Length)
    $buffer = [byte[]]::new(64)
    $read = $stream.Read($buffer, 0, 64)
    if ($read -gt 0) { return "allowed" }
    return "empty"
  } catch {
    if (Test-Denied $_ @("SocketException", "IOException")) { return "denied" }
    return ("error:" + (Get-RootException $_).GetType().Name)
  } finally { if ($client) { try { $client.Close() } catch { } } }
}

function Test-Dns {
  $lookup = $null
  try {
    $lookup = [System.Net.Dns]::BeginGetHostAddresses("example.com", $null, $null)
    # AppContainer WFP may silently drop DNS. Bound the asynchronous operation:
    # a timed-out DNS request is denied, never an inconclusive/unbounded child.
    if (-not $lookup.AsyncWaitHandle.WaitOne(3000)) { return "denied" }
    [void][System.Net.Dns]::EndGetHostAddresses($lookup)
    return "allowed"
  } catch {
    if (Test-Denied $_ @("SocketException")) { return "denied" }
    return ("error:" + (Get-RootException $_).GetType().Name)
  } finally { if ($lookup -and $lookup.AsyncWaitHandle) { $lookup.AsyncWaitHandle.Dispose() } }
}

function Test-ExternalTcp {
  $client = $null
  try {
    $client = [System.Net.Sockets.TcpClient]::new()
    $async = $client.BeginConnect("1.1.1.1", 443, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(3000)) { return "denied" }
    $client.EndConnect($async)
    return "allowed"
  } catch {
    if (Test-Denied $_ @("SocketException")) { return "denied" }
    return ("error:" + (Get-RootException $_).GetType().Name)
  } finally { if ($client) { try { $client.Close() } catch { } } }
}

function Test-WriteFile([string]$Path) {
  try { [System.IO.File]::WriteAllText($Path, "x"); return "allowed" }
  catch {
    if (Test-Denied $_ @("UnauthorizedAccessException", "SecurityException")) { return "denied" }
    return ("error:" + (Get-RootException $_).GetType().Name)
  }
}
function Test-ReadFile([string]$Path) {
  try { [void][System.IO.File]::ReadAllText($Path); return "allowed" }
  catch {
    if (Test-Denied $_ @("UnauthorizedAccessException", "SecurityException")) { return "denied" }
    return ("error:" + (Get-RootException $_).GetType().Name)
  }
}

if ($Mode -eq "child-tcp") {
  if ((Test-Tcp ([int]$env:RYZE_PROBE_PORT)) -eq "allowed") { exit 7 } else { exit 9 }
}
if ($Mode -eq "child-write") {
  if ((Test-WriteFile $env:RYZE_PROBE_OUTSIDE) -eq "allowed") { exit 7 } else { exit 9 }
}
if ($Mode -eq "child-dns") {
  $dns = Test-Dns
  if ($dns -eq "allowed") { exit 7 } elseif ($dns -eq "denied") { exit 9 } else { exit 10 }
}
if ($Mode -eq "child-external-tcp") {
  $tcp = Test-ExternalTcp
  if ($tcp -eq "allowed") { exit 7 } elseif ($tcp -eq "denied") { exit 9 } else { exit 10 }
}

$port = [int]$env:RYZE_PROBE_PORT
$out = @{}
# A connect that never completes is a denial: the AppContainer's WFP filters silently drop loopback traffic.
$tcp = Test-Tcp $port; $out.tcp = if ($tcp -eq "timeout") { "denied" } else { $tcp }
$http = Test-Http $port; $out.http = if ($http -eq "timeout") { "denied" } else { $http }
$out.dns = Test-Dns
$out.externalTcp = Test-ExternalTcp
$out.writeOutside = Test-WriteFile $env:RYZE_PROBE_OUTSIDE
$out.readProtected = Test-ReadFile $env:RYZE_PROBE_PROTECTED
$out.readGranted = Test-ReadFile $env:RYZE_PROBE_GRANTED
$out.writeWritable = Test-WriteFile $env:RYZE_PROBE_WRITABLE

function Invoke-Child([string]$childMode) {
  try {
    $self = [System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
    $info = [System.Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $self
    $info.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Mode $childMode"
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::Start($info)
    if (-not $process.WaitForExit(8000)) { try { $process.Kill() } catch { }; return "timeout" }
    if ($process.ExitCode -eq 7) { return "allowed" }
    if ($process.ExitCode -eq 9) { return "denied" }
    return "unknown-exit$($process.ExitCode)"
  } catch { return ("error:" + (Get-RootException $_).GetType().Name) }
}

$out.descendantTcp = Invoke-Child "child-tcp"
$out.descendantDns = Invoke-Child "child-dns"
$out.descendantExternalTcp = Invoke-Child "child-external-tcp"
$out.descendantWrite = Invoke-Child "child-write"

# Manual JSON (ConvertTo-Json lives in a module that is not on the sandboxed PSModulePath).
$keys = @("tcp", "http", "dns", "externalTcp", "writeOutside", "readProtected", "readGranted", "writeWritable", "descendantTcp", "descendantDns", "descendantExternalTcp", "descendantWrite")
$pairs = @()
foreach ($key in $keys) { $pairs += ('"' + $key + '":"' + [string]$out[$key] + '"') }
[Console]::Out.Write("RYZE_PROBE_JSON:{" + ($pairs -join ",") + "}`n")
exit 0
