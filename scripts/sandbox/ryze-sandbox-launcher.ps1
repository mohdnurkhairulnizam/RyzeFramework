#requires -Version 5
<#
Ryze Windows verified sandbox launcher (Stage 3 WS2/WS6 security primitive).

Launches one command inside a genuine Windows OS boundary that does not require
administrator rights:

  * AppContainer security capabilities (PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES
    with a derived AppContainer SID and zero capabilities). Windows therefore
    enforces, for the process and every descendant (they inherit the token):
      - default-deny filesystem access (only explicit AppContainer-SID ACL grants
        are reachable; the user's own token is not part of the access check),
      - no network access (no internetClient capability => WFP blocks outbound
        and inbound network, including loopback),
      - no access to registry/user-profile secrets that are not granted.
  * A Windows Job Object with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE. The job handle
    lives only in this launcher process, so when the launcher exits for any
    reason (normal exit, crash, or Ryze killing it on cancellation) the whole
    descendant tree is terminated by the kernel.

Usage:
  powershell -NoProfile -ExecutionPolicy Bypass -File ryze-sandbox-launcher.ps1 -RequestFile <json>

Request JSON:
  { command, args[], cwd, env{}, readOnlyPaths[], writablePaths[], timeoutMs,
    stdoutFile, stderrFile, appContainerName }

Result JSON is written to stdout (single line, prefix RYZE_SANDBOX_RESULT:).
Exit codes: 0 = child completed (see exitCode in result), 64 = bad request,
70 = launcher failure.
#>
param(
  [Parameter(Mandatory = $true)][string]$RequestFile
)

$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class RyzeSandboxNative
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO
    {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct STARTUPINFOEX
    {
        public STARTUPINFO StartupInfo; public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SECURITY_CAPABILITIES
    {
        public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SECURITY_ATTRIBUTES
    {
        public int nLength; public IntPtr lpSecurityDescriptor; public int bInheritHandle;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct IO_COUNTERS
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION
    {
        public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId;
    }

    const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    const uint CREATE_SUSPENDED = 0x00000004;
    const uint CREATE_NO_WINDOW = 0x08000000;
    const int PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x00020009;
    const int PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x00020002;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    const uint JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION = 0x00000400;
    const uint JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 0x00000008;
    const int JobObjectExtendedLimitInformation = 9;
    const uint WAIT_TIMEOUT = 258;
    const uint WAIT_FAILED = 0xFFFFFFFF;
    const uint GENERIC_READ = 0x80000000;
    const uint GENERIC_WRITE = 0x40000000;
    const uint FILE_SHARE_READ = 1, FILE_SHARE_WRITE = 2;
    const uint CREATE_ALWAYS = 2;
    const uint FILE_ATTRIBUTE_NORMAL = 0x80;

    [DllImport("userenv.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern int DeriveAppContainerSidFromAppContainerName(string appContainerName, out IntPtr sid);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr stringSid);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int length);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr prevValue, IntPtr returnSize);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string appName, StringBuilder commandLine, IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint creationFlags, IntPtr environment, string currentDirectory, ref STARTUPINFOEX startupInfo, out PROCESS_INFORMATION processInfo);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr process, uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFile(string name, uint access, uint share, ref SECURITY_ATTRIBUTES attributes, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr memory);

    [DllImport("userenv.dll", SetLastError = false, CharSet = CharSet.Unicode)]
    static extern int CreateAppContainerProfile(string name, string displayName, string description, IntPtr capabilities, uint capabilityCount, out IntPtr sid);
    [DllImport("userenv.dll", SetLastError = false, CharSet = CharSet.Unicode)]
    static extern int DeleteAppContainerProfile(string name);

    public static void DeleteProfile(string name)
    {
        int hr = DeleteAppContainerProfile(name);
        if (hr < 0) throw new Exception("DeleteAppContainerProfile failed: 0x" + hr.ToString("X8"));
    }

    public static string SidForName(string name)
    {
        IntPtr sid;
        // An AppContainer must have a registered profile; CreateProcess otherwise fails with ERROR_FILE_NOT_FOUND.
        int create = CreateAppContainerProfile(name, "Ryze " + name, "Ryze governed OS sandbox (no capabilities)", IntPtr.Zero, 0, out sid);
        if (create == unchecked((int)0x800700B7)) { // HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS)
            int hr = DeriveAppContainerSidFromAppContainerName(name, out sid);
            if (hr < 0) throw new Exception("DeriveAppContainerSidFromAppContainerName failed: 0x" + hr.ToString("X8"));
        } else if (create < 0) {
            throw new Exception("CreateAppContainerProfile failed: 0x" + create.ToString("X8"));
        }
        IntPtr str;
        if (!ConvertSidToStringSid(sid, out str)) throw new Exception("ConvertSidToStringSid failed: " + Marshal.GetLastWin32Error());
        string result = Marshal.PtrToStringUni(str);
        LocalFree(str);
        return result;
    }

    static string Quote(string value)
    {
        if (value.Length > 0 && value.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return value;
        StringBuilder sb = new StringBuilder("\"");
        int backslashes = 0;
        foreach (char c in value)
        {
            if (c == '\\') { backslashes++; continue; }
            if (c == '"') { sb.Append('\\', backslashes * 2 + 1).Append('"'); backslashes = 0; continue; }
            sb.Append('\\', backslashes).Append(c); backslashes = 0;
        }
        sb.Append('\\', backslashes * 2).Append('"');
        return sb.ToString();
    }

    static IntPtr BuildEnvironment(IDictionary<string, string> env)
    {
        if (env == null) return IntPtr.Zero; // explicit null: inherit launcher environment (diagnostics only)
        StringBuilder sb = new StringBuilder();
        foreach (KeyValuePair<string, string> entry in env)
        {
            if (entry.Key.IndexOf('=') >= 0) throw new Exception("Invalid environment variable name.");
            sb.Append(entry.Key).Append('=').Append(entry.Value).Append('\0');
        }
        sb.Append('\0');
        return Marshal.StringToHGlobalUni(sb.ToString());
    }

    public static Dictionary<string, string> Run(
        string command, string[] args, string cwd, IDictionary<string, string> env,
        int timeoutMs, string stdoutFile, string stderrFile, string appContainerName, uint maxProcesses)
    {
        var result = new Dictionary<string, string>();
        IntPtr sid = IntPtr.Zero, job = IntPtr.Zero, attrList = IntPtr.Zero, envBlock = IntPtr.Zero;
        IntPtr hOut = IntPtr.Zero, hErr = IntPtr.Zero, hStdoutList = IntPtr.Zero, hStderrList = IntPtr.Zero;
        PROCESS_INFORMATION pi = new PROCESS_INFORMATION();
        bool processAssignedToJob = false;
        bool processWaitCompleted = false;
        try
        {
            int hr = DeriveAppContainerSidFromAppContainerName(appContainerName, out sid);
            if (hr < 0) throw new Exception("DeriveAppContainerSidFromAppContainerName failed: 0x" + hr.ToString("X8"));

            SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES();
            sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
            sa.bInheritHandle = 1;
            hOut = CreateFile(stdoutFile, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, ref sa, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
            if (hOut == new IntPtr(-1)) throw new Exception("Cannot create stdout file: " + Marshal.GetLastWin32Error());
            hErr = CreateFile(stderrFile, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, ref sa, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
            if (hErr == new IntPtr(-1)) throw new Exception("Cannot create stderr file: " + Marshal.GetLastWin32Error());
            SetHandleInformation(hOut, 1 /*HANDLE_FLAG_INHERIT*/, 1);
            SetHandleInformation(hErr, 1, 1);

            IntPtr size = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
            attrList = Marshal.AllocHGlobal(size);
            if (!InitializeProcThreadAttributeList(attrList, 2, 0, ref size)) throw new Exception("InitializeProcThreadAttributeList failed: " + Marshal.GetLastWin32Error());
            SECURITY_CAPABILITIES caps = new SECURITY_CAPABILITIES();
            caps.AppContainerSid = sid; caps.Capabilities = IntPtr.Zero; caps.CapabilityCount = 0; caps.Reserved = 0;
            IntPtr capsPtr = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SECURITY_CAPABILITIES)));
            Marshal.StructureToPtr(caps, capsPtr, false);
            if (!UpdateProcThreadAttribute(attrList, 0, new IntPtr(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES), capsPtr, new IntPtr(Marshal.SizeOf(typeof(SECURITY_CAPABILITIES))), IntPtr.Zero, IntPtr.Zero))
                throw new Exception("UpdateProcThreadAttribute(SECURITY_CAPABILITIES) failed: " + Marshal.GetLastWin32Error());
            hStdoutList = Marshal.AllocHGlobal(IntPtr.Size * 2);
            Marshal.WriteIntPtr(hStdoutList, 0, hOut);
            Marshal.WriteIntPtr(hStdoutList, IntPtr.Size, hErr);
            if (!UpdateProcThreadAttribute(attrList, 0, new IntPtr(PROC_THREAD_ATTRIBUTE_HANDLE_LIST), hStdoutList, new IntPtr(IntPtr.Size * 2), IntPtr.Zero, IntPtr.Zero))
                throw new Exception("UpdateProcThreadAttribute(HANDLE_LIST) failed: " + Marshal.GetLastWin32Error());

            StringBuilder cmd = new StringBuilder(Quote(command));
            foreach (string arg in args) cmd.Append(' ').Append(Quote(arg));
            envBlock = BuildEnvironment(env);

            STARTUPINFOEX si = new STARTUPINFOEX();
            si.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
            si.StartupInfo.dwFlags = 0x00000100; // STARTF_USESTDHANDLES
            si.StartupInfo.hStdInput = new IntPtr(-1); // NULL
            si.StartupInfo.hStdOutput = hOut;
            si.StartupInfo.hStdError = hErr;
            si.lpAttributeList = attrList;

            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new Exception("CreateJobObject failed: " + Marshal.GetLastWin32Error());
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
            if (maxProcesses > 0) { limits.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_ACTIVE_PROCESS; limits.BasicLimitInformation.ActiveProcessLimit = maxProcesses; }
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref limits, Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION))))
                throw new Exception("SetInformationJobObject failed: " + Marshal.GetLastWin32Error());

            bool ok = CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, true,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED | CREATE_NO_WINDOW,
                envBlock, cwd, ref si, out pi);
            if (!ok) throw new Exception("CreateProcess(AppContainer) failed: " + Marshal.GetLastWin32Error());
            if (!AssignProcessToJobObject(job, pi.hProcess)) throw new Exception("AssignProcessToJobObject failed: " + Marshal.GetLastWin32Error());
            processAssignedToJob = true;
            if (ResumeThread(pi.hThread) == 0xFFFFFFFF) throw new Exception("ResumeThread failed: " + Marshal.GetLastWin32Error());
            result["pid"] = pi.dwProcessId.ToString();

            uint wait = WaitForSingleObject(pi.hProcess, (uint)Math.Max(1, timeoutMs));
            if (wait == WAIT_TIMEOUT)
            {
                result["timedOut"] = "true";
                if (!TerminateJobObject(job, 1)) throw new Exception("TerminateJobObject failed: " + Marshal.GetLastWin32Error());
                uint terminatedWait = WaitForSingleObject(pi.hProcess, 5000);
                if (terminatedWait != 0) throw new Exception("Timed-out process did not terminate with its Job Object.");
                processWaitCompleted = true;
            }
            else if (wait == WAIT_FAILED) throw new Exception("WaitForSingleObject failed: " + Marshal.GetLastWin32Error());
            else if (wait == 0) processWaitCompleted = true;
            else throw new Exception("WaitForSingleObject returned an unexpected status.");
            uint code;
            if (!GetExitCodeProcess(pi.hProcess, out code)) throw new Exception("GetExitCodeProcess failed: " + Marshal.GetLastWin32Error());
            result["exitCode"] = code.ToString();
            result["appContainerSid"] = SidForName(appContainerName);
            result["ok"] = "true";
            return result;
        }
        catch (Exception error)
        {
            // CreateProcess starts suspended. If assigning it to the Job Object
            // fails, closing its handles would leave an orphaned suspended process
            // outside the job. Terminate the process directly in that case; once
            // assigned, terminate the entire job tree.
            if (!processWaitCompleted && pi.hProcess != IntPtr.Zero)
            {
                if (processAssignedToJob && job != IntPtr.Zero) TerminateJobObject(job, 1);
                else TerminateProcess(pi.hProcess, 1);
                WaitForSingleObject(pi.hProcess, 5000);
            }
            result["ok"] = "false";
            result["error"] = error.Message;
            return result;
        }
        finally
        {
            if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            if (job != IntPtr.Zero) CloseHandle(job); // KILL_ON_JOB_CLOSE terminates the whole tree
            if (attrList != IntPtr.Zero) { DeleteProcThreadAttributeList(attrList); Marshal.FreeHGlobal(attrList); }
            if (envBlock != IntPtr.Zero) Marshal.FreeHGlobal(envBlock);
            if (hStdoutList != IntPtr.Zero) Marshal.FreeHGlobal(hStdoutList);
            if (hOut != IntPtr.Zero && hOut != new IntPtr(-1)) CloseHandle(hOut);
            if (hErr != IntPtr.Zero && hErr != new IntPtr(-1)) CloseHandle(hErr);
        }
    }
}
'@

function Fail([string]$message) {
  $result = @{ ok = 'false'; error = $message }
  Write-Output ('RYZE_SANDBOX_RESULT:' + ($result | ConvertTo-Json -Compress))
  exit 70
}

try {
  if (-not (Test-Path -LiteralPath $RequestFile)) { Fail 'Request file is missing.' }
  $request = Get-Content -LiteralPath $RequestFile -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {
  Fail 'Request file could not be parsed.'
}

$name = [string]$request.appContainerName
if ($name -notmatch '^[A-Za-z0-9._-]{3,64}$') { Fail 'AppContainer name is invalid.' }
$cleanupOnly = $request.cleanupOnly -eq $true
if (-not $cleanupOnly) {
  $command = [string]$request.command
  if (-not $command) { Fail 'Command is missing.' }
  if ($request.args -isnot [System.Array]) { Fail 'Arguments are invalid.' }
  $timeoutMs = [int]$request.timeoutMs
  if ($timeoutMs -lt 1 -or $timeoutMs -gt 1800000) { Fail 'Timeout is out of range.' }
} else {
  $timeoutMs = 1
}

if (-not ('RyzeSandboxNative' -as [type])) {
  Add-Type -TypeDefinition $source -Language CSharp
}

$sid = $null
try { $sid = [RyzeSandboxNative]::SidForName($name) } catch { Fail ('AppContainer SID could not be derived: ' + $_.Exception.Message) }

function Grant-RyzePath([string]$path, [string]$rights) {
  if (-not $path) { return $true }
  $resolved = [System.IO.Path]::GetFullPath($path)
  if (-not (Test-Path -LiteralPath $resolved)) { return $true }
  $item = Get-Item -LiteralPath $resolved -Force
  if ($item.PSIsContainer) {
    $aclArgs = @($resolved, '/grant', "*$sid`:(OI)(CI)$rights", '/T', '/Q', '/C')
  } else {
    $aclArgs = @($resolved, '/grant', "*$sid`:$rights", '/Q', '/C')
  }
  $output = & icacls.exe @aclArgs 2>&1 | Out-String
  $partialFailure = $output -match '(?im)Failed processing\s+[1-9]\d*\s+files?'
  $explicitFailure = $output -match '(?im)(Access is denied|The system cannot find the path specified|No mapping between account names and security IDs)'
  return ($LASTEXITCODE -eq 0 -and -not $partialFailure -and -not $explicitFailure)
}

function Remove-RyzePath([string]$path) {
  if (-not $path) { return $true }
  $resolved = [System.IO.Path]::GetFullPath($path)
  if (-not (Test-Path -LiteralPath $resolved)) { return $true }
  $item = Get-Item -LiteralPath $resolved -Force
  $aclArgs = @($resolved, '/remove:g', "*$sid", '/Q', '/C')
  if ($item.PSIsContainer) { $aclArgs += '/T' }
  $output = & icacls.exe @aclArgs 2>&1 | Out-String
  $partialFailure = $output -match '(?im)Failed processing\s+[1-9]\d*\s+files?'
  $explicitFailure = $output -match '(?im)(Access is denied|The system cannot find the path specified)'
  return ($LASTEXITCODE -eq 0 -and -not $partialFailure -and -not $explicitFailure)
}

function Remove-RyzeSandboxProfile {
  $paths = @($request.readOnlyPaths) + @($request.writablePaths) + @([string]$request.stdoutFile, [string]$request.stderrFile)
  foreach ($candidate in @($paths | Where-Object { $_ } | Select-Object -Unique)) {
    if (-not (Remove-RyzePath ([string]$candidate))) {
      throw 'AppContainer ACL cleanup failed.'
    }
  }
  [RyzeSandboxNative]::DeleteProfile($name)
}

if ($cleanupOnly) {
  try {
    Remove-RyzeSandboxProfile
    Write-Output ('RYZE_SANDBOX_CLEANUP:' + (@{ ok = 'true'; appContainerSid = $sid } | ConvertTo-Json -Compress))
    exit 0
  } catch {
    Write-Output 'RYZE_SANDBOX_CLEANUP:{"ok":"false"}'
    exit 70
  }
}

try {
  # AppContainer tokens are default-deny: grant only the explicit roots.
  $grantedRead = 0; $grantedWrite = 0
  foreach ($p in @($request.readOnlyPaths)) {
    if (-not (Test-Path -LiteralPath ([string]$p))) { throw 'A required read-only sandbox path is missing.' }
    if (-not (Grant-RyzePath ([string]$p) 'RX')) { throw 'A required read-only sandbox ACL grant failed.' }
    $grantedRead++
  }
  foreach ($p in @($request.writablePaths)) {
    if (-not (Test-Path -LiteralPath ([string]$p))) { throw 'A required writable sandbox path is missing.' }
    if (-not (Grant-RyzePath ([string]$p) 'M')) { throw 'A required writable sandbox ACL grant failed.' }
    $grantedWrite++
  }
  foreach ($f in @($request.stdoutFile, $request.stderrFile)) { Grant-RyzePath ([string]$f) 'M' | Out-Null }
} catch {
  $grantFailure = $_.Exception.Message
  try { Remove-RyzeSandboxProfile } catch { }
  Fail ('Sandbox ACL grants failed: ' + $grantFailure)
}

$envDict = New-Object 'System.Collections.Generic.Dictionary[string,string]'
if ($null -eq $request.env) { $envDict = $null }
elseif ($request.env -and $request.env.PSObject) {
  foreach ($prop in $request.env.PSObject.Properties) { $envDict[[string]$prop.Name] = [string]$prop.Value }
}
if ($envDict -and -not $envDict.ContainsKey('PATH')) { $envDict['PATH'] = "$env:SystemRoot\system32;$env:SystemRoot" }
if ($envDict -and -not $envDict.ContainsKey('SystemRoot')) { $envDict['SystemRoot'] = $env:SystemRoot }
# Windows locates the AppContainer package folder under %LOCALAPPDATA%\Packages and fails CreateProcess
# with ERROR_ENVVAR_NOT_FOUND (203) when it is absent. Point it at the sandbox-private writable root.
if ($envDict -and -not $envDict.ContainsKey('LOCALAPPDATA')) {
  $local = @($request.writablePaths | Where-Object { $_ } | Select-Object -First 1)
  if (-not $local.Count) {
    try { Remove-RyzeSandboxProfile } catch { }
    Fail 'LOCALAPPDATA is required for an AppContainer launch and no writable root was provided.'
  }
  $envDict['LOCALAPPDATA'] = [System.IO.Path]::GetFullPath([string]$local[0])
  if (-not $envDict.ContainsKey('USERPROFILE')) { $envDict['USERPROFILE'] = $envDict['LOCALAPPDATA'] }
}

$maxProcesses = 0
if ($request.maxProcesses) { $maxProcesses = [uint32]$request.maxProcesses }

try {
  $result = [RyzeSandboxNative]::Run(
    $command,
    [string[]]@($request.args | ForEach-Object { [string]$_ }),
    [System.IO.Path]::GetFullPath([string]$request.cwd),
    $envDict,
    $timeoutMs,
    [System.IO.Path]::GetFullPath([string]$request.stdoutFile),
    [System.IO.Path]::GetFullPath([string]$request.stderrFile),
    $name,
    $maxProcesses)
} catch {
  $launchFailure = $_.Exception.Message
  try { Remove-RyzeSandboxProfile } catch { }
  Fail ('Sandbox launch failed: ' + $launchFailure)
}
try {
  Remove-RyzeSandboxProfile
} catch {
  $result['ok'] = 'false'
  $result['error'] = 'Sandbox ACL/profile cleanup failed.'
}
Write-Output ('RYZE_SANDBOX_RESULT:' + ($result | ConvertTo-Json -Compress))
if ($result['ok'] -ne 'true') { exit 70 }
exit 0
