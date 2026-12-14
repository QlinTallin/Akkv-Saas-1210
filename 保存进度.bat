@echo off
chcp 936 >nul
cd /d "%~dp0"
set "MSG=%*"
if "%MSG%"=="" set "MSG=save progress"
git add -A
git commit -m "%MSG%" 2>nul
if errorlevel 1 echo （没有新的改动）
echo.
echo 最近三次提交：
git --no-pager log --oneline -3
pause
