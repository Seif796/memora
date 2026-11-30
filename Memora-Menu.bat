@echo off
cd /d "%~dp0"
title Memora All-in-One Control Menu

:menu
cls
echo =========================================
echo          MEMORA CONTROL MENU
echo =========================================
echo  1) Open Memora Desktop App (Memora.exe)
echo  2) Pull Files to Desktop\New (GitHub / Phone)
echo  3) Start USB Auto-Receiver Watcher
echo  4) Sync Receive/ Folder
echo  5) Create Backup Zip on Desktop
echo  6) Fix Stuck Port 3000 & Restart Memora
echo  7) Open Live Website (GitHub Pages)
echo  0) Exit
echo =========================================
set /p choice="Choose an option: "

if "%choice%"=="1" start "" "%~dp0SetUp.bat" & goto menu
if "%choice%"=="2" call "%~dp0Start-Laptop-Receiver.bat" & goto menu
if "%choice%"=="3" start "" "%~dp0Start-USB-Watcher.bat" & goto menu
if "%choice%"=="4" call "%~dp0ReceiveSync.bat" & goto menu
if "%choice%"=="5" call "%~dp0Backup-Memora.bat" & goto menu
if "%choice%"=="6" call "%~dp0Fix-Restart.bat" & goto menu
if "%choice%"=="7" start "" https://seif796.github.io/memora/ & goto menu
if "%choice%"=="0" exit /b 0
goto menu
