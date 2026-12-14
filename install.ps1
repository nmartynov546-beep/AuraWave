[CmdletBinding()]
param(
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$DistDir = Join-Path $ProjectRoot 'dist'
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\AuraWave'
$TargetExe = Join-Path $InstallDir 'AuraWave.exe'

$DesktopDir = [Environment]::GetFolderPath('Desktop')
$StartMenuProgramsDir = [Environment]::GetFolderPath('Programs')
$DesktopShortcut = Join-Path $DesktopDir 'AuraWave.lnk'
$StartMenuShortcut = Join-Path $StartMenuProgramsDir 'AuraWave.lnk'

function New-AppShortcut {
    param(
        [Parameter(Mandatory = $true)][string]$ShortcutPath,
        [Parameter(Mandatory = $true)][string]$ExePath,
        [Parameter(Mandatory = $true)][string]$WorkingDirectory
    )

    $parentDir = Split-Path -Parent $ShortcutPath
    if ($parentDir -and -not (Test-Path -LiteralPath $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }

    $wshShell = New-Object -ComObject WScript.Shell
    try {
        $shortcut = $wshShell.CreateShortcut($ShortcutPath)
        $shortcut.TargetPath = $ExePath
        $shortcut.WorkingDirectory = $WorkingDirectory
        $shortcut.IconLocation = "$ExePath,0"
        $shortcut.Description = 'AuraWave - SoundCloud Desktop'
        $shortcut.Save()
    }
    finally {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($wshShell)
    }
}

if ($Uninstall) {
    foreach ($shortcutPath in @($DesktopShortcut, $StartMenuShortcut)) {
        if (Test-Path -LiteralPath $shortcutPath) {
            Remove-Item -LiteralPath $shortcutPath -Force
            Write-Host "Removed shortcut: $shortcutPath"
        }
    }

    if (Test-Path -LiteralPath $InstallDir) {
        Remove-Item -LiteralPath $InstallDir -Recurse -Force
        Write-Host "Removed installation folder: $InstallDir"
    }
    else {
        Write-Host "Installation folder not found: $InstallDir"
    }

    Write-Host 'AuraWave uninstalled.'
    exit 0
}

$DistExe = Join-Path $DistDir 'AuraWave.exe'
if (-not (Test-Path -LiteralPath $DistExe)) {
    Write-Error "Build output not found at '$DistExe'. Run cargo build --release first."
    exit 1
}

if (-not (Test-Path -LiteralPath $InstallDir)) {
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
}

Copy-Item -LiteralPath $DistExe -Destination $TargetExe -Force

New-AppShortcut -ShortcutPath $DesktopShortcut -ExePath $TargetExe -WorkingDirectory $InstallDir
New-AppShortcut -ShortcutPath $StartMenuShortcut -ExePath $TargetExe -WorkingDirectory $InstallDir

Write-Host "Installed to: $InstallDir"
Write-Host "Created shortcut: $DesktopShortcut"
Write-Host "Created shortcut: $StartMenuShortcut"
