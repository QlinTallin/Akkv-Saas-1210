@echo off
chcp 65001 >nul
title 两小只摄影 - 工作台
cd /d "%~dp0FastAPP_Console"

echo 正在启动前端（第一次可能要十几秒）...
start "两小只-前端服务" cmd /k node node_modules\vite\bin\vite.js --host 0.0.0.0 --port 5173

echo 等待服务起来...
timeout /t 6 >nul
start "" http://127.0.0.1:5173/

echo.
echo 已打开 http://127.0.0.1:5173/
echo 关掉那个黑窗口就等于关掉服务。
pause
