@echo off
setlocal
set "SCRIPT=%~dp0scripts\windows\Manage-KoboldCpp.ps1"
if not exist "%SCRIPT%" (
  echo KoboldCpp manager script was not found: "%SCRIPT%"
  exit /b 2
)
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%SCRIPT%" %*
exit /b %ERRORLEVEL%
