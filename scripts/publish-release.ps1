param(
  [Parameter(Mandatory = $true)]
  [string]$Version,
  [string]$Notes = "Обновление Vexa",
  [string]$Repo = "vampirelol1/vkdecktop"
)

$ErrorActionPreference = "Stop"
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path

$keyPath = "$env:USERPROFILE\.tauri\vexa.key"
if (-not (Test-Path $keyPath)) {
  throw "Signing key not found at $keyPath"
}

$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $keyPath -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""

# Sync version in package.json, tauri.conf.json, and Cargo.toml
$pkg = Get-Content "package.json" -Raw | ConvertFrom-Json
$pkg.version = $Version
$pkg | ConvertTo-Json -Depth 20 | Set-Content "package.json" -Encoding UTF8

$tauri = Get-Content "src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json
$tauri.version = $Version
$tauri | ConvertTo-Json -Depth 20 | Set-Content "src-tauri\tauri.conf.json" -Encoding UTF8

$cargo = Get-Content "src-tauri\Cargo.toml" -Raw
$cargo = $cargo -replace '(?m)^version\s*=\s*"[^"]+"', "version = `"$Version`""
Set-Content "src-tauri\Cargo.toml" -Value $cargo -Encoding UTF8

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
