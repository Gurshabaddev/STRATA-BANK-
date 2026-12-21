@echo off
setlocal
cd /d "%~dp0"
set "STRATA_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%STRATA_NODE%" set "STRATA_NODE=node"
"%STRATA_NODE%" scripts\deploy.mjs
if errorlevel 1 (
 echo Deployment did not finish. The previous error explains the failed check.
 pause
 exit /b 1
)
echo Strata Bank is running in Docker. See docs\deployment.md for the four HTTPS addresses.
pause
endlocal
