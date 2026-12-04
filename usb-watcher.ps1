$ErrorActionPreference = 'SilentlyContinue'
$seenDrives = @{}

Write-Host "Memora USB Auto-Receiver Watcher is running..." -ForegroundColor Cyan
Write-Host "Waiting for USB drive 'Mr Kali'..." -ForegroundColor Gray

while ($true) {
    $drives = [System.IO.DriveInfo]::GetDrives() | Where-Object {
        $_.DriveType -eq 'Removable' -and $_.IsReady -and ($_.VolumeLabel -eq 'Mr Kali' -or (Test-Path (Join-Path $_.Name 'server.js')))
    }

    $currentNames = @()
    foreach ($d in $drives) {
        $root = $d.Name
        $currentNames += $root

        if (-not $seenDrives.ContainsKey($root)) {
            $seenDrives[$root] = $true
            Write-Host "[Detected] USB drive at $root - syncing Receive/ from GitHub..." -ForegroundColor Yellow

            try {
                $tmp = Join-Path $env:TEMP ("memora-rx-" + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + ".tar.gz")
                Invoke-WebRequest -Uri "https://github.com/Seif796/memora/archive/refs/heads/main.tar.gz" -OutFile $tmp -UseBasicParsing
                $rxDir = Join-Path $root "Receive"
                if (Test-Path $rxDir) { Copy-Item $rxDir (Join-Path $root "Receive.bak") -Recurse -Force }
                New-Item -ItemType Directory -Path $rxDir -Force | Out-Null
                tar -xzf $tmp --strip-components=1 -C $root memora-main/Receive
                Remove-Item $tmp -Force
                Write-Host "[Done] Receive/ updated on $root" -ForegroundColor Green
            }
            catch {
                Write-Host "[Error] Could not sync: $($_.Exception.Message)" -ForegroundColor Red
            }
        }
    }

    foreach ($k in @($seenDrives.Keys)) {
        if ($currentNames -notcontains $k) {
            $seenDrives.Remove($k)
        }
    }

    Start-Sleep -Seconds 3
}
