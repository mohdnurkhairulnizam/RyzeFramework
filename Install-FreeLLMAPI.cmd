@echo off
setlocal
pushd "%~dp0"
set "SCRIPT=%~dp0scripts\windows\Manage-FreeLLMAPI.ps1"
if not exist "%SCRIPT%" (
  echo FreeLLMAPI sidecar manager was not found: "%SCRIPT%"
  popd
  exit /b 2
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" -Action Install
if errorlevel 1 (
  echo.
  echo FreeLLMAPI sidecar installation failed. Review the diagnostic output above.
  popd
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" -Action Verify
set "RESULT=%ERRORLEVEL%"
echo.
if "%RESULT%"=="0" echo FreeLLMAPI sidecar is installed. Configure its unified gateway key in Ryze Settings after first run.
popd
exit /b %RESULT%
