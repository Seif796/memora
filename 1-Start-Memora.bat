@echo off
cd /d "%~dp0"
title Memora USB All-in-One Control Center
if not exist "%~dp0.tmp" mkdir "%~dp0.tmp"
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"
color 0B

if exist "%~dp0usb-security.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0usb-security.ps1" -Mode Verify -TargetRoot "%~dp0." -Launcher "1-Start-Memora.bat"
    if errorlevel 1 (
        echo.
        pause
        exit /b 1
    )
)

if exist "%~dp0autorun.inf" (
    echo [SECURITY WARNING] Suspicious autorun.inf found on drive!
    echo Please run 3-USB-Security-Vault.bat -^> Option 3 to scan and clean it.
    pause
)

:menu
cls
echo =========================================
echo    MEMORA USB ALL-IN-ONE CONTROL CENTER
echo =========================================
echo  USB Root: %~dp0
echo -----------------------------------------
echo  1) Start Memora App (Server / Desktop)
echo  2) Pull Files to USB (Phone / GitHub)
echo  3) Start USB Auto-Sync Watcher
echo  4) Sync Receive/ Folder Now
echo  5) Create Backup Zip on USB (Backups\)
echo  6) Fix Stuck Port 3000 ^& Restart Memora
echo  7) Open Live Website (GitHub Pages)
echo  8) Open USB Security Vault (phone approval)
echo  9) Send Update Notice to Telegram (notify-update.js)
echo  0) Exit
echo =========================================
set "choice="
set /p "choice=Choose 1-9 or 0: "

if "%choice%"=="1" goto start_app
if "%choice%"=="2" goto pull_laptop
if "%choice%"=="3" goto usb_watcher
if "%choice%"=="4" goto sync_receive
if "%choice%"=="5" goto backup_zip
if "%choice%"=="6" goto fix_restart
if "%choice%"=="7" start "" "https://seif796.github.io/memora/" & goto menu
if "%choice%"=="8" call "%~dp03-USB-Security-Vault.bat" & goto menu
if "%choice%"=="9" goto notify_update
if "%choice%"=="0" exit /b 0
goto menu

:ensure_node
if exist "%~dp0node.exe" exit /b 0
where node >nul 2>&1
if not errorlevel 1 exit /b 0
echo Node.js was not found. Put node.exe in this USB folder (portable, no install):
echo Download "Windows Binary (.zip)" from https://nodejs.org/en/download and copy node.exe next to server.js.
pause
exit /b 1

:ensure_sync_key
powershell -NoProfile -Command "$secDir=Join-Path '%~dp0' 'Secert'; New-Item -ItemType Directory -Path $secDir -Force | Out-Null; $envFile=Join-Path $secDir '.env'; $lines=if(Test-Path $envFile){Get-Content $envFile}else{@()}; $hasKey=$lines|Where-Object{$_ -match '^\s*SYNC_KEY\s*=\s*\S{16,}'}; if(-not $hasKey){$b=New-Object byte[] 24; $r=[System.Security.Cryptography.RandomNumberGenerator]::Create(); $r.GetBytes($b); $r.Dispose(); $k=([BitConverter]::ToString($b)-replace'-','').ToLower(); $lines=($lines|Where-Object{$_ -notmatch '^\s*SYNC_KEY\s*='})+@(\"SYNC_KEY=$k\"); Set-Content -Path $envFile -Value $lines -Encoding UTF8; Write-Host '[Security] Generated random SYNC_KEY in Secert\.env' -ForegroundColor Green}"
exit /b 0

:start_app
call :ensure_node || goto menu
call :ensure_sync_key
if exist "%~dp0Memora.exe" (
    start "" "%~dp0Memora.exe"
    goto menu
)
:server_loop
if exist "%~dp0node.exe" (
    "%~dp0node.exe" server.js
) else (
    node server.js
)
if "%errorlevel%"=="42" (
    echo Restarting Memora after update...
    timeout /t 1 /nobreak >nul
    goto server_loop
)
rmdir /s /q "%~dp0.tmp" 2>nul
pause
goto menu

:pull_laptop
call :ensure_node || goto menu
call :ensure_sync_key
if exist "%~dp0node.exe" (
    "%~dp0node.exe" laptop-receiver.js
) else (
    node laptop-receiver.js
)
pause
goto menu

:usb_watcher
start "Memora USB Auto-Sync" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0usb-watcher.ps1"
goto menu

:sync_receive
call :ensure_node || goto menu
call :ensure_sync_key
echo Clearing old Receive folder...
if exist "%~dp0Receive" rmdir /s /q "%~dp0Receive"
mkdir "%~dp0Receive"
set "PHONE_URL="
if exist "%~dp0Secert\phone-url.txt" (
    set /p PHONE_URL=<"%~dp0Secert\phone-url.txt"
)
if "%PHONE_URL%"=="" (
    set /p PHONE_URL="Enter Phone Server URL (or press Enter for GitHub): "
)
set "NODE_BIN=node"
if exist "%~dp0node.exe" set "NODE_BIN=%~dp0node.exe"
if not "%PHONE_URL%"=="" (
    echo Downloading files from Phone Server: %PHONE_URL%
    "%NODE_BIN%" -e "const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');function getSyncKey(){if(process.env.SYNC_KEY)return process.env.SYNC_KEY.trim();for(const p of [path.join(__dirname,'Secert','.env'),path.join(__dirname,'.env')]){if(!fs.existsSync(p))continue;for(const l of fs.readFileSync(p,'utf8').split(/\r?\n/)){const m=l.match(/^\s*SYNC_KEY\s*=\s*(.+)$/);if(m)return m[1].trim().replace(/^[\x22\x27]|[\x22\x27]$/g,'');}}return '';}(async()=>{const u='%PHONE_URL%'.replace(/\/+$/,'')+'/api/receive/archive';const r=await fetch(u,{headers:{'x-sync-key':getSyncKey()}});if(!r.ok)throw new Error('Phone download failed (HTTP '+r.status+')');const t=path.join(os.tmpdir(),'rx-phone-'+Date.now()+'.tar.gz');fs.writeFileSync(t,Buffer.from(await r.arrayBuffer()));execFileSync('tar',['-xzf',t,'-C',__dirname]);fs.unlinkSync(t);console.log('Done! Fresh files placed in USB Receive/');})().catch(e=>console.error(e.message));"
) else (
    echo Downloading fresh files from GitHub...
    "%NODE_BIN%" -e "const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');(async()=>{const r=await fetch('https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz?t='+Date.now());if(!r.ok)throw new Error('Download failed');const t=path.join(os.tmpdir(),'rx-gh-'+Date.now()+'.tar.gz');fs.writeFileSync(t,Buffer.from(await r.arrayBuffer()));execFileSync('tar',['-xzf',t,'--strip-components=1','-C',__dirname,'memora-main/Receive']);fs.unlinkSync(t);console.log('Done! Fresh files placed in USB Receive/');})().catch(e=>console.error(e.message));"
)
pause
goto menu

:backup_zip
powershell -NoProfile -Command "$bDir=Join-Path '%~dp0' 'Backups'; New-Item -ItemType Directory -Path $bDir -Force | Out-Null; $out=Join-Path $bDir ('Memora_Backup_'+(Get-Date -Format 'yyyyMMdd_HHmm')+'.zip'); $paths=@('Secert','Receive')|Where-Object{Test-Path $_}; if($paths){Compress-Archive -Path $paths -DestinationPath $out -Force; Write-Host ('Backup saved on USB: ' + $out) -ForegroundColor Green}else{Write-Host 'Nothing to backup.' -ForegroundColor Yellow}"
pause
goto menu

:fix_restart
echo Stopping stuck Memora and Node processes...
taskkill /f /im Memora.exe >nul 2>&1
taskkill /f /im node.exe >nul 2>&1
timeout /t 1 /nobreak >nul
goto start_app

:notify_update
call :ensure_node || goto menu
set "TELEGRAM_BOT_TOKEN="
set /p "TELEGRAM_BOT_TOKEN=Enter Telegram Bot Token (not saved): "
if "%TELEGRAM_BOT_TOKEN%"=="" (
    echo [ERROR] Token is required.
    pause
    goto menu
)
if exist "%~dp0node.exe" (
    "%~dp0node.exe" notify-update.js --prompt
) else (
    node notify-update.js --prompt
)
set "TELEGRAM_BOT_TOKEN="
pause
goto menu
