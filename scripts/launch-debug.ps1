param(
    [int]$Port = 9222
)

$ErrorActionPreference = "Stop"

# Close any existing Vexa / vk-x-desktop instance cleanly
Get-Process | Where-Object { $_.ProcessName -match "^(Vexa|vk-x-desktop)$" } | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

$root = Split-Path -Parent $PSScriptRoot
$builtExe = Join-Path $root "src-tauri\target\release\vk-x-desktop.exe"
$releaseExe = Join-Path $root "release\Vexa.exe"

if (Test-Path $builtExe) {
    if (-not (Test-Path (Join-Path $root "release"))) {
        New-Item -ItemType Directory -Path (Join-Path $root "release") | Out-Null
    }
    Copy-Item -Force $builtExe $releaseExe
}

if (-not (Test-Path $releaseExe)) {
    Write-Error "Executable not found: $releaseExe"
    exit 1
}

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port"
$proc = Start-Process -FilePath $releaseExe -PassThru
Write-Host "LAUNCHED_PID=$($proc.Id) CDP_PORT=$Port EXE=$releaseExe"
