@echo off
cd /d "%~dp0"
title Memora Quick Backup
powershell -NoProfile -Command "$d=if(Test-Path \"$env:USERPROFILE\OneDrive\Desktop\"){\"$env:USERPROFILE\OneDrive\Desktop\"}else{\"$env:USERPROFILE\Desktop\"}; $out=Join-Path $d ('Memora_Backup_'+(Get-Date -Format 'yyyyMMdd_HHmm')+'.zip'); Compress-Archive -Path Secert, Receive -DestinationPath $out -Force; Write-Host ('Backup saved: ' + $out) -ForegroundColor Green"
pause
