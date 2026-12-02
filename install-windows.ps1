#requires -Version 5.1
<#
    Installer Windows untuk Wadhwani Autopilot.

    Menyiapkan: Node.js LTS, dependensi npm (npm ci), browser Chromium
    untuk Playwright, 9Router, file .env dari .env.example, lalu verifikasi
    (typecheck + tes regresi).

    Pemakaian:
        powershell -NoProfile -ExecutionPolicy Bypass -File install-windows.ps1
    atau klik dua kali "Pasang Bot Windows.bat".

    Opsi:
        -AiBaseUrl <url>        isi AI_BASE_URL di .env
        -AiApiKey <key>         isi AI_API_KEY di .env
        -AiModel <nama>         isi AI_MODEL di .env
        -AiVisionModel <nama>   isi AI_VISION_MODEL di .env (opsional)
        -NonInteractive         jangan bertanya, pakai nilai yang diberikan
        -SkipBrowser            lewati unduh Chromium Playwright
        -SkipTests              lewati npm test (typecheck tetap jalan)
#>
[CmdletBinding()]
param(
    [string]$AiBaseUrl,
    [string]$AiApiKey,
    [string]$AiModel,
    [string]$AiVisionModel,
    [switch]$NonInteractive,
    [switch]$SkipBrowser,
    [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'
# PowerShell 7.4+: jangan ubah exit code program native jadi exception.
$PSNativeCommandUseErrorActionPreference = $false

$root = $PSScriptRoot
if (-not $root) { $root = (Get-Location).Path }
Set-Location $root

$envPath = Join-Path $root '.env'
$examplePath = Join-Path $root '.env.example'
$interactive = (-not $NonInteractive) -and [Environment]::UserInteractive

function Write-Step([string]$text) {
    Write-Host ""
    Write-Host "== $text" -ForegroundColor Cyan
}
function Write-Ok([string]$text) { Write-Host "   OK   $text" -ForegroundColor Green }
function Write-Note([string]$text) { Write-Host "        $text" }
function Write-Warn([string]$text) { Write-Host "   !!!  $text" -ForegroundColor Yellow }
function Stop-Install([int]$code, [string]$text) {
    Write-Host ""
    Write-Host "GAGAL: $text" -ForegroundColor Red
    Write-Host "Instalasi belum selesai. Perbaiki hal di atas lalu jalankan ulang installer." -ForegroundColor Red
    exit $code
}
function Mask-Secret([string]$value) {
    if ([string]::IsNullOrWhiteSpace($value)) { return '(kosong)' }
    if ($value.Length -le 8) { return '***' }
    return $value.Substring(0, 4) + '...' + $value.Substring($value.Length - 2)
}

function Get-EnvValue([string]$path, [string]$key) {
    if (-not (Test-Path $path)) { return '' }
    foreach ($line in [System.IO.File]::ReadAllLines($path)) {
        if ($line -match "^\s*$([regex]::Escape($key))\s*=(.*)$") { return $matches[1].Trim() }
    }
    return ''
}

function Refresh-NodePath {
    $pathEntries = @()
    foreach ($scope in @('Machine', 'User')) {
        $scopePath = [Environment]::GetEnvironmentVariable('Path', $scope)
        if ($scopePath) { $pathEntries += $scopePath -split ';' }
    }

    $nodeDirs = @()
    if ($env:ProgramFiles) { $nodeDirs += Join-Path $env:ProgramFiles 'nodejs' }
    if (${env:ProgramFiles(x86)}) { $nodeDirs += Join-Path ${env:ProgramFiles(x86)} 'nodejs' }
    if ($env:APPDATA) { $nodeDirs += Join-Path $env:APPDATA 'npm' }
    $nodeDirs = $nodeDirs | Where-Object { Test-Path $_ }

    $env:Path = (@($nodeDirs) + @($env:Path -split ';') + @($pathEntries) |
        Where-Object { $_ } | Select-Object -Unique) -join ';'
}

function Install-Node([bool]$upgrade) {
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget) {
        Write-Note "Mencoba memasang Node.js LTS melalui WinGet..."
        if ($upgrade) {
            $wingetArgs = @('upgrade', '--id', 'OpenJS.NodeJS.LTS', '--exact', '--silent', '--accept-source-agreements', '--accept-package-agreements')
        } else {
            $wingetArgs = @('install', '--id', 'OpenJS.NodeJS.LTS', '--exact', '--silent', '--accept-source-agreements', '--accept-package-agreements')
        }
        & $winget.Source @wingetArgs
        if ($LASTEXITCODE -eq 0 -or $LASTEXITCODE -eq 3010) {
            Write-Ok "WinGet menyelesaikan pemasangan Node.js"
            return
        }
        Write-Warn "WinGet gagal (exit code $LASTEXITCODE); mencoba installer MSI resmi Node.js."
    } else {
        Write-Note "WinGet tidak tersedia; menggunakan installer MSI resmi Node.js."
    }

    $installerPath = Join-Path $env:TEMP ("wadhwani-node-" + [guid]::NewGuid().ToString('N') + '.msi')
    try {
        $releaseIndex = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 60
        $release = $releaseIndex | Where-Object {
            $_.lts -and [int](($_.version -replace '^v(\d+).*$', '$1')) -ge 22
        } | Select-Object -First 1
        if (-not $release) { Stop-Install 1 "Versi Node.js LTS 22+ tidak ditemukan." }

        $architecture = $env:PROCESSOR_ARCHITEW6432
        if (-not $architecture) { $architecture = $env:PROCESSOR_ARCHITECTURE }
        if ($architecture -match 'ARM64') {
            $nodeArch = 'arm64'
        } elseif ([Environment]::Is64BitOperatingSystem) {
            $nodeArch = 'x64'
        } else {
            $nodeArch = 'x86'
        }

        $nodeVersion = [string]$release.version
        $downloadUrl = "https://nodejs.org/dist/$nodeVersion/node-$nodeVersion-$nodeArch.msi"
        Write-Note "Mengunduh Node.js $nodeVersion ($nodeArch) dari nodejs.org..."
        Invoke-WebRequest -Uri $downloadUrl -OutFile $installerPath -UseBasicParsing -TimeoutSec 300

        $signature = Get-AuthenticodeSignature -FilePath $installerPath
        if ($signature.Status -ne 'Valid') {
            Stop-Install 1 "Tanda tangan installer Node.js tidak valid; file MSI tidak dijalankan."
        }

        Write-Note "Menjalankan installer Node.js (Windows mungkin meminta konfirmasi administrator)..."
        $process = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') `
            -ArgumentList "/i `"$installerPath`" /qn /norestart" -Verb RunAs -Wait -PassThru
        if ($process.ExitCode -ne 0 -and $process.ExitCode -ne 3010) {
            Stop-Install 1 "Installer Node.js gagal (exit code $($process.ExitCode))."
        }
        Write-Ok "Node.js $nodeVersion terpasang"
    } catch {
        Stop-Install 1 "Node.js gagal dipasang otomatis: $($_.Exception.Message)"
    } finally {
        if (Test-Path -LiteralPath $installerPath) {
            Remove-Item -LiteralPath $installerPath -Force
        }
    }
}

function Set-EnvValue([string]$path, [string]$key, [string]$value) {
    $lines = [System.Collections.Generic.List[string]]::new([System.IO.File]::ReadAllLines($path))
    $pattern = "^\s*$([regex]::Escape($key))\s*="
    $done = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match $pattern) {
            $lines[$i] = "$key=$value"
            $done = $true
            break
        }
    }
    if (-not $done) { $lines.Add("$key=$value") }
    [System.IO.File]::WriteAllLines($path, $lines, (New-Object System.Text.UTF8Encoding($false)))
}

Write-Host ""
Write-Host "  Wadhwani Autopilot - installer Windows" -ForegroundColor White
Write-Host "  Folder proyek: $root" -ForegroundColor DarkGray

# ---------------------------------------------------------------- 1. prasyarat
Write-Step "1/6  Menyiapkan Node.js, npm, dan file proyek"

if (-not (Test-Path (Join-Path $root 'package.json'))) {
    Stop-Install 1 "package.json tidak ditemukan. Jalankan installer dari folder proyek."
}
if (-not (Test-Path $examplePath)) {
    Stop-Install 1 ".env.example tidak ditemukan. Salinan proyek tidak lengkap."
}

$nodeMajor = 0
if (Get-Command node -ErrorAction SilentlyContinue) {
    $nodeVersion = (& node -v 2>&1 | Out-String).Trim()
    if ($nodeVersion -match '^v?(\d+)') { $nodeMajor = [int]$matches[1] }
}
if ($nodeMajor -lt 22) {
    if ($nodeMajor -eq 0) {
        Write-Warn "Node.js belum terpasang."
        Install-Node $false
    } else {
        Write-Warn "Node.js $nodeVersion terlalu lama; memperbarui ke versi LTS 22 atau lebih baru."
        Install-Node $true
    }
    Refresh-NodePath
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Stop-Install 1 "Node.js tidak ditemukan setelah pemasangan. Tutup terminal, buka lagi, lalu jalankan installer."
}
$nodeVersion = (& node -v 2>&1 | Out-String).Trim()
$nodeMajor = 0
if ($nodeVersion -match '^v?(\d+)') { $nodeMajor = [int]$matches[1] }
if ($nodeMajor -lt 22) {
    Stop-Install 1 "Node.js $nodeVersion tidak memenuhi kebutuhan (versi 22+). Tutup terminal, buka lagi, lalu jalankan installer."
}
Write-Ok "Node.js $nodeVersion"

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Stop-Install 1 "npm tidak ditemukan di PATH. Pasang ulang Node.js dengan opsi npm."
}
$npmVersion = (& npm -v 2>&1 | Out-String).Trim()
Write-Ok "npm $npmVersion"

# ----------------------------------------------------------- 2. dependensi npm
Write-Step "2/6  Memasang dependensi proyek npm"

$needInstall = $true
if (Test-Path (Join-Path $root 'node_modules')) {
    & npm ls --depth=0 --silent 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) {
        $needInstall = $false
        Write-Ok "node_modules sudah lengkap, langkah ini dilewati"
    } else {
        Write-Warn "node_modules tidak konsisten dengan package-lock.json"
    }
}

if ($needInstall) {
    Write-Note "Menjalankan npm ci (unduh dari registry npm, butuh internet)..."
    & npm ci
    if ($LASTEXITCODE -ne 0) {
        Write-Warn "npm ci gagal."
        Write-Note "Coba periksa koneksi internet atau hapus folder node_modules lalu jalankan ulang."
        Stop-Install 2 "npm ci gagal (exit code $LASTEXITCODE)."
    }
    Write-Ok "Dependensi terpasang dari package-lock.json"
}

# --------------------------------------------------- 3. browser Playwright
Write-Step "3/6  Menyiapkan browser Chromium untuk Playwright"
if ($SkipBrowser) {
    Write-Warn "Dilewati karena -SkipBrowser. Bot tidak bisa jalan tanpa Chromium."
} else {
    & npx playwright install chromium
    if ($LASTEXITCODE -ne 0) {
        Stop-Install 3 "Unduh Chromium gagal (exit code $LASTEXITCODE). Periksa internet lalu jalankan ulang."
    }
    Write-Ok "Chromium Playwright siap"
}

# -------------------------------------------------------------- 4. 9Router
Write-Step "4/6  Memeriksa dan memasang 9Router"

$globalPrefix = (& npm config get prefix 2>&1 | Out-String).Trim()
if ($globalPrefix -and (Test-Path $globalPrefix)) {
    $env:Path = "$globalPrefix;$env:Path"
}
$routerCommand = Get-Command 9router -ErrorAction SilentlyContinue
$routerShim = if ($globalPrefix) { Join-Path $globalPrefix '9router.cmd' } else { '' }
if (-not $routerCommand -and $routerShim -and (Test-Path $routerShim)) {
    $routerCommand = Get-Item -LiteralPath $routerShim
}
if ($routerCommand) {
    Write-Ok "Perintah 9router sudah tersedia, pemasangan dilewati"
} else {
    Write-Note "Memasang paket resmi 9Router melalui npm (butuh internet)..."
    & npm install --global 9router
    if ($LASTEXITCODE -ne 0) {
        Stop-Install 4 "Pemasangan 9Router gagal (exit code $LASTEXITCODE)."
    }
    if ($globalPrefix) { $env:Path = "$globalPrefix;$env:Path" }
    $routerCommand = Get-Command 9router -ErrorAction SilentlyContinue
    if (-not $routerCommand) {
        Stop-Install 4 "Paket 9Router terpasang tetapi perintah 9router tidak ditemukan di PATH."
    }
    Write-Ok "9Router terpasang"
}

# ------------------------------------------------------------- 5. file .env
Write-Step "5/6  Menyiapkan .env untuk 9Router"

if (Test-Path $envPath) {
    Write-Ok ".env sudah ada, nilai lama dipertahankan"
} else {
    Copy-Item -LiteralPath $examplePath -Destination $envPath
    Write-Ok ".env dibuat dari .env.example"
}

$currentBase = Get-EnvValue $envPath 'AI_BASE_URL'
$currentKey = Get-EnvValue $envPath 'AI_API_KEY'
$currentModel = Get-EnvValue $envPath 'AI_MODEL'

if ($interactive) {
    Write-Note "Tekan Enter untuk memakai nilai dalam kurung siku."
    $ans = Read-Host "   AI_BASE_URL [$currentBase]"
    if ($ans.Trim()) { $AiBaseUrl = $ans.Trim() }
    $ans = Read-Host "   AI_API_KEY [$(Mask-Secret $currentKey)]"
    if ($ans.Trim()) { $AiApiKey = $ans.Trim() }
    $ans = Read-Host "   AI_MODEL [$currentModel]"
    if ($ans.Trim()) { $AiModel = $ans.Trim() }
    $ans = Read-Host "   AI_VISION_MODEL (opsional, Enter untuk lewati)"
    if ($ans.Trim()) { $AiVisionModel = $ans.Trim() }
}

if ($AiBaseUrl) {
    if ($AiBaseUrl -notmatch '^https?://') {
        Stop-Install 4 "AI_BASE_URL harus diawali http:// atau https:// (contoh: http://localhost:20128/v1)."
    }
    Set-EnvValue $envPath 'AI_BASE_URL' $AiBaseUrl
}
if ($AiApiKey) { Set-EnvValue $envPath 'AI_API_KEY' $AiApiKey }
if ($AiModel) { Set-EnvValue $envPath 'AI_MODEL' $AiModel }
if ($AiVisionModel) { Set-EnvValue $envPath 'AI_VISION_MODEL' $AiVisionModel }

$finalKey = Get-EnvValue $envPath 'AI_API_KEY'
$finalModel = Get-EnvValue $envPath 'AI_MODEL'
$finalBase = Get-EnvValue $envPath 'AI_BASE_URL'
Write-Note "AI_BASE_URL = $finalBase"
Write-Note "AI_API_KEY  = $(Mask-Secret $finalKey)"
Write-Note "AI_MODEL    = $finalModel"

$envBelumLengkap = $false
if ([string]::IsNullOrWhiteSpace($finalKey) -or $finalKey -eq 'isi-api-key-9router') {
    Write-Warn "AI_API_KEY masih kosong/contoh. Bot tidak bisa meminta jawaban AI."
    $envBelumLengkap = $true
}
if ([string]::IsNullOrWhiteSpace($finalModel) -or $finalModel -eq 'isi-nama-model') {
    Write-Warn "AI_MODEL masih kosong/contoh. Isi dengan nama model yang ada di 9Router."
    $envBelumLengkap = $true
}
if ($envBelumLengkap) {
    Write-Note "Buka file .env di editor teks dan lengkapi nilainya, lalu jalankan verifikasi di bawah."
}

# --------------------------------------------------------- 6. verifikasi
Write-Step "6/6  Verifikasi instalasi"

Write-Note "Menjalankan npm run typecheck..."
& npm run typecheck
if ($LASTEXITCODE -ne 0) {
    Stop-Install 5 "Typecheck gagal (exit code $LASTEXITCODE). Lihat pesan di atas."
}
Write-Ok "Typecheck lulus"

if ($SkipTests) {
    Write-Warn "Tes regresi dilewati karena -SkipTests"
} else {
    Write-Note "Menjalankan npm test (halaman simulasi lokal, tidak menyentuh akun kursus)..."
    & npm test
    if ($LASTEXITCODE -ne 0) {
        Stop-Install 5 "Tes regresi gagal (exit code $LASTEXITCODE). Lihat pesan di atas."
    }
    Write-Ok "Tes regresi lulus"
}

# ------------------------------------------------------------- ringkasan
Write-Host ""
Write-Host "==============================================================" -ForegroundColor Green
Write-Host " Instalasi selesai." -ForegroundColor Green
Write-Host "==============================================================" -ForegroundColor Green
Write-Host ""
Write-Host " Langkah berikutnya:"
Write-Host "   1. Jalankan perintah '9router' untuk membuka dashboard jika 9Router belum berjalan."
Write-Host "      Hubungkan penyedia/model di dashboard 9Router, lalu gunakan API key dan nama model"
Write-Host "      yang tersedia untuk mengisi .env. Endpoint bawaan: http://localhost:20128/v1"
Write-Host "   2. Klik dua kali 'Mulai Bot.bat'"
Write-Host "      Panel Asisten Belajar terbuka di http://127.0.0.1:4317"
Write-Host "   3. Sesi pertama: isi 'Berhenti setelah' = 1 pelajaran, klik 'Pilih pelajaran',"
Write-Host "      login sendiri di jendela kursus, buka satu pelajaran, lalu 'Sudah, lanjutkan'."
Write-Host ""
Write-Host " Perintah verifikasi ulang kapan saja:"
Write-Host "   npm run typecheck"
Write-Host "   npm test"
Write-Host ""
if ($envBelumLengkap) {
    Write-Host " Catatan: .env belum lengkap (lihat peringatan di atas)." -ForegroundColor Yellow
    Write-Host ""
}
exit 0
