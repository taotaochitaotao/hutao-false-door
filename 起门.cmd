@echo off
chcp 65001 >nul
cd /d "%~dp0"
if "%HUTAO_GATE_NO_OPEN%"=="1" (
  node "门卫.mjs" start --port 18790
) else (
  node "门卫.mjs" start --port 18790 --open
)
if errorlevel 1 pause
