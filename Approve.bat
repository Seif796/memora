@echo off
rem Phone approval gate for ANY Memora .bat, in any folder (desktop, USB, anywhere).
rem Put this file next to usb-security.ps1 (and Secert\phone-url.txt).
rem Use it at the top of another .bat:
rem     call "%~dp0Approve.bat" "MyFile.bat" || exit /b 1
rem Approve on Telegram = continue. Deny / no answer / error = exit code 1.
setlocal
set "WHO=%~1"
if "%WHO%"=="" set "WHO=Memora"
if not exist "%~dp0usb-security.ps1" (
    echo [DENIED] usb-security.ps1 is missing next to Approve.bat. Access refused.
    pause
    exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0usb-security.ps1" -Mode Verify -TargetRoot "%~dp0." -Launcher "%WHO%"
if errorlevel 1 (
    echo.
    pause
    exit /b 1
)
exit /b 0
