@echo off
cd /d "%~dp0"
node --env-file-if-exists=.env start.mjs
if not errorlevel 1 exit /b 0
pause
