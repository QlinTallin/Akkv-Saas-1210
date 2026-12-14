@echo off
chcp 936 >nul
cd /d "%~dp0..\..\FastAPP_Merchant"
set EXPO_PUBLIC_API_BASE=http://192.168.100.249:3000
set REACT_NATIVE_PACKAGER_HOSTNAME=192.168.100.238
echo.
echo ==========================================================
echo   两小只摄影 - 商家端（安卓调试）
echo.
echo   二维码扫不上就手动输入（Expo Go - Enter URL manually）:
echo        exp://192.168.100.238:8081
echo   接口: %EXPO_PUBLIC_API_BASE%
echo ==========================================================
echo.
call npx expo start --lan --clear
pause
