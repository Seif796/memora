@echo off
cd /d "%~dp0"
title Memora App

start "" /b cmd /c "timeout /t 2 /nobreak >nul && (if exist \"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe\" (start \"\" \"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe\" --app=http://localhost:3000 --window-size=1080,760) else if exist \"%ProgramFiles%\Google\Chrome\Application\chrome.exe\" (start \"\" \"%ProgramFiles%\Google\Chrome\Application\chrome.exe\" --app=http://localhost:3000 --window-size=1080,760) else (start \"\" http://localhost:3000))"

:loop
node server.js
if errorlevel 42 (
    echo Restarting Memora after update...
    timeout /t 1 /nobreak >nul
    goto loop
)
pause
