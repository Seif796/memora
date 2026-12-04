@echo off
cd /d "%~dp0"
title Memora USB Security Vault
color 0A
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0usb-security.ps1" -Mode Menu -TargetRoot "%~dp0." -Launcher "3-USB-Security-Vault.bat"
if errorlevel 1 (
    echo.
    pause
)
