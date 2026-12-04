@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Memora Start-All
color 0B
if "%~1"=="--server" goto server_window
if not exist "%~dp0.tmp" mkdir "%~dp0.tmp"
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"

rem ---- USB security check (same as the old 1-Start-Memora.bat) ----
if exist "%~dp0usb-security.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0usb-security.ps1" -Mode Verify -TargetRoot "%~dp0." -Launcher "Start-All-Memora.bat"
    if errorlevel 1 (
        echo.
        pause
        exit /b 1
    )
)
if exist "%~dp0autorun.inf" (
    echo [SECURITY WARNING] Suspicious autorun.inf found on this drive!
    echo Run 3-USB-Security-Vault.bat, option 3, to scan and clean it.
    pause
)

set "NODE_BIN=node"
if exist "%~dp0node.exe" set "NODE_BIN=%~dp0node.exe"

:menu
cls
echo =========================================
echo        MEMORA - START EVERYTHING
echo =========================================
echo  USB Root: %~dp0
echo -----------------------------------------
echo  1) START ALL  (Server + Telegram bot + USB watcher)
echo  2) Start Server + Telegram bot only
echo  3) Start USB Auto-Sync Watcher only
echo  4) Pull files from phone to USB (laptop receiver)
echo  5) STOP ALL Memora windows
echo  6) Status check (Node, SYNC_KEY, files, server)
echo  7) Open website
echo  8) Send Update Notice to Telegram (asks token, not saved)
echo  0) Exit
echo =========================================
set "choice="
set /p "choice=Choose 0-8: "
if "%choice%"=="1" goto start_all
if "%choice%"=="2" goto start_server_only
if "%choice%"=="3" goto start_watcher_only
if "%choice%"=="4" goto pull_phone
if "%choice%"=="5" goto stop_all
if "%choice%"=="6" goto status
if "%choice%"=="7" start "" "https://seif796.github.io/memora/" & goto menu
if "%choice%"=="8" goto notify_update
if "%choice%"=="0" exit /b 0
goto menu

rem ---------- checks ----------
:check_node
if exist "%~dp0node.exe" exit /b 0
where node >nul 2>&1
if not errorlevel 1 exit /b 0
echo.
echo [ERROR] Node.js not found. Put node.exe next to server.js on the USB.
echo Nothing was installed. Get the portable "Windows Binary (.zip)" from nodejs.org.
pause
exit /b 1

:check_files
set "MISSING="
if not exist "%~dp0server.js" set "MISSING=server.js"
if not exist "%~dp0telegram.js" set "MISSING=telegram.js"
if not exist "%~dp0db.js" set "MISSING=db.js"
if defined MISSING (
    echo.
    echo [ERROR] Missing file on the USB: %MISSING%
    pause
    exit /b 1
)
exit /b 0

rem SYNC_KEY must exist and be at least 16 characters. The value is never printed.
:check_key
powershell -NoProfile -Command "$ok=$false; if($env:SYNC_KEY -and $env:SYNC_KEY.Trim().Length -ge 16){$ok=$true}; foreach($p in @((Join-Path '%~dp0' 'Secert\.env'),(Join-Path '%~dp0' '.env'))){ if(Test-Path $p){ foreach($l in Get-Content $p){ if($l -match '^\s*SYNC_KEY\s*=\s*(.+)$'){ $v=$Matches[1].Trim().Trim([char]34).Trim([char]39); if($v.Length -ge 16){$ok=$true} } } } }; if($ok){exit 0}else{exit 1}"
if errorlevel 1 (
    echo.
    echo [REFUSED] SYNC_KEY is missing or shorter than 16 characters.
    echo Add one line to Secert\.env on this USB:  SYNC_KEY=your-long-random-secret
    echo Use the same value on the phone server. Nothing was started.
    pause
    exit /b 1
)
exit /b 0

:preflight
call :check_node || exit /b 1
call :check_files || exit /b 1
call :check_key || exit /b 1
exit /b 0

rem ---------- actions ----------
:start_all
call :preflight || goto menu
call :launch_server
call :launch_watcher
call :wait_server
echo.
echo Memora is starting. Server and watcher run in their own windows.
echo Use option 5 to stop them.
pause
goto menu

:start_server_only
call :preflight || goto menu
call :launch_server
call :wait_server
pause
goto menu

:start_watcher_only
if not exist "%~dp0usb-watcher.ps1" (
    echo [ERROR] usb-watcher.ps1 not found.
    pause
    goto menu
)
call :launch_watcher
goto menu

:pull_phone
call :check_node || goto menu
call :check_key || goto menu
if not exist "%~dp0laptop-receiver.js" (
    echo [ERROR] laptop-receiver.js not found.
    pause
    goto menu
)
"%NODE_BIN%" laptop-receiver.js
pause
goto menu

:notify_update
call :check_node || goto menu
if not exist "%~dp0notify-update.js" (
    echo [ERROR] notify-update.js not found.
    pause
    goto menu
)
set "TELEGRAM_BOT_TOKEN="
set /p "TELEGRAM_BOT_TOKEN=Enter Telegram Bot Token (not saved): "
if "%TELEGRAM_BOT_TOKEN%"=="" (
    echo [ERROR] Token is required.
    pause
    goto menu
)
"%NODE_BIN%" notify-update.js --prompt
set "TELEGRAM_BOT_TOKEN="
pause
goto menu

:launch_server
rem Server window restarts itself after an update (exit code 42). Telegram bot runs inside server.js.
if exist "%~dp0Memora.exe" (
    start "Memora Server" "%~dp0Memora.exe"
    exit /b 0
)
start "Memora Server" cmd /c ""%~f0" --server"
exit /b 0

:launch_watcher
if not exist "%~dp0usb-watcher.ps1" exit /b 0
start "Memora USB Watcher" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0usb-watcher.ps1"
exit /b 0

:wait_server
echo Waiting for the server on port 3000...
set /a TRIES=0
:wait_loop
set /a TRIES+=1
powershell -NoProfile -Command "try{(Invoke-WebRequest -Uri 'http://localhost:3000/api/health' -UseBasicParsing -TimeoutSec 2) | Out-Null; exit 0}catch{exit 1}"
if not errorlevel 1 (
    echo [OK] Server is up: http://localhost:3000
    exit /b 0
)
if %TRIES% GEQ 15 (
    echo [WARN] No answer yet. Look at the "Memora Server" window for errors.
    exit /b 0
)
timeout /t 1 /nobreak >nul
goto wait_loop

:stop_all
taskkill /f /t /fi "WINDOWTITLE eq Memora Server*" >nul 2>&1
taskkill /f /t /fi "WINDOWTITLE eq Memora USB Watcher*" >nul 2>&1
taskkill /f /im Memora.exe >nul 2>&1
echo Stopped Memora windows. Other Node programs were not touched.
pause
goto menu

:status
echo.
if exist "%~dp0node.exe" (echo [OK] node.exe on USB) else (where node >nul 2>&1 && echo [OK] node found on PATH || echo [MISSING] Node.js)
for %%F in (server.js telegram.js db.js laptop-receiver.js usb-watcher.ps1 usb-security.ps1) do (
    if exist "%~dp0%%F" (echo [OK] %%F) else (echo [MISSING] %%F)
)
call :check_key && echo [OK] SYNC_KEY is set ^(value hidden^)
powershell -NoProfile -Command "try{(Invoke-WebRequest -Uri 'http://localhost:3000/api/health' -UseBasicParsing -TimeoutSec 2) | Out-Null; Write-Host '[OK] Server answers on port 3000'}catch{Write-Host '[--] Server not running'}"
pause
goto menu

:server_window
title Memora Server
cd /d "%~dp0"
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"
if not exist "%~dp0.tmp" mkdir "%~dp0.tmp"
set "NODE_BIN=node"
if exist "%~dp0node.exe" set "NODE_BIN=%~dp0node.exe"
:server_loop
"%NODE_BIN%" server.js
if "%errorlevel%"=="42" (
    echo Restarting Memora after update...
    timeout /t 1 /nobreak >nul
    goto server_loop
)
echo.
echo Server stopped.
pause
exit /b 0
