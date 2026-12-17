@echo off
REM Builds the Windows installer (IIM Setup.exe) - needs Node.js 22+ and internet access
cd /d "%~dp0desktop"
call npm install
call npm run dist
echo.
echo Done. Installer is in: %~dp0desktop\dist
pause
