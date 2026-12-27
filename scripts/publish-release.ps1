param(
  [Parameter(Mandatory = $true)]
  [string]$Version,
  [string]$Notes = "Обновление Vexa",
  [string]$Repo = "vampirelol1/vkdecktop"
)

$ErrorActionPreference = "Stop"
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$keyPath = "$env:USERPROFILE\.tauri\vexa.key"
if (-not (Test-Path $keyPath)) {
  throw "Signing key not found at $keyPath"
}

$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $keyPath -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""

# Sync version in package.json, tauri.conf.json, and Cargo.toml (UTF-8 without BOM)
$pkgPath = Join-Path (Get-Location).Path "package.json"
$pkg = [System.IO.File]::ReadAllText($pkgPath, $utf8NoBom) | ConvertFrom-Json
$pkg.version = $Version
[System.IO.File]::WriteAllText($pkgPath, ($pkg | ConvertTo-Json -Depth 20), $utf8NoBom)

$tauriPath = Join-Path (Get-Location).Path "src-tauri\tauri.conf.json"
$tauri = [System.IO.File]::ReadAllText($tauriPath, $utf8NoBom) | ConvertFrom-Json
$tauri.version = $Version
[System.IO.File]::WriteAllText($tauriPath, ($tauri | ConvertTo-Json -Depth 20), $utf8NoBom)

$cargoPath = Join-Path (Get-Location).Path "src-tauri\Cargo.toml"
$cargo = [System.IO.File]::ReadAllText($cargoPath, $utf8NoBom)
$cargo = $cargo -replace '(?m)^version\s*=\s*"[^"]+"', "version = `"$Version`""
[System.IO.File]::WriteAllText($cargoPath, $cargo, $utf8NoBom)

npx.cmd tauri build
if ($LASTEXITCODE -ne 0) { throw "tauri build failed" }

$nsisDir = "src-tauri\target\release\bundle\nsis"
$setupExe = Join-Path $nsisDir "Vexa_${Version}_x64-setup.exe"
$sigFile = "${setupExe}.sig"
if (-not (Test-Path $setupExe) -or -not (Test-Path $sigFile)) {
  throw "Expected signed installer artifacts missing in $nsisDir"
}

$sig = (Get-Content $sigFile -Raw).Trim()
$latest = [ordered]@{
  version   = $Version
  notes     = $Notes
  pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = [ordered]@{
    "windows-x86_64" = [ordered]@{
      signature = $sig
      url       = "https://github.com/$Repo/releases/download/v${Version}/Vexa_${Version}_x64-setup.exe"
    }
  }
}

$latestPath = Join-Path $env:TEMP "latest.json"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($latestPath, ($latest | ConvertTo-Json -Depth 10), $utf8NoBom)

gh release create "v$Version" $setupExe $sigFile $latestPath --repo $Repo --title "Vexa v$Version" --notes $Notes
Write-Host "Published Vexa v$Version to $Repo" -ForegroundColor Green
