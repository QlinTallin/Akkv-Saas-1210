@echo off
chcp 65001 >nul
cd /d "%~dp0FastAPP_Merchant"
set EXPO_PUBLIC_API_BASE=http://192.168.100.249:3000
set REACT_NATIVE_PACKAGER_HOSTNAME=192.168.100.238
echo.
echo ==========================================================
echo   两小只摄影 - 商家端（安卓调试）
echo.
echo   二维码扫不上就手动输入（Expo Go 首页 - Enter URL manually）:
echo.
echo        exp://192.168.100.238:8081
echo.
echo   接口: %EXPO_PUBLIC_API_BASE%
echo ==========================================================
echo.
call npx expo start --lan --clear
pause
