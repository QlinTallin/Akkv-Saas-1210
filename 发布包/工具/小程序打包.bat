@echo off
chcp 936 >nul
title 两小只摄影 - 打包小程序
cd /d "%~dp0..\..\FastAPP_New"
echo [1/3] 当前目录 = %CD%
echo [2/3] 构建小程序（weapp）...
call node node_modules\@tarojs\cli\bin\taro build --type weapp
if errorlevel 1 ( echo [x] 小程序构建失败 & pause & exit /b 1 )
echo [3/3] 压缩到 发布包\02-小程序 ...
for /f %%d in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd"') do set D=%%d
if not exist "..\发布包\02-小程序" mkdir "..\发布包\02-小程序"
tar.exe -a -c -f "%TEMP%\qtna-mini.zip" -C dist .
if errorlevel 1 ( echo [x] 压缩失败 & pause & exit /b 1 )
move /y "%TEMP%\qtna-mini.zip" "..\发布包\02-小程序\小程序-两小只摄影-%D%.zip" >nul
if errorlevel 1 ( echo [x] 压缩失败 & pause & exit /b 1 )
echo.
echo ==== 完成：发布包\02-小程序\小程序-两小只摄影-%D%.zip ====
pause
