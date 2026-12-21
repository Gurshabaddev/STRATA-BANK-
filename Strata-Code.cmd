@echo off
setlocal
cd /d "%~dp0"
set "STRATA_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if exist "%STRATA_NODE%" (
 "%STRATA_NODE%" scripts\code.mjs
) else (
 node scripts\code.mjs
)
pause
endlocal
