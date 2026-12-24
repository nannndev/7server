# 7Server Windows PowerShell Installer
# Installs Node 22+ if missing, downloads the latest GitHub Release tarball,
# sets up $HOME\.7server\app and $HOME\.7server\bin\7server.cmd, and adds to PATH.
# Usage:
#   irm https://raw.githubusercontent.com/nannndev/7server/main/install.ps1 | iex

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13

$Repo = "nannndev/7server"
$InstallDir = Join-Path $HOME ".7server\app"
$BinDir = Join-Path $HOME ".7server\bin"
$DataDir = Join-Path $HOME ".7server"
$Port = if ($env:SEVENSERVER_PORT) { $env:SEVENSERVER_PORT } else { "5001" }
$HostAddr = if ($env:SEVENSERVER_HOST) { $env:SEVENSERVER_HOST } else { "127.0.0.1" }

function Write-Log ($msg) { Write-Host "==> $msg" -ForegroundColor Green }
function Write-Warn ($msg) { Write-Host "! $msg" -ForegroundColor Yellow }
function Write-Err ($msg) { Write-Host "x $msg" -ForegroundColor Red; exit 1 }

# 1. Check Node.js >= 22.13
Write-Log "Checking Node.js environment..."
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-Warn "Node.js not found on this system."
    $wingetCmd = Get-Command winget -ErrorAction SilentlyContinue
    if ($wingetCmd) {
        Write-Log "Installing Node.js 22 LTS via winget..."
        & winget install OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements --silent
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
    } else {
        Write-Err "Please install Node.js 22 LTS (https://nodejs.org) and run this installer again."
    }
}

try {
    $nodeVer = & node -v
    $verMatch = $nodeVer -replace '^v',''
    $parts = $verMatch.Split('.')
    $maj = [int]$parts[0]
    $min = [int]$parts[1]
    if ($maj -lt 22 -or ($maj -eq 22 -and $min -lt 13)) {
        Write-Err "Found Node.js $nodeVer, but 7Server requires Node.js >= 22.13.0. Please upgrade Node.js."
    }
    Write-Log "Found Node.js $nodeVer (compatible)"
} catch {
    Write-Err "Could not verify Node.js version. Please ensure Node.js >= 22.13 is in your PATH."
}

# 2. Resolve latest version
Write-Log "Resolving latest 7Server release from GitHub..."
$apiUrl = "https://api.github.com/repos/$Repo/releases/latest"
try {
    $release = Invoke-RestMethod -Uri $apiUrl -Headers @{ "User-Agent" = "7Server-Installer" }
    $version = ($release.tag_name -replace '^v','')
} catch {
    Write-Err "Could not resolve latest release version from GitHub."
}

Write-Log "Target version: v$version"

# 3. Download tarball
$tarballUrl = "https://github.com/$Repo/releases/download/v${version}/nannndev-7server-${version}.tgz"
$legacyUrl = "https://github.com/$Repo/releases/download/v${version}/sevenserver-${version}.tgz"
$tempTgz = [System.IO.Path]::GetTempFileName() + ".tgz"

Write-Log "Downloading 7Server package..."
try {
    Invoke-WebRequest -Uri $tarballUrl -OutFile $tempTgz -UseBasicParsing
} catch {
    Write-Log "Trying fallback tarball location..."
    try {
        Invoke-WebRequest -Uri $legacyUrl -OutFile $tempTgz -UseBasicParsing
    } catch {
        Write-Err "Failed to download 7Server release tarball."
    }
}

# 4. Extract into app directory
Write-Log "Installing into $InstallDir..."
$newAppDir = Join-Path $HOME ".7server\app_new"
if (Test-Path $newAppDir) { Remove-Item -Recurse -Force $newAppDir }
New-Item -ItemType Directory -Path $newAppDir -Force | Out-Null
New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

try {
    tar -xzf $tempTgz --strip-components=1 -C $newAppDir
} catch {
    Write-Err "Failed to extract tarball. Ensure tar (built into Windows 10/11) is available."
} finally {
    if (Test-Path $tempTgz) { Remove-Item -Force $tempTgz }
}

# Install dependencies if needed
Push-Location $newAppDir
try {
    & npm install --omit=dev --no-audit --no-fund *>$null
} catch {}
Pop-Location

# Stop any currently running 7Server server process from $InstallDir so port $Port is free and files aren't locked
try {
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*$InstallDir\dist\server.js*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
} catch {}

# Mirror into $InstallDir in-place with robocopy (safe even when invoked via `7server update` on Windows).
# npm pack dates every file 1985-10-26, so a file that kept its size (index.html, package.json) looks unchanged
# to robocopy. /IS /IT do not cover that on Windows 11 (it also needs /IM, which older versions reject), so give
# the new files today's date first.
$now = Get-Date
Get-ChildItem -Path $newAppDir -Recurse -File -Force | ForEach-Object { $_.LastWriteTime = $now }
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
& robocopy $newAppDir $InstallDir /MIR /IS /IT /R:3 /W:1 /NFL /NDL /NJH /NJS /NC /NS /NP | Out-Null
$rc = $LASTEXITCODE
if ($rc -ge 8) {
    Remove-Item -Recurse -Force $newAppDir -ErrorAction SilentlyContinue
    Write-Err "Failed to copy 7Server files into $InstallDir (robocopy exit code $rc). Make sure no running 7server instance is locking files and retry."
}
# Explicitly ensure package.json is updated and matches target version
Copy-Item -Path (Join-Path $newAppDir "package.json") -Destination (Join-Path $InstallDir "package.json") -Force
Remove-Item -Recurse -Force $newAppDir -ErrorAction SilentlyContinue
if (-not (Test-Path (Join-Path $InstallDir "bin\7server.js")) -or -not (Test-Path (Join-Path $InstallDir "dist\client\index.html"))) {
    Write-Err "Installation verification failed: required files missing in $InstallDir."
}
# The page and its scripts must come from the same release, or the dashboard stays blank.
$clientDir = Join-Path $InstallDir "dist\client"
$indexHtml = Get-Content (Join-Path $clientDir "index.html") -Raw
foreach ($m in [regex]::Matches($indexHtml, '(?:src|href)="/(assets/[^"]+)"')) {
    if (-not (Test-Path (Join-Path $clientDir $m.Groups[1].Value))) {
        Write-Err "Installation verification failed: index.html needs $($m.Groups[1].Value), which is missing in $clientDir. Stop 7server and run the installer again."
    }
}
$installedVer = (Get-Content (Join-Path $InstallDir "package.json") -Raw | ConvertFrom-Json).version
if ($installedVer -ne $version) {
    Write-Err "Version mismatch after install: expected v$version but found v$installedVer in $InstallDir\package.json."
}

# 5. Create launcher scripts in bin
New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
$cmdScript = Join-Path $BinDir "7server.cmd"
$psScript = Join-Path $BinDir "7server.ps1"
$jsLauncher = Join-Path $InstallDir "bin\7server.js"

"@echo off`r`nnode `"$jsLauncher`" %*`r`n" | Set-Content -Path $cmdScript -Encoding Ascii
"& node `"$jsLauncher`" @args`r`n" | Set-Content -Path $psScript -Encoding Ascii

# 6. Ensure bin directory is in User PATH
$userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
if ($userPath -notlike "*$BinDir*") {
    Write-Log "Adding $BinDir to User PATH..."
    [System.Environment]::SetEnvironmentVariable("Path", "$BinDir;$userPath", "User")
    $env:Path = "$BinDir;$env:Path"
}

Write-Log "7Server v$version installed successfully!"
Write-Host ""
Write-Host "  To start 7Server anytime, type:" -ForegroundColor Cyan
Write-Host "    7server" -ForegroundColor White
Write-Host ""
Write-Host "  To update in the future, type:" -ForegroundColor Cyan
Write-Host "    7server update" -ForegroundColor White
Write-Host ""
Write-Log "Launching 7Server on http://${HostAddr}:${Port}..."
& node "$jsLauncher" --host $HostAddr --port $Port
