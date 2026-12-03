@echo off
chcp 65001 >nul
title QTNA - build frontend
cd /d "%~dp0FastAPP_Console"
echo [1/3] cwd = %CD%
echo [2/3] checking vite ...
if not exist "node_modules\vite\bin\vite.js" (
  echo vite not found, installing deps ...
  call npm install
)
echo [3/3] building ...
node node_modules\vite\bin\vite.js build
echo.
echo ==== done. check dist\assets for the API ip ====
findstr /C:"192.168.100.249" dist\assets\*.js >nul && echo OK: API ip found || echo WARN: API ip NOT found
pause
