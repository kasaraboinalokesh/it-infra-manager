@echo off
title IIM - IT Infra Manager
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Download the LTS version from https://nodejs.org , install it, then run this file again.
  pause
  exit /b 1
)
node -e "process.exit(parseInt(process.versions.node)>=22?0:1)"
if errorlevel 1 (
  echo Your Node.js is too old. Install the current LTS version from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
if not exist "node_modules\express\package.json" (
  echo Installing required files, please wait...
  call npm install --omit=dev
)
if not exist "node_modules\express\package.json" (
  echo.
  echo INSTALL FAILED. Check your internet connection and run this file again.
  pause
  exit /b 1
)
echo.
echo Starting IIM. Keep this window open. Then open http://localhost:3000 in your browser.
echo.
node server.js
pause
