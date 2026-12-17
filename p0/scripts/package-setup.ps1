# Build one versioned NSIS setup installer for Arthas Studio.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$P0Dir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$AppDir = Join-Path $P0Dir 'app'
$ReleaseDir = Join-Path $P0Dir 'artifacts\release'
$PackageJsonPath = Join-Path $AppDir 'package.json'
$PackageLockPath = Join-Path $AppDir 'package-lock.json'
$TauriConfigPath = Join-Path $AppDir 'src-tauri\tauri.conf.json'
$CargoTomlPath = Join-Path $AppDir 'src-tauri\Cargo.toml'

# This project keeps its build tools and caches on E:\MyDevelopTool.
$NodeDir = 'E:\MyDevelopTool\nodejs'
$NpmCmd = Join-Path $NodeDir 'npm.cmd'
$CargoHome = 'E:\MyDevelopTool\rust\.cargo'
$RustupHome = 'E:\MyDevelopTool\rust\.rustup'
$CargoBin = Join-Path $CargoHome 'bin'
$MingwBin = 'E:\MyDevelopTool\msys2\msys64\mingw64\bin'
$NsisHome = 'E:\MyDevelopTool\cache\tauri\NSIS-3.13'
$NsisBin = Join-Path $NsisHome 'Bin'
$BuildTemp = 'E:\MyDevelopTool\tmp'
$BuildLocalAppData = 'E:\MyDevelopTool\cache\LocalAppData'
$NpmCache = 'E:\MyDevelopTool\cache\npm'

$requiredFiles = @(
    (Join-Path $NodeDir 'node.exe'),
    $NpmCmd,
    (Join-Path $CargoBin 'cargo.exe'),
    (Join-Path $CargoBin 'rustc.exe'),
    (Join-Path $NsisBin 'makensis.exe')
)
foreach ($path in $requiredFiles) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required build tool not found: $path" }
}
$requiredDirs = @($RustupHome, $MingwBin, $BuildTemp, $BuildLocalAppData)
foreach ($path in $requiredDirs) {
    if (-not (Test-Path -LiteralPath $path -PathType Container)) { throw "Required build directory not found: $path" }
}
foreach ($path in @($PackageJsonPath, $PackageLockPath, $TauriConfigPath, $CargoTomlPath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Project file not found: $path" }
}

$env:CARGO_HOME = $CargoHome
$env:RUSTUP_HOME = $RustupHome
$env:TMP = $BuildTemp
$env:TEMP = $BuildTemp
$env:LOCALAPPDATA = $BuildLocalAppData
$env:npm_config_cache = $NpmCache
$env:NSISDIR = $NsisHome
$env:PATH = "$NodeDir;$CargoBin;$MingwBin;$NsisHome;$NsisBin;$env:PATH"
New-Item -ItemType Directory -Force -Path $NpmCache | Out-Null

function Set-ProjectText {
    param([string]$Path, [string]$Text)
    $bytes = [IO.File]::ReadAllBytes($Path)
    $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
    [IO.File]::WriteAllText($Path, $Text, [Text.UTF8Encoding]::new($hasBom))
}
function Replace-VersionFields {
    param([string]$Text, [string]$Pattern, [int]$ExpectedCount, [string]$Label)
    $regex = [regex]::new($Pattern)
    $matches = $regex.Matches($Text)
    if ($matches.Count -ne $ExpectedCount) {
        throw "Expected $ExpectedCount version field(s) in $Label, found $($matches.Count). No build was started."
    }
    $evaluator = [System.Text.RegularExpressions.MatchEvaluator]{
        param($match)
        $match.Groups[1].Value + $script:NextVersion + $match.Groups[2].Value
    }
    return $regex.Replace($Text, $evaluator)
}

$originalTexts = @{}
$originalBytes = @{}
$writtenPaths = [System.Collections.Generic.List[string]]::new()
try {
    $packageText = [IO.File]::ReadAllText($PackageJsonPath)
    $packageLockText = [IO.File]::ReadAllText($PackageLockPath)
    $tauriText = [IO.File]::ReadAllText($TauriConfigPath)
    $cargoText = [IO.File]::ReadAllText($CargoTomlPath)

    $packageInfo = $packageText | ConvertFrom-Json
    $tauriInfo = $tauriText | ConvertFrom-Json
    $cargoVersionMatch = [regex]::Match($cargoText, '(?m)^version[ \t]*=[ \t]*"([^"]+)"[ \t]*\r?$')
    if (-not $cargoVersionMatch.Success) { throw 'Could not read package version from src-tauri\Cargo.toml.' }

    $currentVersion = [string]$tauriInfo.version
    $cargoVersion = $cargoVersionMatch.Groups[1].Value
    if ($currentVersion -ne [string]$packageInfo.version -or $currentVersion -ne $cargoVersion) {
        throw "Version mismatch: package.json=$($packageInfo.version), tauri.conf.json=$currentVersion, Cargo.toml=$cargoVersion. Align them before packaging."
    }
    $semver = [regex]::Match($currentVersion, '^(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)$')
    if (-not $semver.Success) { throw "Expected a major.minor.patch version, got '$currentVersion'." }
    $script:NextVersion = '{0}.{1}.{2}' -f [int]$semver.Groups['major'].Value, [int]$semver.Groups['minor'].Value, ([int]$semver.Groups['patch'].Value + 1)

    $jsonPattern = '("version"[ \t\r\n]*:[ \t\r\n]*")[^"]+(")'
    $packageLockPattern = '("name"[ \t\r\n]*:[ \t\r\n]*"arthas-studio"[ \t\r\n]*,[ \t\r\n]*"version"[ \t\r\n]*:[ \t\r\n]*")[^"]+(")'
    $cargoPattern = '(?m)^([ \t]*version[ \t]*=[ \t]*")[^"]+("[ \t]*\r?$)'

    $packageNew = Replace-VersionFields $packageText $jsonPattern 1 'package.json'
    $tauriNew = Replace-VersionFields $tauriText $jsonPattern 1 'tauri.conf.json'
    $packageLockNew = Replace-VersionFields $packageLockText $packageLockPattern 2 'package-lock.json'
    $cargoNew = Replace-VersionFields $cargoText $cargoPattern 1 'Cargo.toml'

    $originalTexts[$PackageJsonPath] = $packageText
    $originalTexts[$PackageLockPath] = $packageLockText
    $originalTexts[$TauriConfigPath] = $tauriText
    $originalTexts[$CargoTomlPath] = $cargoText
    foreach ($path in @($PackageJsonPath, $PackageLockPath, $TauriConfigPath, $CargoTomlPath)) {
        $originalBytes[$path] = [IO.File]::ReadAllBytes($path)
    }

    $updates = @(
        @{ Path = $PackageJsonPath; Text = $packageNew },
        @{ Path = $PackageLockPath; Text = $packageLockNew },
        @{ Path = $TauriConfigPath; Text = $tauriNew },
        @{ Path = $CargoTomlPath; Text = $cargoNew }
    )
    foreach ($update in $updates) {
        $writtenPaths.Add($update.Path)
        Set-ProjectText $update.Path $update.Text
    }

    Write-Host "Building Arthas Studio $script:NextVersion (NSIS setup only)..." -ForegroundColor Cyan
    & $NpmCmd ci --prefix $AppDir --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE." }

    & $NpmCmd --prefix $AppDir run tauri -- build --bundles nsis --no-sign
    if ($LASTEXITCODE -ne 0) { throw "Tauri build failed with exit code $LASTEXITCODE." }

    $setupName = 'Arthas Studio_' + $script:NextVersion + '_x64-setup.exe'
    $setupSource = Join-Path $AppDir ('src-tauri\target\release\bundle\nsis\' + $setupName)
    if (-not (Test-Path -LiteralPath $setupSource -PathType Leaf)) { throw "Setup file not found: $setupSource" }
    New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null
    $setupDestination = Join-Path $ReleaseDir $setupName
    Copy-Item -LiteralPath $setupSource -Destination $setupDestination -Force
    $setupFile = Get-Item -LiteralPath $setupDestination

    Write-Host ''
    Write-Host ('Created: ' + $setupFile.FullName) -ForegroundColor Green
    Write-Host ('Size: {0:N2} MiB' -f ($setupFile.Length / 1MB)) -ForegroundColor Green
    Write-Host ('Version: ' + $script:NextVersion) -ForegroundColor Green
}
catch {
    $failureMessage = $_.Exception.Message
    $restoreErrors = [System.Collections.Generic.List[string]]::new()
    foreach ($path in $writtenPaths) {
        if ($originalBytes.ContainsKey($path)) {
            try { [IO.File]::WriteAllBytes($path, [byte[]]$originalBytes[$path]) }
            catch { $restoreErrors.Add(($path + ": " + $_.Exception.Message)) }
        }
    }
    if ($restoreErrors.Count -eq 0) {
        Write-Host ('Packaging failed; version files were restored. ' + $failureMessage) -ForegroundColor Red
    } else {
        Write-Host ('Packaging failed: ' + $failureMessage) -ForegroundColor Red
        Write-Host ('Could not restore every version file: ' + ($restoreErrors -join '; ')) -ForegroundColor Red
    }
    exit 1
}
