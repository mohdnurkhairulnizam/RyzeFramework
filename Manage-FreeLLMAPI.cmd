@echo off
setlocal
pushd "%~dp0"
set "SCRIPT=%~dp0scripts\windows\Manage-FreeLLMAPI.ps1"
if not exist "%SCRIPT%" (
  echo FreeLLMAPI sidecar manager was not found: "%SCRIPT%"
  popd
  exit /b 2
)
set "ACTION=%~1"
if "%ACTION%"=="" set "ACTION=Status"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" -Action "%ACTION%" %2 %3 %4 %5
set "RESULT=%ERRORLEVEL%"
popd
exit /b %RESULT%
