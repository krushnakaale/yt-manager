@echo off
setlocal
title YT Manager
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\yt-manager.ps1" Restart %*
set "YTM_EXIT=%ERRORLEVEL%"
if not "%YTM_EXIT%"=="0" if not defined YTM_NO_PAUSE pause
exit /b %YTM_EXIT%
