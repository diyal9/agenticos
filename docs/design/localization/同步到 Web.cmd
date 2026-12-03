@echo off
setlocal
chcp 65001 >nul
set PYTHONUTF8=1
python -X utf8 "%~dp0..\..\..\scripts\sync_web_translations.py"
if errorlevel 1 (
  echo Sync failed. See the message above.
  pause
  exit /b 1
)
pause
