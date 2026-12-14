@echo off
cd /d "%~dp0"
set "MSG=%*"
if "%MSG%"=="" set "MSG=保存进度"
git add -A
git commit -m "%MSG%" 2>nul
if errorlevel 1 echo （没有新的改动，或提交被拒）
echo.
echo 最近三次提交：
git --no-pager log --oneline -3
pause
