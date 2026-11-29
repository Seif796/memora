@echo off
cd /d "%~dp0"
title Memora Receive Sync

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
    "%NODE_BIN%" -e "const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');(async()=>{const u='%PHONE_URL%'.replace(/\/+$/,'')+'/api/receive/archive';const r=await fetch(u);if(!r.ok)throw new Error('Phone download failed');const t=path.join(os.tmpdir(),'rx-phone-'+Date.now()+'.tar.gz');fs.writeFileSync(t,Buffer.from(await r.arrayBuffer()));execFileSync('tar',['-xzf',t,'-C',__dirname]);fs.unlinkSync(t);console.log('Done! Fresh files placed in Receive/');})().catch(e=>console.error(e.message));"
) else (
    echo Downloading fresh files from GitHub...
    "%NODE_BIN%" -e "const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');(async()=>{const r=await fetch('https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz?t='+Date.now());if(!r.ok)throw new Error('Download failed');const t=path.join(os.tmpdir(),'rx-gh-'+Date.now()+'.tar.gz');fs.writeFileSync(t,Buffer.from(await r.arrayBuffer()));execFileSync('tar',['-xzf',t,'--strip-components=1','-C',__dirname,'memora-main/Receive']);fs.unlinkSync(t);console.log('Done! Fresh files placed in Receive/');})().catch(e=>console.error(e.message));"
)
pause
