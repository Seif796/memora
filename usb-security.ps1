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
    $scriptRoot = Split-Path -Parent $MyInvocation.ScriptName
    if (-not $scriptRoot) { $scriptRoot = (Get-Location).Path }
    return ($scriptRoot.TrimEnd('\') + '\')
}

$Root = Get-UsbRoot
$ConfigPath = Join-Path $Root '.memora-security.json'
$LogPath    = Join-Path $Root '.memora-security.log'
$PrivateItems = @('Secert', 'Receive', 'notes')

function Send-TelegramSecurityAlert {
    param([string]$AlertText)
    try {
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
        if ($token -and $chatId) {
            $body = @{ chat_id = $chatId; text = $AlertText } | ConvertTo-Json
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-RestMethod -Uri "https://api.telegram.org/bot$token/sendMessage" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 5 | Out-Null
        }
    } catch {}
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

function Get-LegacySha256Hash {
    param([string]$Password, [string]$SaltBase64)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($SaltBase64 + ':' + $Password)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return [Convert]::ToBase64String($sha.ComputeHash($bytes)) } finally { $sha.Dispose() }
}

function Get-SaltedHash {
    param([string]$Password, [string]$SaltBase64)
    $salt = [Convert]::FromBase64String($SaltBase64)
    $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $salt, 200000)
    try { return [Convert]::ToBase64String($kdf.GetBytes(32)) } finally { $kdf.Dispose() }
}

function Read-MaskedPassword {
    param([string]$Prompt = 'Enter USB Password')
    $sec = Read-Host -Prompt $Prompt -AsSecureString
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try {
        return [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    } finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

function Save-SecurityConfig {
    param($ConfigObj)
    if (Test-Path -LiteralPath $ConfigPath) {
        attrib -h -s "$ConfigPath" 2>$null
    }
    $ConfigObj | ConvertTo-Json | Set-Content -LiteralPath $ConfigPath -Encoding UTF8
    attrib +h +s "$ConfigPath" 2>$null
}

function Initialize-Password {
    Write-Host ""
    Write-Host "=========================================" -ForegroundColor Cyan
    Write-Host "      SET UP USB SECURITY PASSWORD" -ForegroundColor Cyan
    Write-Host "=========================================" -ForegroundColor Cyan
    Write-Host "No USB password is set yet. Create one now to protect your flash drive." -ForegroundColor Yellow

    while ($true) {
        $p1 = Read-MaskedPassword -Prompt "New USB Password (min 8 chars)"
        if ([string]::IsNullOrEmpty($p1) -or $p1.Length -lt 8) {
            Write-Host "[!] Password must be at least 8 characters." -ForegroundColor Red
            continue
        }
        $p2 = Read-MaskedPassword -Prompt "Confirm USB Password"
        if ($p1 -ne $p2) {
            Write-Host "[!] Passwords do not match. Try again." -ForegroundColor Red
            continue
        }
        $saltBytes = New-Object byte[] 16
        $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($saltBytes) } finally { $rng.Dispose() }
        $salt = [Convert]::ToBase64String($saltBytes)
        $hash = Get-SaltedHash -Password $p1 -SaltBase64 $salt

        $cfg = [PSCustomObject]@{
            version   = 2
            salt      = $salt
            hash      = $hash
            locked    = $false
            failCount = 0
            updatedAt = (Get-Date).ToString('o')
        }
        Save-SecurityConfig -ConfigObj $cfg
        Write-SecurityLog "USB security password created."
        Write-Host "[OK] USB password saved with PBKDF2 (200k iterations)!" -ForegroundColor Green
        return $true
    }
}

function Invoke-VerifyPassword {
    if (-not (Test-Path -LiteralPath $ConfigPath)) {
        return (Initialize-Password)
    }
    $cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json

    # Lockout that survives restarts: stored in the config file.
    if ($cfg.lockUntil -and ([DateTime]::Parse($cfg.lockUntil) -gt (Get-Date))) {
        $mins = [math]::Ceiling(([DateTime]::Parse($cfg.lockUntil) - (Get-Date)).TotalMinutes)
        Write-Host "[LOCKED] Too many wrong tries. Try again in $mins minute(s)." -ForegroundColor Red
        Start-Sleep -Seconds 3
        return $false
    }

    $maxAttempts = 3
    for ($i = 1; $i -le $maxAttempts; $i++) {
        $pw = Read-MaskedPassword -Prompt "Enter USB Password ($i/$maxAttempts)"
        $isLegacy = ($cfg.version -eq 1)
        $candidate = if ($isLegacy) { Get-LegacySha256Hash -Password $pw -SaltBase64 $cfg.salt } else { Get-SaltedHash -Password $pw -SaltBase64 $cfg.salt }
        if ($candidate -eq $cfg.hash) {
            if ($isLegacy) {
                $cfg.version = 2
                $cfg.hash = Get-SaltedHash -Password $pw -SaltBase64 $cfg.salt
            }
            $cfg.PSObject.Properties.Remove('lockUntil')
            $cfg | Add-Member -NotePropertyName failCount -NotePropertyValue 0 -Force
            Save-SecurityConfig -ConfigObj $cfg
            Write-SecurityLog "USB unlocked successfully."
            return $true
        }
        Write-Host "[DENIED] Incorrect password!" -ForegroundColor Red
        Write-SecurityLog "Failed password attempt ($i/$maxAttempts)."
    }

    # Each lockout is longer: 1, 2, 4, 8 ... minutes (max 60).
    $fails = 0
    if ($cfg.failCount) { $fails = [int]$cfg.failCount }
    $fails++
    $minutes = [math]::Min(60, [math]::Pow(2, $fails - 1))
    $cfg | Add-Member -NotePropertyName failCount -NotePropertyValue $fails -Force
    $cfg | Add-Member -NotePropertyName lockUntil -NotePropertyValue ((Get-Date).AddMinutes($minutes).ToString('o')) -Force
    Save-SecurityConfig -ConfigObj $cfg

    Write-SecurityLog "SECURITY LOCKOUT after $maxAttempts failed attempts ($minutes min)."
    Send-TelegramSecurityAlert ("[USB SECURITY ALERT] $maxAttempts failed USB password attempts on PC: $env:COMPUTERNAME at $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')")
    Write-Host "[LOCKOUT] Locked for $minutes minute(s)." -ForegroundColor Red
    Start-Sleep -Seconds 3
    return $false
}

function Request-PhoneApproval {
    param([string]$Launcher = 'USB Vault')
    # Asks the phone (Termux server -> Telegram bot) for Approve / Deny. Fail closed.
    $phoneFile = Join-Path $Root 'Secert\phone-url.txt'
    $phoneUrl = ''
    if (Test-Path -LiteralPath $phoneFile) { $phoneUrl = (Get-Content -LiteralPath $phoneFile -Raw).Trim().TrimEnd('/') }
    if (-not $phoneUrl) {
        Write-Host "[WARNING] No phone server saved (Secert\phone-url.txt). Phone approval skipped." -ForegroundColor Yellow
        Write-SecurityLog "Phone approval skipped: no phone-url.txt."
        return $true
    }
    $ip = ''
    try { $ip = (Invoke-RestMethod -Uri 'https://api.ipify.org' -TimeoutSec 4).ToString().Trim() } catch {}
    if (-not $ip) {
        try { $ip = ([Net.Dns]::GetHostAddresses($env:COMPUTERNAME) | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | Select-Object -First 1).ToString() } catch { $ip = 'unknown' }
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
        Write-Host "[ERROR] Could not reach the phone server. Access denied." -ForegroundColor Red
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
    Write-Host "Run 3-USB-Security-Vault.bat and choose 8 to bring everything back." -ForegroundColor Yellow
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
    $ok = Invoke-VerifyPassword
    if ($ok) { $ok = Request-PhoneApproval -Launcher $Launcher }
    if ($ok) { exit 0 } else { exit 1 }
}

# Interactive Security Vault Menu
if (-not (Invoke-VerifyPassword)) {
    exit 1
}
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
    Write-Host " 3) Change USB Password"
    Write-Host " 4) Run USB Malware & Integrity Scan"
    Write-Host " 5) View Security Audit Log"
    Write-Host " 6) Check / Enable Windows BitLocker"
    Write-Host " 7) HIDE ALL files on this USB (only the vault stays visible)"
    Write-Host " 8) RESTORE ALL hidden files"
    Write-Host " 0) Exit"
    Write-Host "=========================================" -ForegroundColor Cyan
    $choice = Read-Host "Choose 1-8 or 0"

    switch ($choice) {
        '1' { Set-VaultLock -Lock $true; Pause }
        '2' { Set-VaultLock -Lock $false; Pause }
        '3' { Initialize-Password | Out-Null; Pause }
        '4' { Invoke-SecurityScan; Pause }
        '5' { Show-SecurityLog; Pause }
        '6' {
            $driveLetter = $Root.Substring(0, 2)
            Write-Host ""
            Write-Host "Checking BitLocker status for $driveLetter..." -ForegroundColor Cyan
            manage-bde -status $driveLetter
            Write-Host ""
            Write-Host "Tip: To enable full BitLocker password encryption on Windows Pro/Enterprise, run PowerShell as Administrator and execute:" -ForegroundColor Yellow
            Write-Host "  manage-bde -on $driveLetter -Password" -ForegroundColor White
            Pause
        }
        '7' {
            $sure = Read-Host "Hide EVERYTHING except the vault launcher? Type YES"
            if ($sure -eq 'YES') { Hide-AllItems }
            Pause
        }
        '8' { Restore-AllItems; Pause }
        '0' { exit 0 }
    }
}
