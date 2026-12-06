@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\Test-CorrectionBridge.ps1"
set "RYZE_EXIT=%ERRORLEVEL%"
echo.
if not "%RYZE_EXIT%"=="0" (
  echo Correction bridge smoke test FAILED. Review the diagnostic output above.
) else (
  echo Correction bridge smoke test PASSED.
)
echo.
pause
exit /b %RYZE_EXIT%
