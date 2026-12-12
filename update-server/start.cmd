@echo off
setlocal DisableDelayedExpansion
set "NODE=node.exe"
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
"%NODE%" "%~dp0server.cjs"
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo Check Node.js 22+ in PATH or runtime\node.exe and the configured host and port.
  pause
)
exit /b %RC%
