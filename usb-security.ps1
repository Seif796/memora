param(
    [Parameter(Position = 0)]
    [ValidateSet('Verify', 'Menu')]
    [string]$Mode = 'Menu',
    [string]$TargetRoot = '',
    [string]$Launcher = 'USB Vault'
)

$ErrorActionPreference = 'Stop'

function Get-UsbRoot {
    if ($TargetRoot -and (Test-Path -LiteralPath $TargetRoot)) {
        return ((Resolve-Path -LiteralPath $TargetRoot).Path.TrimEnd('\') + '\')
    }
    $scriptRoot = $PSScriptRoot
    if (-not $scriptRoot) { $scriptRoot = Split-Path -Parent $MyInvocation.ScriptName }
    if (-not $scriptRoot) { $scriptRoot = (Get-Location).Path }
    return ($scriptRoot.TrimEnd('\') + '\')
}

$Root = Get-UsbRoot
$ConfigPath = Join-Path $Root '.memora-security.json'
$LogPath    = Join-Path $Root '.memora-security.log'
$PrivateItems = @('Secert', 'Receive', 'notes')

function Get-TelegramConfig {
    $envFile = Join-Path $Root 'Secert\.env'
    if (-not (Test-Path -LiteralPath $envFile)) { $envFile = Join-Path $Root '.env' }
    $token = ''
    $chatId = ''
    if (Test-Path -LiteralPath $envFile) {
        foreach ($line in Get-Content -LiteralPath $envFile -ErrorAction SilentlyContinue) {
            if ($line -match '^\s*TELEGRAM_BOT_TOKEN\s*=\s*(.+)$') { $token = $Matches[1].Trim().Trim('"').Trim("'") }
            if ($line -match '^\s*TELEGRAM_CHAT_ID\s*=\s*(.+)$') { $chatId = $Matches[1].Trim().Trim('"').Trim("'") }
        }
    }
    $chatFile = Join-Path $Root 'Secert\chat-id.txt'
    if (-not $chatId -and (Test-Path -LiteralPath $chatFile)) {
        $chatId = (Get-Content -LiteralPath $chatFile -Raw).Trim()
    }
    return @{ Token = $token; ChatId = $chatId }
}

function Send-TelegramSecurityAlert {
    param([string]$AlertText)
    try {
        $tg = Get-TelegramConfig
        if ($tg.Token -and $tg.ChatId) {
            $body = @{ chat_id = $tg.ChatId; text = $AlertText } | ConvertTo-Json
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-RestMethod -Uri "https://api.telegram.org/bot$($tg.Token)/sendMessage" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 5 | Out-Null
        }
    } catch {}
}

function Request-DirectTelegramApproval {
    param([string]$Launcher, [string]$Ip, [string]$Token, [string]$ChatId)
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $reqId = ([guid]::NewGuid().ToString('N')).Substring(0, 12)

        $offset = 0
        try {
            $pre = Invoke-RestMethod -Uri "https://api.telegram.org/bot$Token/getUpdates?timeout=0" -TimeoutSec 5
            if ($pre.ok -and $pre.result.Count -gt 0) {
                $offset = ($pre.result[-1].update_id) + 1
            }
        } catch {}

        $msgText = "Memora Access Request`nDevice: $env:COMPUTERNAME`nUser: $env:USERNAME`nIP: $Ip`nOpened: $Launcher`nFolder: $Root"
        $payload = @{
            chat_id = $ChatId
            text = $msgText
            reply_markup = @{
                inline_keyboard = @(
                    @(
                        @{ text = 'Approve'; callback_data = "usb_approve:$reqId" },
                        @{ text = 'Deny'; callback_data = "usb_deny:$reqId" }
                    )
                )
            }
        } | ConvertTo-Json -Depth 5

        $sent = Invoke-RestMethod -Uri "https://api.telegram.org/bot$Token/sendMessage" -Method Post -ContentType 'application/json' -Body $payload -TimeoutSec 10
        if (-not $sent.ok) { throw "Telegram sendMessage failed" }
        $msgId = $sent.result.message_id

        Write-SecurityLog "Direct Telegram approval requested for $Launcher (IP $Ip)."
        Write-Host "[WAIT] Approval request sent directly to Telegram. Tap Approve or Deny..." -ForegroundColor Cyan

        for ($t = 0; $t -lt 90; $t++) {
            $updates = Invoke-RestMethod -Uri "https://api.telegram.org/bot$Token/getUpdates?offset=$offset&timeout=2" -TimeoutSec 8
            if ($updates.ok -and $updates.result) {
                foreach ($u in $updates.result) {
                    $offset = [math]::Max($offset, [long]$u.update_id + 1)
                    if ($u.callback_query) {
                        $cb = $u.callback_query
                        $cbChat = [string]$cb.message.chat.id
                        if ($cbChat -ne $ChatId) { continue }
                        $cbData = [string]$cb.data
                        if ($cbData -eq "usb_approve:$reqId" -or $cbData -eq "usb_deny:$reqId") {
                            $approved = ($cbData -eq "usb_approve:$reqId")
                            $decisionText = if ($approved) { 'APPROVED' } else { 'DENIED' }
                            try {
                                $ansBody = @{ callback_query_id = $cb.id; text = "Decision: $decisionText" } | ConvertTo-Json
                                Invoke-RestMethod -Uri "https://api.telegram.org/bot$Token/answerCallbackQuery" -Method Post -ContentType 'application/json' -Body $ansBody -TimeoutSec 5 | Out-Null
                                $editBody = @{ chat_id = $ChatId; message_id = $msgId; text = "$msgText`n`nDecision: $decisionText" } | ConvertTo-Json
                                Invoke-RestMethod -Uri "https://api.telegram.org/bot$Token/editMessageText" -Method Post -ContentType 'application/json' -Body $editBody -TimeoutSec 5 | Out-Null
                            } catch {}
                            if ($approved) {
                                Write-SecurityLog "Direct Telegram approval GRANTED for $Launcher."
                                Write-Host "[APPROVED] Access granted from Telegram." -ForegroundColor Green
                                return $true
                            } else {
                                Write-SecurityLog "Direct Telegram approval DENIED for $Launcher."
                                Write-Host "[DENIED] Access denied from Telegram." -ForegroundColor Red
                                Start-Sleep -Seconds 3
                                return $false
                            }
                        }
                    }
                }
            }
            Start-Sleep -Seconds 1
        }
        Write-SecurityLog "Direct Telegram approval TIMED OUT for $Launcher."
        Write-Host "[TIMEOUT] No answer from Telegram. Access denied." -ForegroundColor Red
    } catch {
        Write-SecurityLog "Direct Telegram approval failed ($($_.Exception.Message))."
        Write-Host "[ERROR] Telegram approval failed: $($_.Exception.Message)" -ForegroundColor Red
    }
    Start-Sleep -Seconds 3
    return $false
}

function Write-SecurityLog {
    param([string]$EventText)
    try {
        $line = "[{0}] [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $env:COMPUTERNAME, $EventText
        if (Test-Path -LiteralPath $LogPath) {
            attrib -h -s "$LogPath" 2>$null
        }
        Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8
        attrib +h +s "$LogPath" 2>$null
    } catch {}
}

function Save-SecurityConfig {
    param($ConfigObj)
    if (Test-Path -LiteralPath $ConfigPath) {
        attrib -h -s "$ConfigPath" 2>$null
    }
    $ConfigObj | ConvertTo-Json | Set-Content -LiteralPath $ConfigPath -Encoding UTF8
    attrib +h +s "$ConfigPath" 2>$null
}

function Save-PhoneUrl {
    # Saves the phone (Termux) server address so the vault can ask for Approve / Deny.
    $secDir = Join-Path $Root 'Secert'
    if (-not (Test-Path -LiteralPath $secDir)) { New-Item -ItemType Directory -Path $secDir -Force | Out-Null }
    $phoneFile = Join-Path $Root 'Secert\phone-url.txt'
    Write-Host ""
    Write-Host "Example: http://192.168.1.5:3000  (the Memora server running on your phone)" -ForegroundColor Cyan
    Write-Host "Saved as plain text in Secert\phone-url.txt. No password is stored." -ForegroundColor Gray
    $url = (Read-Host "Phone server URL").Trim().TrimEnd('/')
    if (-not $url) {
        Write-Host "[SKIP] Nothing saved." -ForegroundColor Yellow
        return $false
    }
    if ($url -notmatch '^https?://[^\s/]+') {
        Write-Host "[ERROR] That is not a valid URL. Example: http://192.168.1.5:3000" -ForegroundColor Red
        Start-Sleep -Seconds 3
        return $false
    }
    Set-Content -LiteralPath $phoneFile -Value $url -Encoding ASCII -NoNewline
    Write-SecurityLog "Phone approval URL saved: $url"
    Write-Host "[OK] Saved. Opening Memora now asks your phone first." -ForegroundColor Green
    return $true
}

function Request-PhoneApproval {
    param([string]$Launcher = 'USB Vault')
    # Asks the phone (Termux server -> Telegram bot) for Approve / Deny. Fail closed.
    $ip = ''
    try { $ip = (Invoke-RestMethod -Uri 'https://api.ipify.org' -TimeoutSec 4).ToString().Trim() } catch {}
    if (-not $ip) {
        try { $ip = ([Net.Dns]::GetHostAddresses($env:COMPUTERNAME) | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | Select-Object -First 1).ToString() } catch { $ip = 'unknown' }
    }

    $phoneFile = Join-Path $Root 'Secert\phone-url.txt'
    $phoneUrl = ''
    if (Test-Path -LiteralPath $phoneFile) { $phoneUrl = (Get-Content -LiteralPath $phoneFile -Raw).Trim().TrimEnd('/') }
    if (-not $phoneUrl) {
        $tg = Get-TelegramConfig
        if ($tg.Token -and $tg.ChatId) {
            return (Request-DirectTelegramApproval -Launcher $Launcher -Ip $ip -Token $tg.Token -ChatId $tg.ChatId)
        }
        Write-Host ""
        Write-Host "=========================================" -ForegroundColor Yellow
        Write-Host "   PHONE APPROVAL IS NOT SET UP YET" -ForegroundColor Yellow
        Write-Host "=========================================" -ForegroundColor Yellow
        Write-Host " This folder has no password and no phone server saved," -ForegroundColor Yellow
        Write-Host " so right now nothing checks who is opening it." -ForegroundColor Yellow
        Write-Host " Needed file: Secert\phone-url.txt (or TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID in Secert\.env)" -ForegroundColor Yellow
        Write-Host " Example:     http://192.168.1.5:3000" -ForegroundColor Yellow
        Write-Host ""
        $ans = Read-Host "Set up phone approval now? (Y/N)"
        if ($ans -match '^[Yy]') {
            if (Save-PhoneUrl) { $phoneUrl = (Get-Content -LiteralPath $phoneFile -Raw).Trim().TrimEnd('/') }
        }
        if (-not $phoneUrl) {
            Write-SecurityLog "Opened WITHOUT phone approval: no phone-url.txt (setup still pending)."
            Write-Host ""
            Write-Host "[WARNING] Opening without approval this time. It will ask again next launch." -ForegroundColor Yellow
            Start-Sleep -Seconds 3
            return $true
        }
    }
    $folderText = "$Launcher on $Root"
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $body = @{ deviceName = $env:COMPUTERNAME; userName = $env:USERNAME; folder = $folderText; ip = $ip; direct = $true } | ConvertTo-Json
        $resp = Invoke-RestMethod -Uri "$phoneUrl/api/device/request-approval" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 10
        $id = $resp.requestId
        if (-not $id) { throw 'No request id returned.' }
        Write-SecurityLog "Phone approval requested for $Launcher (IP $ip)."
        Write-Host "[WAIT] Approval request sent to Telegram. Approve it on your phone..." -ForegroundColor Cyan
        for ($t = 0; $t -lt 60; $t++) {
            Start-Sleep -Seconds 3
            $st = Invoke-RestMethod -Uri "$phoneUrl/api/device/status?id=$id" -TimeoutSec 8
            if ($st.status -eq 'approved') {
                Write-SecurityLog "Phone approval GRANTED for $Launcher."
                Write-Host "[APPROVED] Access granted from phone." -ForegroundColor Green
                return $true
            }
            if ($st.status -eq 'denied') {
                Write-SecurityLog "Phone approval DENIED for $Launcher."
                Write-Host "[DENIED] Access denied from phone." -ForegroundColor Red
                Start-Sleep -Seconds 3
                return $false
            }
        }
        Write-SecurityLog "Phone approval TIMED OUT for $Launcher."
        Write-Host "[TIMEOUT] No answer from phone. Access denied." -ForegroundColor Red
    } catch {
        Write-SecurityLog "Phone approval failed ($($_.Exception.Message)); access denied."
        Write-Host "[ERROR] Could not reach the phone server at $($phoneUrl), access denied." -ForegroundColor Red
        Write-Host "Start the Memora server on your phone (Termux) and keep both on the same network." -ForegroundColor Yellow
        Write-Host "If the address changed, edit Secert\phone-url.txt in this folder (plain text, no password)." -ForegroundColor Yellow
    }
    Start-Sleep -Seconds 3
    return $false
}

function Set-VaultLock {
    param([bool]$Lock)
    $changed = 0
    foreach ($item in $PrivateItems) {
        $full = Join-Path $Root $item
        if (Test-Path -LiteralPath $full) {
            if ($Lock) {
                attrib +h +s "$full" 2>$null
            } else {
                attrib -h -s "$full" 2>$null
            }
            $changed++
        }
    }
    if (Test-Path -LiteralPath $ConfigPath) {
        $cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
        $cfg.locked = $Lock
        $cfg.updatedAt = (Get-Date).ToString('o')
        Save-SecurityConfig -ConfigObj $cfg
    }
    if ($Lock) {
        Write-SecurityLog "Private folders locked/hidden ($changed items)."
        Write-Host "[LOCKED] Private folders ($($PrivateItems -join ', ')) are now hidden & protected." -ForegroundColor Green
    } else {
        Write-SecurityLog "Private folders unlocked/visible ($changed items)."
        Write-Host "[UNLOCKED] Private folders are now visible." -ForegroundColor Green
    }
}

# Files that must stay visible so you can open the vault again.
$KeepVisible = @(
    '3-USB-Security-Vault.bat',
    'usb-security.ps1',
    '.memora-security.json',
    '.memora-security.log',
    'System Volume Information',
    '$RECYCLE.BIN'
)

function Hide-AllItems {
    $items = Get-ChildItem -LiteralPath $Root -Force -ErrorAction SilentlyContinue |
        Where-Object { $KeepVisible -notcontains $_.Name }
    $hiddenNow = @()
    foreach ($it in $items) {
        # Skip things that were already hidden, so Restore does not reveal them.
        if ($it.Attributes -band [IO.FileAttributes]::Hidden) { continue }
        attrib +h +s "$($it.FullName)" 2>$null
        $hiddenNow += $it.Name
    }
    if (Test-Path -LiteralPath $ConfigPath) {
        $cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
        $cfg | Add-Member -NotePropertyName hiddenItems -NotePropertyValue @($hiddenNow) -Force
        $cfg.locked = $true
        $cfg.updatedAt = (Get-Date).ToString('o')
        Save-SecurityConfig -ConfigObj $cfg
    }
    Write-SecurityLog "Hide ALL: $($hiddenNow.Count) items hidden."
    Write-Host "[HIDDEN] $($hiddenNow.Count) items hidden. Only the vault launcher is visible now." -ForegroundColor Green
    Write-Host "Run 3-USB-Security-Vault.bat and choose 7 to bring everything back." -ForegroundColor Yellow
}

function Restore-AllItems {
    $names = @()
    if (Test-Path -LiteralPath $ConfigPath) {
        $cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
        if ($cfg.hiddenItems) { $names = @($cfg.hiddenItems) }
    }
    $count = 0
    if ($names.Count -gt 0) {
        foreach ($n in $names) {
            $full = Join-Path $Root $n
            if (Test-Path -LiteralPath $full) { attrib -h -s "$full" 2>$null; $count++ }
        }
    } else {
        # Fallback: the saved list is missing, so show everything except system folders.
        Write-Host "[INFO] No saved list found. Showing ALL items (some may have been hidden before)." -ForegroundColor Yellow
        Get-ChildItem -LiteralPath $Root -Force -ErrorAction SilentlyContinue |
            Where-Object { $KeepVisible -notcontains $_.Name } |
            ForEach-Object { attrib -h -s "$($_.FullName)" 2>$null; $count++ }
    }
    if (Test-Path -LiteralPath $ConfigPath) {
        $cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
        $cfg | Add-Member -NotePropertyName hiddenItems -NotePropertyValue @() -Force
        $cfg.locked = $false
        $cfg.updatedAt = (Get-Date).ToString('o')
        Save-SecurityConfig -ConfigObj $cfg
    }
    Write-SecurityLog "Restore ALL: $count items shown."
    Write-Host "[RESTORED] $count items are visible again." -ForegroundColor Green
}

function Invoke-SecurityScan {
    Write-Host ""
    Write-Host "=== USB SECURITY & INTEGRITY SCAN ===" -ForegroundColor Cyan
    $issues = 0

    $autorun = Join-Path $Root 'autorun.inf'
    if (Test-Path -LiteralPath $autorun) {
        $issues++
        Send-TelegramSecurityAlert ("🚨 [USB SECURITY ALERT] Suspicious autorun.inf detected on USB ($Root) on PC: $env:COMPUTERNAME!")
        Write-Host "[WARNING] Suspicious 'autorun.inf' detected on USB!" -ForegroundColor Red
        $ans = Read-Host "Delete autorun.inf now? (Y/N)"
        if ($ans -match '^[Yy]') {
            attrib -h -s -r "$autorun" 2>$null
            Remove-Item -LiteralPath $autorun -Force
            Write-SecurityLog "Removed suspicious autorun.inf during scan."
            Write-Host "[FIXED] autorun.inf deleted." -ForegroundColor Green
        }
    } else {
        Write-Host "[OK] No autorun.inf malware found." -ForegroundColor Green
    }

    $badExt = @('*.vbs', '*.vbe', '*.pif', '*.scr')
    $suspicious = Get-ChildItem -LiteralPath $Root -Force -File -Include $badExt -ErrorAction SilentlyContinue
    if ($suspicious) {
        foreach ($f in $suspicious) {
            $issues++
            Write-Host "[WARNING] Suspicious script/executable found: $($f.Name)" -ForegroundColor Red
        }
    } else {
        Write-Host "[OK] No suspicious hidden scripts (.vbs/.pif/.scr) at root." -ForegroundColor Green
    }

    $coreFiles = @('server.js', 'app.js', 'db.js', 'telegram.js', 'whatsapp.js', 'index.html', '1-Start-Memora.bat', '2-Update-USB-From-GitHub.bat', '3-USB-Security-Vault.bat', 'usb-security.ps1')
    $missing = @()
    foreach ($cf in $coreFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $Root $cf))) {
            $missing += $cf
        }
    }
    if ($missing.Count -gt 0) {
        $issues++
        Write-Host "[WARNING] Missing core files: $($missing -join ', ')" -ForegroundColor Yellow
    } else {
        Write-Host "[OK] All $($coreFiles.Count) core Memora files are intact." -ForegroundColor Green
    }

    $driveLetter = $Root.Substring(0, 2)
    $bl = (manage-bde -status $driveLetter 2>$null) -join "`n"
    if ($bl -match 'Protection On') {
        Write-Host "[OK] BitLocker hardware encryption is ON for $driveLetter" -ForegroundColor Green
    } elseif ($bl -match 'Protection Off') {
        Write-Host "[INFO] BitLocker is available but currently OFF for $driveLetter" -ForegroundColor Yellow
    } else {
        Write-Host "[INFO] BitLocker status unavailable (may require Windows Pro/Admin)." -ForegroundColor Gray
    }

    Write-SecurityLog "Completed security scan (issues=$issues)."
}

function Show-SecurityLog {
    Write-Host ""
    Write-Host "=== SECURITY AUDIT LOG (Last 20 events) ===" -ForegroundColor Cyan
    if (Test-Path -LiteralPath $LogPath) {
        Get-Content -LiteralPath $LogPath -Tail 20
    } else {
        Write-Host "No security events logged yet." -ForegroundColor Gray
    }
}

if ($Mode -eq 'Verify') {
    if (Request-PhoneApproval -Launcher $Launcher) { exit 0 } else { exit 1 }
}

# Interactive Security Vault Menu
if (-not (Request-PhoneApproval -Launcher $Launcher)) {
    exit 1
}

while ($true) {
    Clear-Host
    $statusText = "UNLOCKED"
    if (Test-Path -LiteralPath $ConfigPath) {
        $c = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
        if ($c.locked) { $statusText = "LOCKED (Hidden)" }
    }

    Write-Host "=========================================" -ForegroundColor Cyan
    Write-Host "        MEMORA USB SECURITY VAULT" -ForegroundColor Cyan
    Write-Host "=========================================" -ForegroundColor Cyan
    Write-Host " USB Drive   : $Root"
    Write-Host " Vault State : $statusText"
    Write-Host "-----------------------------------------" -ForegroundColor DarkGray
    Write-Host " 1) Lock & Hide Private Folders (Secert, Receive, notes)"
    Write-Host " 2) Unlock & Show Private Folders"
    Write-Host " 3) Run USB Malware & Integrity Scan"
    Write-Host " 4) View Security Audit Log"
    Write-Host " 5) Check / Enable Windows BitLocker"
    Write-Host " 6) HIDE ALL files on this USB (only the vault stays visible)"
    Write-Host " 7) RESTORE ALL hidden files"
    Write-Host " 8) Set phone approval URL (Secert\phone-url.txt)"
    Write-Host " 0) Exit"
    Write-Host "=========================================" -ForegroundColor Cyan
    $choice = Read-Host "Choose 1-8 or 0"

    switch ($choice) {
        '1' { Set-VaultLock -Lock $true; Pause }
        '2' { Set-VaultLock -Lock $false; Pause }
        '3' { Invoke-SecurityScan; Pause }
        '4' { Show-SecurityLog; Pause }
        '5' {
            $driveLetter = $Root.Substring(0, 2)
            Write-Host ""
            Write-Host "Checking BitLocker status for $driveLetter..." -ForegroundColor Cyan
            manage-bde -status $driveLetter
            Write-Host ""
            Write-Host "Tip: To enable full BitLocker password encryption on Windows Pro/Enterprise, run PowerShell as Administrator and execute:" -ForegroundColor Yellow
            Write-Host "  manage-bde -on $driveLetter -Password" -ForegroundColor White
            Pause
        }
        '6' {
            $sure = Read-Host "Hide EVERYTHING except the vault launcher? Type YES"
            if ($sure -eq 'YES') { Hide-AllItems }
            Pause
        }
        '7' { Restore-AllItems; Pause }
        '8' { Save-PhoneUrl | Out-Null; Pause }
        '0' { exit 0 }
    }
}
