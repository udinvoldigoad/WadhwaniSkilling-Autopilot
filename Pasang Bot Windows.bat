@echo off
setlocal
title Pasang Bot Wadhwani - Windows
cd /d "%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1" %*
set "RC=%ERRORLEVEL%"

echo.
if not "%RC%"=="0" (
  echo Instalasi belum selesai. Baca pesan di atas, lalu jalankan ulang file ini.
)
pause
exit /b %RC%
