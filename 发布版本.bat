@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 这个脚本会把 dev 分支合并到 main，并打一个版本号。
echo 只在"这一版测过、能跑"的时候用。
echo.
set /p VER=输入版本号（例如 v0.9.1）：
if "%VER%"=="" goto :eof
git add -A
git commit -m "发布 %VER%" 2>nul
git checkout main
git merge dev --no-ff -m "合并 dev 到 main：%VER%"
git tag -a %VER% -m "发布 %VER%"
git checkout dev
echo.
echo 完成。当前在 dev，main 已更新到 %VER%。
git log --oneline -3
pause
