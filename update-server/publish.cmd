@echo off
setlocal DisableDelayedExpansion
set "NODE=node.exe"
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
if not "%~3"=="" goto invalid
if "%~1"=="" goto invalid
if "%~2"=="" (
  "%NODE%" "%~dp0release.cjs" drag "%~1"
) else (
  "%NODE%" "%~dp0release.cjs" drag "%~1" "%~2"
)
set "RC=%ERRORLEVEL%"
pause
exit /b %RC%
:invalid
echo Drop one JS and/or one ZIP file onto publish.cmd.
pause
exit /b 1
