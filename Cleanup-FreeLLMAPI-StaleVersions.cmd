@echo off
setlocal
pushd "%~dp0"
set "SCRIPT=%~dp0scripts\windows\Cleanup-FreeLLMAPI-StaleVersions.ps1"
if not exist "%SCRIPT%" (
  echo FreeLLMAPI cleanup script was not found: "%SCRIPT%"
  popd
  exit /b 2
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" %*
set "RESULT=%ERRORLEVEL%"
popd
exit /b %RESULT%
