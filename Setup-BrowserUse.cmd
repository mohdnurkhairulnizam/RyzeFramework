@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\Install-BrowserUse.ps1"
if errorlevel 1 exit /b %errorlevel%
echo.
echo Browser Use is installed. Start or restart Ryze so OpenCode loads all Browser Use MCP tools.
pause
