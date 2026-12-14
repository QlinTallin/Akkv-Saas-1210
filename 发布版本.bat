@echo off
cd /d "%~dp0"
echo 这个脚本会在当前分支上提交并打一个版本标签（不动分支）。
echo 只在"这一版测过、能跑"的时候用。
echo.
set /p VER=输入版本号（例如 v1.0.1）：
if "%VER%"=="" goto end
git add -A
git commit -m "发布 %VER%" 2>nul
git tag -a %VER% -m "发布 %VER%"
if errorlevel 1 echo [x] 打标签失败（可能是标签已存在）
echo.
echo 完成。开了代理后推上去：
echo     git push origin main --tags
git --no-pager log --oneline -3
:end
pause
