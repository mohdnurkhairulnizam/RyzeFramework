@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\Setup-BrowserBridge.ps1"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if not "%EXIT_CODE%"=="0" echo Browser Bridge setup failed. Review the PowerShell error above.
if "%EXIT_CODE%"=="0" echo Browser Bridge dependencies are ready. Place browser_bridge.py in %%LOCALAPPDATA%%\RyzeFramework\browser-bridge before starting.
pause
exit /b %EXIT_CODE%
