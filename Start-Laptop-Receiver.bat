@echo off
cd /d "%~dp0"
title Memora Laptop Receiver
if exist "%~dp0node.exe" (
    "%~dp0node.exe" laptop-receiver.js
) else (
    node laptop-receiver.js
)
pause
