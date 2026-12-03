@echo off
chcp 65001 >nul
title QTNA - build desktop (tauri)
cd /d "%~dp0FastAPP_Console"
echo [1/3] cwd = %CD%
if not exist "src-tauri\tauri.conf.json" (
  echo ERROR: src-tauri missing. tell the agent.
  pause & exit /b 1
)
echo [2/3] building frontend first ...
node node_modules\vite\bin\vite.js build
if errorlevel 1 ( echo frontend build failed & pause & exit /b 1 )
echo [3/3] tauri build ... first run may take 5-15 min
tauri build
echo.
echo ==== done. packages are under src-tauri\target\release\bundle ====
pause
