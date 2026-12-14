@echo off
chcp 936 >nul
cd /d "%~dp0"
echo 当前分支提交 + 打版本标签（不切分支）。
echo.
set /p VER=输入版本号（如 v1.0.1）：
if "%VER%"=="" goto end
git add -A
git commit -m "release %VER%" 2>nul
git tag -a %VER% -m "release %VER%"
if errorlevel 1 echo [x] 打标签失败（标签可能已存在）
echo.
echo 完成。推 GitHub 需要你自己执行（代理开了之后）：
echo     git push origin main --tags
git --no-pager log --oneline -3
:end
pause
