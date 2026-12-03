@echo off
chcp 65001 >nul
cd /d "%~dp0"
for /f "tokens=1-3 delims=/ " %%a in ("%date%") do set D=%%c-%%a-%%b
for /f "tokens=1-2 delims=:." %%a in ("%time%") do set T=%%a:%%b
set MSG=%*
if "%MSG%"=="" set MSG=保存进度 %D% %T%
git add -A
git commit -m "%MSG%"
echo.
echo 已保存。当前分支：
git branch --show-current
echo.
echo 最近三次提交：
git log --oneline -3
pause
