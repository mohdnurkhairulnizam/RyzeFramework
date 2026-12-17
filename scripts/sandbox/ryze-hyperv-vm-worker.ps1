# Ryze dedicated Hyper-V VM worker launcher (Windows host side).
#
# Actions: Verify | PrepareProtected | Run | Teardown
# Usage:   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ryze-hyperv-vm-worker.ps1 -RequestFile <request.json>
#
# The request file is a strict JSON object with an "action" field and only the
# keys listed in $AllowedKeys below. Unknown keys, unsafe paths, unbounded
# values and any VM name outside the safe pattern are rejected before any
# PowerShell or guest command runs. The guest is reached only through
# PowerShell Direct (Invoke-Command -VMName -Credential / Copy-VMFile); no
# network channel, no arbitrary command string, no package installation and no
# URL is accepted. The worker account credential is read from an owner-created
# DPAPI-protected file and is never written to output or logs.
#
# Only bounded status/digest metadata is written to stdout as a single line:
#   RYZE_HYPERV_RESULT:{json}

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$RequestFile
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
$script:MaxRequestBytes = 64KB
$script:MaxResultBytes = 32KB
$script:MaxOutputBytes = 256KB
$script:SafeVmName = '^[A-Za-z0-9-]{1,63}$'
$script:SafeAccount = '^[A-Za-z0-9_.@\\-]{1,120}$'
$script:AllowedKeys = @{
    'Verify'           = @('action', 'vmName', 'credentialFile', 'workerAccount', 'guestTransferRoot', 'workerRuntimeDigest')
    'PrepareProtected' = @('action', 'vmName', 'credentialFile', 'transferDir', 'protectedHostFile', 'guestTransferDir', 'guestProtectedPath')
    'Run'              = @('action', 'vmName', 'credentialFile', 'workerAccount', 'transferDir', 'requestFile', 'outputDir', 'guestTransferDir', 'guestProtectedPath', 'cancelFile', 'timeoutMs', 'maxOutputBytes')
    'Teardown'         = @('action', 'vmName', 'credentialFile', 'guestTransferDir')
}

function Fail([string]$message) {
    throw [System.Exception]::new($message)
}

function Assert-Text([object]$value, [string]$name, [int]$max) {
    if ($null -eq $value) { Fail ("missing value: " + $name) }
    $text = [string]$value
    if ($text.Length -lt 1 -or $text.Length -gt $max) { Fail ("invalid length: " + $name) }
    if ($text -match '\.\.' -or $text -match '[\x00-\x1F]') { Fail ("invalid characters: " + $name) }
    return $text
}

function Assert-LocalPath([string]$path, [string]$name) {
    $full = Assert-Text $path $name 400
    if (-not [System.IO.Path]::IsPathRooted($full)) { Fail ("absolute path required: " + $name) }
    return [System.IO.Path]::GetFullPath($full)
}

function Assert-GuestPath([string]$path, [string]$name) {
    $full = Assert-Text $path $name 260
    if ($full -notmatch '^[A-Za-z]:\\[^<>:"|?*]*$') { Fail ("invalid guest path: " + $name) }
    return $full
}

function Read-StrictRequest([string]$file) {
    $length = (Get-Item -LiteralPath $file).Length
    if ($length -le 0 -or $length -gt $script:MaxRequestBytes) { Fail 'request file size is invalid' }
    $raw = Get-Content -LiteralPath $file -Raw -Encoding UTF8
    $request = $raw | ConvertFrom-Json
    if ($null -eq $request -or $request -is [array] -or $request -is [string]) { Fail 'request must be a JSON object' }
    $action = [string]$request.action
    if (-not $script:AllowedKeys.ContainsKey($action)) { Fail 'unknown action' }
    $allowed = $script:AllowedKeys[$action]
    foreach ($property in $request.PSObject.Properties.Name) {
        if ($allowed -notcontains $property) { Fail ("unknown request field: " + $property) }
    }
    foreach ($key in $allowed) {
        if (-not ($request.PSObject.Properties.Name -contains $key)) { Fail ("missing request field: " + $key) }
    }
    if ([string]$request.vmName -notmatch $script:SafeVmName) { Fail 'vmName is not a safe bounded VM name' }
    return $request
}

function Get-CredentialFromFile([string]$file) {
    $path = Assert-LocalPath $file 'credentialFile'
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { Fail 'credential file is missing' }
    $encrypted = (Get-Content -LiteralPath $path -Raw).Trim()
    $secure = ConvertTo-SecureString -String $encrypted
    $account = Assert-Text (Get-Content -LiteralPath ($path + '.account') -Raw).Trim() 'credential account' 120
    return [System.Management.Automation.PSCredential]::new($account, $secure)
}

function Invoke-Guest([string]$vmName, [System.Management.Automation.PSCredential]$cred, [scriptblock]$block, [object[]]$arguments = @()) {
    return Invoke-Command -VMName $vmName -Credential $cred -ScriptBlock $block -ArgumentList $arguments -ErrorAction Stop
}

function Get-GuestFacts([string]$vmName, [System.Management.Automation.PSCredential]$cred) {
    $facts = Invoke-Guest $vmName $cred {
        $os = Get-CimInstance Win32_OperatingSystem
        $node = Get-Command node.exe -ErrorAction SilentlyContinue
        if (-not $node) { return @{ error = 'guest node.exe not found' } }
        $nodePath = $node.Source
        $nodeHash = (Get-FileHash -LiteralPath $nodePath -Algorithm SHA256).Hash.ToLowerInvariant()
        $version = (& $nodePath --version).Trim()
        $workerFile = 'C:\ryze-runtime\worker.mjs'
        if (-not (Test-Path -LiteralPath $workerFile)) { return @{ error = 'guest worker runtime missing' } }
        $workerHash = (Get-FileHash -LiteralPath $workerFile -Algorithm SHA256).Hash.ToLowerInvariant()
        $adapters = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue | ForEach-Object {
            $switch = ''
            if ($_.PSObject.Properties.Name -contains 'VMSwitchName') { $switch = [string]$_.VMSwitchName }
            [ordered]@{ name = [string]$_.Name; switchName = $switch; switchType = ''; macAddress = [string]$_.MacAddress }
        })
        $profiles = @(Get-NetFirewallProfile | ForEach-Object { [string]$_.Name + ':' + [string]$_.Enabled })
        $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -ne '169.254.*' } | Select-Object -First 1 -ExpandProperty IPAddress)
        [ordered]@{
            osCaption = [string]$os.Caption
            osBuild = [string]$os.BuildNumber
            nodePath = $nodePath
            nodeVersion = $version
            nodeHash = $nodeHash
            workerHash = $workerHash
            workerAccount = [string][System.Security.Principal.WindowsIdentity]::GetCurrent().Name
            adapters = $adapters
            firewallProfiles = ($profiles -join ',')
            ipAddresses = @($ip)
        }
    } | Select-Object -Last 1
    if ($facts.ContainsKey('error')) { Fail ('guest query failed: ' + $facts['error']) }
    return $facts
}

function Get-Sha256Text([string]$text) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { $bytes = [System.Text.Encoding]::UTF8.GetBytes($text); return ([System.BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Get-Sha256File([string]$path) {
    return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Invoke-Verify($request, [System.Management.Automation.PSCredential]$cred) {
    $vm = Get-VM -Name ([string]$request.vmName) -ErrorAction Stop
    $disk = Get-VMHardDiskDrive -VM $vm | Select-Object -First 1
    if (-not $disk -or -not (Test-Path -LiteralPath $disk.Path -PathType Leaf)) { Fail 'VM disk is missing' }
    $imageDigest = Get-Sha256File $disk.Path
    $snapshot = Get-VMSnapshot -VMName $vm.Name -ErrorAction SilentlyContinue | Sort-Object CreationTime -Descending | Select-Object -First 1
    $snapshotId = ''
    if ($snapshot) { $snapshotId = [string]$snapshot.Id }
    $generation = [int]$vm.Generation
    $secureBoot = ''
    if ($generation -eq 2) { try { $secureBoot = [string](Get-VMFirmware -VM $vm).SecureBootTemplate } catch { $secureBoot = 'unknown' } }
    $vmIdentityDigest = Get-Sha256Text ("{0}|{1}|{2}|{3}" -f $vm.Name, $generation, $imageDigest, $snapshotId)
    $facts = Get-GuestFacts $vm.Name $cred
    $hostOs = Get-CimInstance Win32_OperatingSystem
    $marker = ('windows-{0}-build-{1};hyperv-gen{2};secureboot-{3}' -f ($hostOs.Caption -replace '[^A-Za-z0-9]', '-').ToLowerInvariant(), $hostOs.BuildNumber, $generation, ($secureBoot -replace '[^A-Za-z0-9]', '-').ToLowerInvariant())
    $networkDigest = Get-Sha256Text (($facts.adapters | ForEach-Object { $_.name + '|' + $_.switchName + '|' + $_.macAddress }) -join ';')
    $ipList = @($facts.ipAddresses | Where-Object { $_ })
    $probeHost = ''
    if ($ipList.Count -gt 0) {
        $parts = ([string]$ipList[0]).Split('.')
        if ($parts.Count -eq 4) { $probeHost = (($parts[0..2] -join '.') + '.1') }
    }
    return [ordered]@{
        protocolVersion = 'ryze-hyperv-vm-verify-v1'
        vmName = [string]$vm.Name
        vmState = [string]$vm.State
        vmGeneration = $generation
        secureBoot = $secureBoot
        hostCompatibilityMarker = $marker
        vmIdentityDigest = $vmIdentityDigest
        imageDigest = $imageDigest
        networkConfigurationDigest = $networkDigest
        networkAdapters = @($facts.adapters)
        runtimeVersion = [string]$facts.nodeVersion
        runtimeExecutableDigest = [string]$facts.nodeHash
        workerRuntimeDigest = [string]$facts.workerHash
        workerAccount = [string]$facts.workerAccount
        firewallProfiles = [string]$facts.firewallProfiles
        probeHostAddress = $probeHost
    }
}

function Invoke-PrepareProtected($request, [System.Management.Automation.PSCredential]$cred) {
    $source = Assert-LocalPath $request.protectedHostFile 'protectedHostFile'
    $target = Assert-GuestPath $request.guestProtectedPath 'guestProtectedPath'
    $transfer = Assert-GuestPath $request.guestTransferDir 'guestTransferDir'
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { Fail 'protected source file is missing' }
    $size = (Get-Item -LiteralPath $source).Length
    if ($size -gt 4KB) { Fail 'protected source file is too large' }
    Invoke-Guest ([string]$request.vmName) $cred { param($dir) if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null } } @($transfer) | Out-Null
    Copy-VMFile -VMName ([string]$request.vmName) -SourcePath $source -DestinationPath $target -CreateFullPath -FileSource Host -Force | Out-Null
    Invoke-Guest ([string]$request.vmName) $cred {
        param($file, $account)
        $acl = New-Object System.Security.AccessControl.FileSecurity
        $acl.SetAccessRuleProtection($true, $false)
        $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($account, 'Deny', 'ReadData, ReadAttributes, ReadExtendedAttributes, ReadPermissions', 'None', 'None')))
        $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule('SYSTEM', 'FullControl', 'Allow')))
        $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule('Administrators', 'FullControl', 'Allow')))
        [System.IO.File]::SetAccessControl($file, $acl)
    } @($target, [string]$request.vmName) | Out-Null
}

function Invoke-Run($request, [System.Management.Automation.PSCredential]$cred) {
    $started = Get-Date
    $vmName = [string]$request.vmName
    $transfer = Assert-LocalPath $request.transferDir 'transferDir'
    $outputDir = Assert-LocalPath $request.outputDir 'outputDir'
    $guestTransfer = Assert-GuestPath $request.guestTransferDir 'guestTransferDir'
    $timeoutMs = [int64]$request.timeoutMs
    $maxOutput = [int64]$request.maxOutputBytes
    if ($timeoutMs -lt 500 -or $timeoutMs -gt 10000) { Fail 'timeoutMs is unbounded' }
    if ($maxOutput -lt 1024 -or $maxOutput -gt 262144) { Fail 'maxOutputBytes is unbounded' }
    $bundleDir = Join-Path $transfer 'bundle'
    $requestFile = Assert-LocalPath $request.requestFile 'requestFile'
    $shaFile = Join-Path $transfer 'request.sha256'
    if (-not (Test-Path -LiteralPath $bundleDir -PathType Container)) { Fail 'bundle directory is missing' }
    if (-not (Test-Path -LiteralPath $requestFile -PathType Leaf) -or -not (Test-Path -LiteralPath $shaFile -PathType Leaf)) { Fail 'request files are missing' }
    $requestDigest = (Get-Content -LiteralPath $shaFile -Raw).Trim()
    if ($requestDigest -notmatch '^[a-f0-9]{64}$') { Fail 'request digest sidecar is invalid' }
    $guestRoot = Join-Path $guestTransfer 'bundle'
    $guestRequest = Join-Path $guestTransfer 'request.json'
    $guestSha = Join-Path $guestTransfer 'request.sha256'
    $guestOutput = Join-Path $guestTransfer 'output'
    $cancelGuest = Join-Path $guestOutput 'CANCEL'
    Invoke-Guest $vmName $cred { param($dir, $out) New-Item -ItemType Directory -Force -Path $dir, $out | Out-Null } @($guestTransfer, $guestOutput) | Out-Null
    Copy-VMFile -VMName $vmName -SourcePath $bundleDir -DestinationPath $guestRoot -CreateFullPath -FileSource Host -Force | Out-Null
    Copy-VMFile -VMName $vmName -SourcePath $requestFile -DestinationPath $guestRequest -CreateFullPath -FileSource Host -Force | Out-Null
    Copy-VMFile -VMName $vmName -SourcePath $shaFile -DestinationPath $guestSha -CreateFullPath -FileSource Host -Force | Out-Null
    # Read-only source/request: the worker account may read but never modify the transfer.
    Invoke-Guest $vmName $cred {
        param($bundle, $req, $sha)
        icacls.exe $bundle /inheritance:r /grant:r ('{0}:(OI)(CI)(RX)' -f [System.Security.Principal.WindowsIdentity]::GetCurrent().Name) ('SYSTEM:(OI)(CI)F') ('Administrators:(OI)(CI)F') | Out-Null
        icacls.exe $req /inheritance:r /grant:r ('{0}:RX' -f [System.Security.Principal.WindowsIdentity]::GetCurrent().Name) 'SYSTEM:F' 'Administrators:F' | Out-Null
        icacls.exe $sha /inheritance:r /grant:r ('{0}:RX' -f [System.Security.Principal.WindowsIdentity]::GetCurrent().Name) 'SYSTEM:F' 'Administrators:F' | Out-Null
    } @($guestRoot, $guestRequest, $guestSha) | Out-Null
    $workerScript = @'
param($transferDir)
$worker = 'C:\ryze-runtime\worker.mjs'
$node = 'C:\node\node.exe'
& $node $worker $transferDir
exit $LASTEXITCODE
'@
    $scriptFile = Join-Path $env:TEMP ('ryze-worker-' + [System.Guid]::NewGuid().ToString('N') + '.ps1')
    try { Set-Content -LiteralPath $scriptFile -Value $workerScript -Encoding Ascii; Copy-VMFile -VMName $vmName -SourcePath $scriptFile -DestinationPath (Join-Path $guestTransfer 'run-worker.ps1') -CreateFullPath -FileSource Host -Force | Out-Null }
    finally { Remove-Item -LiteralPath $scriptFile -Force -ErrorAction SilentlyContinue }
    $status = 'blocked'
    $exitCode = $null
    $reason = ''
    $cancelObserved = $false
    $job = $null
    try {
        $job = Invoke-Command -VMName $vmName -Credential $cred -ScriptBlock {
            param($guestTransferDir, $timeoutMs)
            $node = 'C:\node\node.exe'
            $worker = 'C:\ryze-runtime\worker.mjs'
            $process = Start-Process -FilePath $node -ArgumentList @($worker, $guestTransferDir) -PassThru -NoNewWindow -WindowStyle Hidden
            $deadline = (Get-Date).AddMilliseconds($timeoutMs)
            while (-not $process.HasExited -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 150; $process.Refresh() }
            if (-not $process.HasExited) {
                taskkill.exe /PID $process.Id /T /F | Out-Null
                Start-Sleep -Milliseconds 300
                return @{ exitCode = -1; timedOut = $true }
            }
            return @{ exitCode = $process.ExitCode; timedOut = $false }
        } -ArgumentList @($guestTransfer, $timeoutMs) -AsJob -ErrorAction Stop
        $deadlineHost = (Get-Date).AddMilliseconds($timeoutMs + 60000)
        while ($job.State -eq 'Running') {
            if (-not $cancelObserved -and (Test-Path -LiteralPath $request.cancelFile -PathType Leaf)) {
                $cancelObserved = $true
                Invoke-Guest $vmName $cred { param($file) Set-Content -LiteralPath $file -Value 'cancel' -Encoding Ascii } @($cancelGuest) | Out-Null
            }
            if ((Get-Date) -gt $deadlineHost) { break }
            Start-Sleep -Milliseconds 250
            $job = Get-Job -Id $job.Id
        }
        if ($job.State -ne 'Completed') { Stop-Job -Job $job -ErrorAction SilentlyContinue; $status = 'timed_out'; $reason = 'guest worker job did not complete' }
        else {
            $result = Receive-Job -Job $job | Select-Object -Last 1
            if ($null -eq $result) { $status = 'launch_failed'; $reason = 'guest worker job returned nothing' }
            else {
                $exitCode = [int]$result.exitCode
                if ($cancelObserved) { $status = 'cancelled' }
                elseif ($result.timedOut) { $status = 'timed_out' }
                elseif ($exitCode -eq 0) { $status = 'completed' }
                else { $status = 'launch_failed'; $reason = ('worker exited ' + $exitCode) }
            }
        }
    }
    finally { if ($job) { Remove-Job -Job $job -Force -ErrorAction SilentlyContinue } }
    # Collect only bounded, digest-checkable files: the result descriptor and the declared output.
    $collected = $false
    try {
        $files = Invoke-Guest $vmName $cred {
            param($out, $limit)
            $result = Join-Path $out 'worker-result.json'
            if (-not (Test-Path -LiteralPath $result)) { return @() }
            $entries = @(Get-ChildItem -LiteralPath $out -File | Where-Object { $_.Length -le $limit })
            $payload = @()
            foreach ($entry in $entries) { $payload += [ordered]@{ name = $entry.Name; bytes = [System.Convert]::ToBase64String([System.IO.File]::ReadAllBytes($entry.FullName)) } }
            return $payload
        } @($guestOutput, ($maxOutput + 64KB)) | Select-Object -Last 1
        $allowedNames = @('worker-result.json', 'CANCEL')
        if ($status -eq 'completed' -or $status -eq 'cancelled') {
            $declared = @($files | Where-Object { $allowedNames -notcontains $_.name })
            if ($declared.Count -gt 1) { Fail 'guest output contained undeclared files' }
            if ($declared.Count -eq 1) {
                $outputName = [string]$declared[0].name
                if ($outputName -notmatch '^[A-Za-z0-9_.@+-]{1,180}$') { Fail 'declared output name is invalid' }
            }
        }
        foreach ($entry in $files) {
            if ($allowedNames -contains $entry.name -and $status -ne 'completed' -and $status -ne 'cancelled') { continue }
            $bytes = [System.Convert]::FromBase64String([string]$entry.bytes)
            if ($entry.name -eq 'worker-result.json') { if ($bytes.Length -gt $script:MaxResultBytes) { Fail 'worker result is oversized' } }
            elseif ($entry.name -ne 'CANCEL') { if ($bytes.Length -gt $maxOutput) { Fail 'declared output is oversized' } }
            if ($entry.name -eq 'CANCEL') { continue }
            [System.IO.File]::WriteAllBytes((Join-Path $outputDir $entry.name), $bytes)
        }
        $collected = $true
    }
    catch { $collected = $false; $reason = 'output collection failed: ' + $_.Exception.Message.Substring(0, [Math]::Min(120, $_.Exception.Message.Length)) }
    if (-not $collected -and $status -eq 'completed') { $status = 'blocked' }
    # Guest teardown: remove every guest-side transfer artifact and verify absence.
    $cleanup = 'not-verified'
    try {
        Invoke-Guest $vmName $cred { param($dir) if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction Stop } } @($guestTransfer) | Out-Null
        $absent = Invoke-Guest $vmName $cred { param($dir) return (-not (Test-Path -LiteralPath $dir)) } @($guestTransfer) | Select-Object -Last 1
        if ($absent) { $cleanup = 'verified' }
    }
    catch { $cleanup = 'not-verified' }
    return [ordered]@{ status = $status; exitCode = $exitCode; durationMs = [int64]((Get-Date) - $started).TotalMilliseconds; guestTransferCleanup = $cleanup; reason = $reason }
}

function Invoke-Teardown($request, [System.Management.Automation.PSCredential]$cred) {
    $guestTransfer = Assert-GuestPath $request.guestTransferDir 'guestTransferDir'
    Invoke-Guest ([string]$request.vmName) $cred { param($dir) if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction Stop } } @($guestTransfer) | Out-Null
}

function Write-Result([ordered] $result) {
    $json = $result | ConvertTo-Json -Compress -Depth 8
    if ($json.Length -gt 24000) { $json = '{"ok":"false","error":"result is too large"}' }
    [Console]::Out.WriteLine('RYZE_HYPERV_RESULT:' + $json)
}

$payload = [ordered]@{ ok = 'false'; error = 'not-started' }
try {
    $request = Read-StrictRequest $RequestFile
    $cred = Get-CredentialFromFile ([string]$request.credentialFile)
    switch ([string]$request.action) {
        'Verify' { $facts = Invoke-Verify $request $cred; Write-Result ([ordered]@{ ok = 'true'; facts = $facts }); break }
        'PrepareProtected' { Invoke-PrepareProtected $request $cred; Write-Result ([ordered]@{ ok = 'true' }); break }
        'Teardown' { Invoke-Teardown $request $cred; Write-Result ([ordered]@{ ok = 'true' }); break }
        'Run' { $result = Invoke-Run $request $cred; Write-Result ([ordered]@{ ok = 'true'; status = $result.status; exitCode = $result.exitCode; durationMs = $result.durationMs; guestTransferCleanup = $result.guestTransferCleanup; reason = $result.reason }); break }
        default { Fail 'unknown action' }
    }
    exit 0
}
catch {
    $message = $_.Exception.Message
    if ($message.Length -gt 240) { $message = $message.Substring(0, 240) }
    [Console]::Out.WriteLine('RYZE_HYPERV_RESULT:' + (@{ ok = 'false'; error = $message } | ConvertTo-Json -Compress))
    exit 1
}
