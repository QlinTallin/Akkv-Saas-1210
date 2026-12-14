@echo off
chcp 936 >nul
title QTNA - 打包桌面端
cd /d "%~dp0..\..\FastAPP_Console"
echo [1/3] 当前目录 = %CD%
if not exist "src-tauri\tauri.conf.json" ( echo [x] 缺少 src-tauri & pause & exit /b 1 )
echo [2/3] 构建前端 ...
node node_modules\vite\bin\vite.js build
if errorlevel 1 ( echo [x] 前端构建失败 & pause & exit /b 1 )
echo [3/3] Tauri 打包（首次 5~15 分钟）...
call tauri build
if errorlevel 1 ( echo [x] 桌面端打包失败 & pause & exit /b 1 )
echo.
echo ==== 完成：src-tauri\target\release\bundle ====
pause
