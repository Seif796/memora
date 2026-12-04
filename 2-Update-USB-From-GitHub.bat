@echo off
title Memora USB Updater (GitHub)
color 0E

:detect_usb
cls
echo =========================================
echo         MEMORA USB UPDATER (GITHUB)
echo =========================================
echo Available Ready Removable Drives:
echo.
powershell -NoProfile -Command "$drives = [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Removable' -and $_.IsReady }; if (-not $drives) { Write-Host '[ERROR] No ready removable USB drive found!' -ForegroundColor Red; exit 1 }; foreach ($d in $drives) { $gb = [math]::Round($d.TotalSize / 1GB, 2); $lbl = if ($d.VolumeLabel) { $d.VolumeLabel } else { 'No Label' }; Write-Host ('  {0}  Label: {1}  Size: {2} GB' -f $d.Name, $lbl, $gb) }"
if errorlevel 1 (
    echo.
    echo Please connect your USB flash drive first, then run this script again.
    echo.
    pause
    exit /b 1
)
echo.
set "USB_LETTER="
set /p "USB_LETTER=Enter USB drive letter (e.g. E): "
if not defined USB_LETTER (
    echo [ERROR] No drive letter entered.
    pause
    exit /b 1
)

set "USB_ROOT="
powershell -NoProfile -Command "$l = '%USB_LETTER%'.Trim().TrimEnd('\',':').ToUpper(); if ($l -notmatch '^[A-Z]$') { exit 1 }; $d = New-Object System.IO.DriveInfo($l + ':\'); if ($d.DriveType -eq 'Removable' -and $d.IsReady) { $d.Name } else { exit 1 }" > "%TEMP%\memora_usb_root.txt" 2>nul
if exist "%TEMP%\memora_usb_root.txt" (
    set /p USB_ROOT=<"%TEMP%\memora_usb_root.txt"
    del "%TEMP%\memora_usb_root.txt" >nul 2>&1
)

if not defined USB_ROOT (
    echo.
    echo [ERROR] '%USB_LETTER%' is NOT a ready removable USB drive! Refusing to continue.
    echo.
    pause
    exit /b 1
)

cd /d "%USB_ROOT%"

if exist "%USB_ROOT%usb-security.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%USB_ROOT%usb-security.ps1" -Mode Verify -TargetRoot "%USB_ROOT%." -Launcher "2-Update-USB-From-GitHub.bat"
    if errorlevel 1 (
        echo.
        pause
        exit /b 1
    )
)

:menu
cls
echo =========================================
echo         MEMORA USB UPDATER (GITHUB)
echo =========================================
echo  Target USB Drive: %USB_ROOT%
echo -----------------------------------------
echo  1) Delete all files/folders on USB only
echo  2) Delete old files and install fresh from GitHub
echo  3) Update only (keep existing folders/files)
echo  0) Exit
echo =========================================
set "choice="
set /p "choice=Choose 1, 2, 3 or 0: "

if "%choice%"=="1" goto wipe_only
if "%choice%"=="2" goto wipe_and_install
if "%choice%"=="3" goto update_only
if "%choice%"=="0" exit /b 0
goto menu

:check_usb_ready
if not exist "%USB_ROOT%" (
    echo.
    echo [ERROR] USB flash drive disconnected! Please connect your flash drive first.
    pause
    exit /b 1
)
exit /b 0

:wipe_only
call :check_usb_ready || exit /b 1
echo.
powershell -NoProfile -Command "$d = New-Object System.IO.DriveInfo('%USB_ROOT%'); $gb = [math]::Round($d.TotalSize / 1GB, 2); $free = [math]::Round($d.AvailableFreeSpace / 1GB, 2); Write-Host ('Target Volume: {0} | Label: {1} | Size: {2} GB | Free: {3} GB' -f $d.Name, $d.VolumeLabel, $gb, $free) -ForegroundColor Yellow"
echo WARNING: this deletes unprotected files on %USB_ROOT%
set "sure="
set /p "sure=Type YES to continue: "
if /i not "%sure%"=="YES" goto menu
echo.
echo [1/1] Deleting all unprotected files and folders on %USB_ROOT%...
powershell -NoProfile -Command "Get-ChildItem -LiteralPath '%USB_ROOT%' -Force | Where-Object { $_.Name -notin @('Secert','Receive','notes','USB_Collected','Backups','Received','USB_Received','الحجات الي عايز تخليها notes','node.exe','Memora.exe','.memora-security.json','.memora-security.log','1-Start-Memora.bat','Start-All-Memora.bat','2-Update-USB-From-GitHub.bat','3-USB-Security-Vault.bat','usb-security.ps1','System Volume Information') } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue"
echo.
echo Done! All unprotected files and folders on %USB_ROOT% have been deleted.
pause
goto menu

:wipe_and_install
call :check_usb_ready || exit /b 1
echo.
powershell -NoProfile -Command "$d = New-Object System.IO.DriveInfo('%USB_ROOT%'); $gb = [math]::Round($d.TotalSize / 1GB, 2); $free = [math]::Round($d.AvailableFreeSpace / 1GB, 2); Write-Host ('Target Volume: {0} | Label: {1} | Size: {2} GB | Free: {3} GB' -f $d.Name, $d.VolumeLabel, $gb, $free) -ForegroundColor Yellow"
echo WARNING: this deletes unprotected files on %USB_ROOT%
set "sure="
set /p "sure=Type YES to continue: "
if /i not "%sure%"=="YES" goto menu
echo.
echo [1/3] Deleting old files and folders on %USB_ROOT% (keeping protected files)...
powershell -NoProfile -Command "Get-ChildItem -LiteralPath '%USB_ROOT%' -Force | Where-Object { $_.Name -notin @('Secert','Receive','notes','USB_Collected','Backups','Received','USB_Received','الحجات الي عايز تخليها notes','node.exe','Memora.exe','.memora-security.json','.memora-security.log','1-Start-Memora.bat','Start-All-Memora.bat','2-Update-USB-From-GitHub.bat','3-USB-Security-Vault.bat','usb-security.ps1','System Volume Information') } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue"
call :download_github
if errorlevel 1 (
    pause
    goto menu
)
echo [3/3] Installing fresh files to %USB_ROOT%...
xcopy "%TEMP%\memora_usb_tmp\memora-main\*" "%USB_ROOT%" /E /Y /I /Q >nul
call :cleanup_tmp
echo.
echo Done! USB flash drive %USB_ROOT% has been wiped and updated from GitHub.
pause
goto menu

:update_only
call :check_usb_ready || exit /b 1
echo.
call :download_github
if errorlevel 1 (
    pause
    goto menu
)
echo [2/2] Updating files on %USB_ROOT% (keeping existing files/folders)...
xcopy "%TEMP%\memora_usb_tmp\memora-main\*" "%USB_ROOT%" /E /Y /I /Q >nul
call :cleanup_tmp
echo.
echo Done! Files on %USB_ROOT% have been updated from GitHub.
pause
goto menu

:download_github
echo [Downloading] Fetching latest project from GitHub...
call :cleanup_tmp
mkdir "%TEMP%\memora_usb_tmp" >nul 2>&1
powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://github.com/Seif796/memora/archive/refs/heads/main.zip' -OutFile '%TEMP%\memora_usb_tmp\memora.zip'"
if not exist "%TEMP%\memora_usb_tmp\memora.zip" (
    echo [ERROR] Download failed! Check your internet connection.
    exit /b 1
)
echo [Extracting] Unpacking archive...
powershell -NoProfile -Command "Expand-Archive -Path '%TEMP%\memora_usb_tmp\memora.zip' -DestinationPath '%TEMP%\memora_usb_tmp' -Force"
if not exist "%TEMP%\memora_usb_tmp\memora-main" (
    echo [ERROR] Failed to extract GitHub archive.
    exit /b 1
)
exit /b 0

:cleanup_tmp
if exist "%TEMP%\memora_usb_tmp" rmdir /s /q "%TEMP%\memora_usb_tmp" >nul 2>&1
exit /b 0

