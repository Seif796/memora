@echo off
cd /d "%~dp0"
title Memora Setup & Launcher

if exist "%~dp0node.exe" goto start_app
where node >nul 2>&1
if not errorlevel 1 goto start_app
if exist "%ProgramFiles%\nodejs\node.exe" (
    set "PATH=%ProgramFiles%\nodejs;%PATH%"
    goto start_app
)

echo Node.js not found. Installing Node.js LTS automatically...
winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
if exist "%ProgramFiles%\nodejs\node.exe" (
    set "PATH=%ProgramFiles%\nodejs;%PATH%"
) else (
    echo Please install Node.js from https://nodejs.org and re-run SetUp.bat
    pause
    exit /b 1
)

:start_app
if exist "%~dp0Memora.exe" (
    start "" "%~dp0Memora.exe"
    exit /b 0
)

:loop
if exist "%~dp0node.exe" (
    "%~dp0node.exe" server.js
) else (
    node server.js
)
if "%errorlevel%"=="42" (
    echo Restarting Memora after update...
    timeout /t 1 /nobreak >nul
    goto loop
)
pause
