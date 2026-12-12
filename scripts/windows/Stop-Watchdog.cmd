@echo off
setlocal
set "INSTALL_DIR=%~dp0..\.."
for %%I in ("%INSTALL_DIR%") do set "INSTALL_DIR=%%~fI"
set "STOP_SCRIPT=%INSTALL_DIR%\scripts\windows\Stop-Watchdog.ps1"
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%STOP_SCRIPT%" -InstallRoot "%INSTALL_DIR%"
exit /b %ERRORLEVEL%
