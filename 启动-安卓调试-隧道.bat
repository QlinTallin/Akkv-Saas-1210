@echo off
chcp 65001 >nul
cd /d "%~dp0FastAPP_Merchant"
set EXPO_PUBLIC_API_BASE=http://192.168.100.249:3000
call set REACT_NATIVE_PACKAGER_HOSTNAME=192.168.100.238

echo ============================================
echo   安卓调试 - 隧道模式（手机不在同一 WiFi 时用）
echo ============================================
echo.
echo 隧道模式依赖 @expo/ngrok，它需要联网下载，国内经常失败。
echo 失败不影响使用：**手机和电脑连同一个 WiFi 时，直接用「启动-安卓调试.bat」的 LAN 模式**，
echo 更快、更稳，也不需要 ngrok。
echo.
echo 先检查 ngrok 是否可用……
call npx --no-install @expo/ngrok --version >nul 2>&1
if errorlevel 1 (
  echo [提示] 本机没有 @expo/ngrok，正在尝试安装到全局……
  call npm install --global @expo/ngrok@4.1.0
  call npx --no-install @expo/ngrok --version >nul 2>&1
  if errorlevel 1 (
    echo.
    echo [失败] ngrok 装不上（多为网络问题）。已自动回退到 LAN 模式。
    echo         手机请连同一个 WiFi，然后扫下面出现的二维码 / 手输 exp://192.168.100.238:8081
    echo.
    pause
    call npx expo start --lan --clear
    goto :end
  )
)

echo 隧道已就绪，启动中（第一次会稍慢）……
call npx expo start --tunnel --clear
:end
pause
