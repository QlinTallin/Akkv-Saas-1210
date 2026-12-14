@echo off
chcp 936 >nul
cd /d "%~dp0"
echo Commit and tag current branch. No branch switching.
echo.
set /p VER=Version to tag ^(e.g. v1.0.1^): 
if "%VER%"=="" goto end
git add -A
git commit -m "release %VER%" 2>nul
git tag -a %VER% -m "release %VER%"
if errorlevel 1 echo [x] tag failed ^(may already exist^)
echo.
echo Done. Push later with: git push origin main --tags
git --no-pager log --oneline -3
:end
pause
