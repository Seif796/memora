@echo off
cd /d "%~dp0"
title Memora USB Receive Sync
if exist "%~dp0node.exe" (
    "%~dp0node.exe" -e "const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');(async()=>{console.log('Downloading Receive/ from GitHub...');const r=await fetch('https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz');if(!r.ok)throw new Error('Download failed');const t=path.join(os.tmpdir(),'memora-rx-'+Date.now()+'.tar.gz');fs.writeFileSync(t,Buffer.from(await r.arrayBuffer()));fs.mkdirSync(path.join(__dirname,'Receive'),{recursive:true});execFileSync('tar',['-xzf',t,'--strip-components=1','-C',__dirname,'memora-main/Receive']);fs.unlinkSync(t);console.log('Done! Check Receive folder.');})().catch(e=>console.error(e.message));"
) else (
    node -e "const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');(async()=>{console.log('Downloading Receive/ from GitHub...');const r=await fetch('https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz');if(!r.ok)throw new Error('Download failed');const t=path.join(os.tmpdir(),'memora-rx-'+Date.now()+'.tar.gz');fs.writeFileSync(t,Buffer.from(await r.arrayBuffer()));fs.mkdirSync(path.join(__dirname,'Receive'),{recursive:true});execFileSync('tar',['-xzf',t,'--strip-components=1','-C',__dirname,'memora-main/Receive']);fs.unlinkSync(t);console.log('Done! Check Receive folder.');})().catch(e=>console.error(e.message));"
)
pause
