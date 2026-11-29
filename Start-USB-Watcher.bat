@echo off
cd /d "%~dp0"
title Memora USB Auto-Receiver
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0usb-watcher.ps1"
