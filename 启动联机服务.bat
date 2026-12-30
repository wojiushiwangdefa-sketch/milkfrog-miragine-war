@echo off
chcp 65001 >nul
title 奶蛙米拉奇战记 - 局域网联机服务
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js ^(https://nodejs.org/^)
  pause
  exit /b 1
)
echo 正在启动奶蛙米拉奇战记局域网联机服务...
start "" http://localhost:3000
node server.js
pause
