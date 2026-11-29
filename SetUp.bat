@echo off
cd /d "%~dp0"
title Memora Setup & Launcher

if exist "%~dp0Memora.exe" (
    start "" "%~dp0Memora.exe"
    exit /b 0
)

:loop
if exist "%~dp0node.exe" (
    "%~dp0node.exe" server.js
) else (
    where node >nul 2>&1
    if errorlevel 1 (
        echo Node.js not found! Put node.exe in this folder or install Node.js.
        pause
        exit /b 1
    )
    node server.js
)
if "%errorlevel%"=="42" (
    echo Restarting Memora after update...
    timeout /t 1 /nobreak >nul
    goto loop
)
pause
