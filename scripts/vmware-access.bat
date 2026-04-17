@echo off
setlocal EnableExtensions

set "SCRIPT_DIR=%~dp0"
set "PS_BIN="

where pwsh >nul 2>nul
if %ERRORLEVEL% EQU 0 set "PS_BIN=pwsh"

if not defined PS_BIN (
  where powershell >nul 2>nul
  if %ERRORLEVEL% EQU 0 set "PS_BIN=powershell"
)

if not defined PS_BIN (
  >&2 echo Could not find pwsh or powershell in PATH.
  exit /b 1
)

"%PS_BIN%" -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%vmware-access.ps1" %*
exit /b %ERRORLEVEL%
