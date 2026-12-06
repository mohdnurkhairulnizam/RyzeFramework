@echo off
setlocal
set "INSTALL_DIR=%~dp0..\.."
for %%I in ("%INSTALL_DIR%") do set "INSTALL_DIR=%%~fI"
set "WATCHDOG_SCRIPT=%INSTALL_DIR%\watchdog\ryze_watchdog.py"
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $target=[IO.Path]::GetFullPath($env:WATCHDOG_SCRIPT); $found=$false; Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and $_.CommandLine.IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { $found=$true; $id=[int]$_.ProcessId; Stop-Process -Id $id -ErrorAction Stop; Wait-Process -Id $id -Timeout 10 -ErrorAction SilentlyContinue; if (Get-Process -Id $id -ErrorAction SilentlyContinue) { exit 1 } }; if (-not $found) { Write-Output 'Watchdog is not running.' }"
exit /b %ERRORLEVEL%
