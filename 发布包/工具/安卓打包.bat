@echo off
chcp 936 >nul
setlocal enabledelayedexpansion
title 两小只摄影 - 安卓打包

REM 用法：双击运行；或命令行 安卓打包.bat nopause
cd /d "%~dp0..\.."
set "ROOT=%CD%\"
set "SRC=%ROOT%FastAPP_Merchant"
set "BUILD=C:\qtna-apk-build"
set "OUT=%ROOT%发布包\03-安卓端"

if not exist "%SRC%\package.json" ( echo [x] 找不到 FastAPP_Merchant，请在仓库根目录运行 & pause & exit /b 1 )
if exist "D:\Android\jdk17\jdk17.0.21_1\bin\java.exe" set "JAVA_HOME=D:\Android\jdk17\jdk17.0.21_1"
if "%JAVA_HOME%"=="" set "JAVA_HOME=D:\Android\jdk17\jdk17.0.21_1"
set "PATH=%JAVA_HOME%\bin;%PATH%"
if "%ANDROID_HOME%"=="" set "ANDROID_HOME=D:\Android\Sdk"
if not exist "%JAVA_HOME%\bin\java.exe" ( echo [x] 找不到 JDK17：%JAVA_HOME% & echo     先装好 JDK17 或设置 JAVA_HOME & pause & exit /b 1 )
if not exist "%ANDROID_HOME%\platform-tools" ( echo [x] 找不到 Android SDK：%ANDROID_HOME% & echo     需要 platform-tools / platforms;android-35 / build-tools;35.0.0 & pause & exit /b 1 )

echo [1/5] 复制源码到短路径 %BUILD% （避免括号路径 + 260 字符限制）
robocopy "%SRC%" "%BUILD%" /MIR /XD node_modules android dist .expo /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 ( echo [x] 复制失败 & pause & exit /b 1 )
cd /d "%BUILD%"

echo [2/5] 安装依赖（优先离线 store D:\\.pnpm-store\\v11）
call pnpm install --offline --store-dir D:\\.pnpm-store\\v11
if errorlevel 1 (
  echo     离线失败，改在线安装 ...
  call pnpm install
  if errorlevel 1 ( echo [x] 依赖安装失败 & pause & exit /b 1 )
)

echo [3/5] expo prebuild
call node node_modules\expo\bin\cli prebuild -p android --clean
if errorlevel 1 ( echo [x] prebuild 失败 & pause & exit /b 1 )

echo [4/5] 补丁 android 配置
call node scripts\patch-android.mjs
if errorlevel 1 ( echo [x] 补丁失败 & pause & exit /b 1 )

echo [5/5] Gradle 打包（首次 5~15 分钟）
cd /d "%BUILD%\android"
call gradlew.bat assembleRelease --no-daemon
if errorlevel 1 ( echo [x] 打包失败，看上面的日志 & pause & exit /b 1 )

set "APK=%BUILD%\android\app\build\outputs\apk\release\app-release.apk"
if not exist "%APK%" ( echo [x] 没找到产物 %APK% & pause & exit /b 1 )
cd /d "%BUILD%"
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "VER=%%v"
if not exist "%OUT%" mkdir "%OUT%"
copy /y "%APK%" "%OUT%\安卓-两小只摄影-!VER!.apk" >nul
echo.
echo ==== 完成：%OUT%\安卓-两小只摄影-!VER!.apk ====
if not "%1"=="nopause" pause
endlocal
