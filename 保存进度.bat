@echo off
chcp 936 >nul
cd /d "%~dp0"
set "MSG=%*"
if "%MSG%"=="" set "MSG=save progress"
git add -A
git commit -m "%MSG%" 2>nul
if errorlevel 1 echo (nothing to commit, or rejected)
echo.
echo last 3 commits:
git --no-pager log --oneline -3
pause
