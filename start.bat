@echo off
cd /d "%~dp0"
title Memora System Server
start "" http://localhost:3000
:loop
node server.js
if errorlevel 42 (
    echo Restarting Memora after update...
    timeout /t 1 /nobreak >nul
    goto loop
)
pause
