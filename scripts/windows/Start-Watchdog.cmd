@echo off
setlocal
set "INSTALL_DIR=%~dp0..\.."
for %%I in ("%INSTALL_DIR%") do set "INSTALL_DIR=%%~fI"
py.exe -3.12 "%INSTALL_DIR%\watchdog\ryze_watchdog.py" --install-dir "%INSTALL_DIR%"
exit /b %ERRORLEVEL%
