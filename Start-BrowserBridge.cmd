@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\Start-BrowserBridge.ps1"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if not "%EXIT_CODE%"=="0" echo Browser Bridge failed to start. Review the PowerShell error above.
pause
exit /b %EXIT_CODE%
