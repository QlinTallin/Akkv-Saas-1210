@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ============================================
echo  一键出包（前端 + 桌面端安装包）
echo ============================================
echo.

if not exist "FastAPP_Console\package.json" (
  echo [x] 找不到 FastAPP_Console，确认在仓库根目录运行
  pause & exit /b 1
)

cd /d "%~dp0FastAPP_Console"

if not exist "node_modules\vite\bin\vite.js" (
  echo [1/3] 装依赖（第一次会慢）...
  npm install || goto :fail
) else (
  echo [1/3] 依赖已就位
)

echo [2/3] 构建前端 ...
node node_modules\vite\bin\vite.js build || goto :fail
findstr /C:"192.168.100.249" dist\assets\*.js >nul
if errorlevel 1 (
  echo [warn] 前端产物里没找到服务器 IP，确认 .env.production
) else (
  echo       OK: API ip found
)

echo [3/3] 打包桌面端（第一次 5-15 分钟，之后 1 分钟内）...
call "%APPDATA%\npm\tauri.cmd" build || goto :fail

set "SETUP=src-tauri\target\release\bundle\nsis\两小只摄影_0.1.0_x64-setup.exe"
if not exist "%SETUP%" (
  echo [x] 没找到安装包，看看上面的 tauri 输出
  goto :fail
)

for /f "tokens=1-3 delims=/ " %%a in ('date /t') do set TODAY=%%a%%b%%c
copy /y "%SETUP%" "..\发布包\桌面端-两小只摄影-%TODAY%.exe" >nul
echo.
echo ============================================
echo  完成
echo  安装包: %CD%\..\发布包\桌面端-两小只摄影-%TODAY%.exe
echo  免安装: %CD%\src-tauri\target\release\qtna-workbench.exe
echo ============================================
echo.
echo 记得在仓库根目录 git add -A 提交一次，别让代码和包对不上。
pause
exit /b 0

:fail
echo.
echo [x] 出错了，把上面的最后 20 行发给 AI
pause
exit /b 1
