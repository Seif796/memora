@echo off
cd /d "%~dp0"
title Memora USB Manager

:menu
cls
echo =========================================
echo           MEMORA USB MANAGER
echo =========================================
echo  1) Delete all files/folders on USB only
echo  2) Delete old files and install fresh from GitHub
echo  3) Update only (keep existing folders/files)
echo  0) Exit
echo =========================================
set /p choice="Choose 1, 2, 3 or 0: "

if "%choice%"=="1" goto wipe_only
if "%choice%"=="2" goto wipe_and_install
if "%choice%"=="3" goto update_only
if "%choice%"=="0" exit /b 0
goto menu

:wipe_only
set /p confirm="Delete EVERYTHING on this USB? (Y/N): "
if /i not "%confirm%"=="Y" goto menu
echo Deleting all files and folders...
for %%F in ("%~dp0*") do (
    if /i not "%%~nxF"=="Update-USB.bat" del /f /q "%%F" >nul 2>&1
)
for /d %%D in ("%~dp0*") do (
    if /i not "%%~nxD"=="System Volume Information" rmdir /s /q "%%D" >nul 2>&1
)
echo Done! USB cleaned.
pause
goto menu

:wipe_and_install
call :download_github
if errorlevel 1 goto menu
echo Removing old files (keeping Secert, node.exe, Memora.exe)...
for %%F in ("%~dp0*") do (
    if /i not "%%~nxF"=="node.exe" (
        if /i not "%%~nxF"=="Memora.exe" (
            if /i not "%%~nxF"=="Update-USB.bat" del /f /q "%%F" >nul 2>&1
        )
    )
)
for /d %%D in ("%~dp0*") do (
    if /i not "%%~nxD"=="Secert" (
        if /i not "%%~nxD"=="System Volume Information" rmdir /s /q "%%D" >nul 2>&1
    )
)
echo Copying fresh files from GitHub...
xcopy "%TMP_DIR%\memora-main\*" "%~dp0" /E /Y /I /Q >nul
call :cleanup_tmp
echo Done! Fresh install complete.
pause
goto menu

:update_only
call :download_github
if errorlevel 1 goto menu
echo Updating project files from GitHub (keeping your existing data)...
xcopy "%TMP_DIR%\memora-main\*" "%~dp0" /E /Y /I /Q >nul
call :cleanup_tmp
echo Done! Update complete.
pause
goto menu

:download_github
set "TMP_TGZ=%TEMP%\memora_usb_upd.tar.gz"
set "TMP_DIR=%TEMP%\memora_usb_tmp"
if exist "%TMP_TGZ%" del /f /q "%TMP_TGZ%"
if exist "%TMP_DIR%" rmdir /s /q "%TMP_DIR%"
mkdir "%TMP_DIR%"
echo Downloading latest project from GitHub...
curl -sL "https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz" -o "%TMP_TGZ%"
if errorlevel 1 (
    echo Failed to download from GitHub. Check internet connection.
    pause
    exit /b 1
)
tar -xzf "%TMP_TGZ%" -C "%TMP_DIR%"
if errorlevel 1 (
    echo Failed to extract archive.
    pause
    exit /b 1
)
exit /b 0

:cleanup_tmp
del /f /q "%TMP_TGZ%" >nul 2>&1
rmdir /s /q "%TMP_DIR%" >nul 2>&1
exit /b 0
