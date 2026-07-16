@echo off
chcp 65001 >nul
title 家庭收纳 - 本地预览
echo.
echo   正在启动本地预览服务器...
echo   请勿关闭本窗口。用浏览器访问下面的地址：
echo.
echo      本机预览:   http://localhost:8000
echo.
echo   手机预览：先运行 ipconfig 查看电脑的 IPv4 地址，
echo   手机连同一个 WiFi，用浏览器访问  http://电脑IP:8000
echo.
echo   关闭预览：直接关掉本窗口即可。
echo ============================================================
echo.
cd /d "%~dp0.."
start "" http://localhost:8000
python -m http.server 8000
pause
