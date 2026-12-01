@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\Test-LiveCorrectionBridge.ps1"
set "RYZE_EXIT=%ERRORLEVEL%"
echo.
if not "%RYZE_EXIT%"=="0" (
  echo LIVE correction bridge test FAILED. Review the diagnostic output above.
) else (
  echo LIVE correction bridge test PASSED.
)
echo.
pause
exit /b %RYZE_EXIT%
