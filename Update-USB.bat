@echo off
cd /d "%~dp0"
title Memora USB Updater

echo Downloading latest project from GitHub...
set "TMP_TGZ=%TEMP%\memora_usb_upd.tar.gz"
set "TMP_DIR=%TEMP%\memora_usb_tmp"

if exist "%TMP_TGZ%" del /f /q "%TMP_TGZ%"
if exist "%TMP_DIR%" rmdir /s /q "%TMP_DIR%"
mkdir "%TMP_DIR%"

curl -sL "https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz" -o "%TMP_TGZ%"
if errorlevel 1 (
    echo Failed to download from GitHub. Check your internet connection.
    pause
    exit /b 1
)

tar -xzf "%TMP_TGZ%" -C "%TMP_DIR%"
if errorlevel 1 (
    echo Failed to extract update archive.
    pause
    exit /b 1
)

echo Removing old files (keeping Secert, node.exe, Memora.exe)...
for %%F in ("%~dp0*") do (
    if /i not "%%~nxF"=="node.exe" (
        if /i not "%%~nxF"=="Memora.exe" (
            if /i not "%%~nxF"=="Update-USB.bat" (
                del /f /q "%%F" >nul 2>&1
            )
        )
    )
)
for /d %%D in ("%~dp0*") do (
    if /i not "%%~nxD"=="Secert" (
        if /i not "%%~nxD"=="System Volume Information" (
            rmdir /s /q "%%D" >nul 2>&1
        )
    )
)

echo Copying new files from GitHub...
xcopy "%TMP_DIR%\memora-main\*" "%~dp0" /E /Y /I /Q >nul

del /f /q "%TMP_TGZ%" >nul 2>&1
rmdir /s /q "%TMP_DIR%" >nul 2>&1

echo.
echo Done! Flash drive is now updated to the latest GitHub version.
pause
