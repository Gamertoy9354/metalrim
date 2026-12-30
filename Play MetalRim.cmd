@echo off
setlocal
title MetalRim - Game Server
cd /d "%~dp0" || exit /b 1
echo Starting MetalRim...
where node.exe >nul 2>&1
if errorlevel 1 (
  echo MetalRim needs Node.js. Install Node.js LTS from https://nodejs.org/
  goto failed
)
if not exist "node_modules\vite\package.json" (
  echo Installing the game's dependencies for the first launch...
  call npm.cmd install
  if errorlevel 1 goto failed
)
node.exe "tools\play-server.mjs" %*
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo MetalRim could not start. See the message above.
pause
exit /b 1
