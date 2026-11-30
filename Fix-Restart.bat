@echo off
cd /d "%~dp0"
title Memora Fix & Restart
echo Stopping stuck Memora and Node processes...
taskkill /f /im Memora.exe >nul 2>&1
taskkill /f /im node.exe >nul 2>&1
timeout /t 1 /nobreak >nul
echo Starting Memora fresh...
start "" "%~dp0SetUp.bat"
