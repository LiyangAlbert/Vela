# Run only in a clean disposable x64 Windows 10/11 user profile.
$ErrorActionPreference = 'Stop'
$installer = (Resolve-Path (Join-Path $PSScriptRoot '..\..\out\Vela-Setup-0.5.10-x64.exe')).Path
$dir = Join-Path $env:LOCALAPPDATA 'Programs\Vela'
$app = Join-Path $dir 'Vela.exe'
$config = Join-Path $env:APPDATA 'Vela'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vela.ResearchWorkspace'
$scheme = 'HKCU:\Software\Classes\vela'
$command = Join-Path $scheme 'shell\open\command'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Vela.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Vela.lnk'
foreach ($path in @($dir, $config, $key, $scheme, $shortcut, $desktop, 'HKLM:\Software\Classes\vela')) {
    if (Test-Path -LiteralPath $path) { throw "Use a fresh profile. Existing path $path" }
}

function Invoke-VelaSetup {
    $proc = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -Wait
    return $proc.ExitCode
}

function Assert-VelaInstall {
    $code = Invoke-VelaSetup
    if ($code -ne 0) { throw "Setup exited with $code" }
    $reg = Get-ItemProperty -LiteralPath $key
    if ($reg.DisplayVersion -ne '0.5.10' -or $reg.InstallLocation -ne $dir -or $reg.SupportsUpdateShutdown -ne 1) {
        throw 'Incorrect uninstall or update registration'
    }
    foreach ($name in @('Vela.exe', 'NOTICE.txt')) {
        $ref = Join-Path $PSScriptRoot "..\dist\$name"
        $copy = Join-Path $dir $name
        if ((Get-FileHash -LiteralPath $ref).Hash -ne (Get-FileHash -LiteralPath $copy).Hash) { throw "Payload differs for $name" }
    }
    if (!(Test-Path -LiteralPath $shortcut) -or (Test-Path -LiteralPath $desktop)) { throw 'Incorrect shortcut selection' }
    if ((Get-Item -LiteralPath $command).GetValue('') -cne ('"' + $app + '" --open')) { throw 'Protocol command must be constant' }
    if ((Get-Item -LiteralPath $scheme).GetValueNames() -notcontains 'URL Protocol') { throw 'URL marker missing' }
    if ((Get-ChildItem -LiteralPath $dir -Filter '*.tmp').Count -gt 0) { throw 'Replacement temp files left behind' }
}

function Invoke-VelaRemoval {
    $proc = Start-Process -FilePath (Join-Path $dir 'Uninstall.exe') -ArgumentList '/S' -PassThru -Wait
    if ($proc.ExitCode -ne 0) { throw "Uninstaller exited with $($proc.ExitCode)" }
    for ($i = 0; $i -lt 100 -and (Test-Path -LiteralPath $app); $i++) { Start-Sleep -Milliseconds 100 }
    foreach ($path in @($app, $key, $shortcut, $desktop, (Join-Path $dir 'NOTICE.txt'), (Join-Path $dir 'Uninstall.exe'))) {
        if (Test-Path -LiteralPath $path) { throw "Unexpected leftover at $path" }
    }
}

Assert-VelaInstall
New-Item -ItemType Directory -Path $config | Out-Null
$profileFile = Join-Path $config 'servers.json'
$testContents = '[{"id":"smoke","host":"fixture.invalid","pin":"SHA256:fixture"}]'
[System.IO.File]::WriteAllText($profileFile, $testContents)
$profileHash = (Get-FileHash -LiteralPath $profileFile).Hash
$oldHash = (Get-FileHash -LiteralPath $app).Hash
# Simulate 0.1.0's lack of a shutdown command and an open exclusive file handle.
Set-ItemProperty -LiteralPath $key -Name DisplayVersion -Value '0.1.0'
Remove-ItemProperty -LiteralPath $key -Name SupportsUpdateShutdown
$hold = [System.IO.File]::Open($app, 'Open', 'Read', 'None')
try {
    if ((Invoke-VelaSetup) -eq 0) { throw 'Locked legacy installation was overwritten' }
} finally {
    $hold.Dispose()
}
if ((Get-FileHash -LiteralPath $app).Hash -ne $oldHash) { throw 'Old app changed after failed upgrade' }
if ((Get-ItemProperty -LiteralPath $key).DisplayVersion -ne '0.1.0') { throw 'Legacy registration changed after failure' }
Assert-VelaInstall
Assert-VelaInstall
if ((Get-FileHash -LiteralPath $profileFile).Hash -ne $profileHash) { throw 'Settings changed during upgrade' }
Invoke-VelaRemoval
if ((Test-Path -LiteralPath $scheme) -or (Test-Path -LiteralPath $dir)) { throw 'Owned scheme or installation folder remains' }

# Check unrelated files and registry values are retained.
Assert-VelaInstall
$sentinel = Join-Path $dir 'fixture.txt'
[System.IO.File]::WriteAllText($sentinel, 'keep')
New-ItemProperty -LiteralPath $scheme -Name Unrelated -Value 'keep' -PropertyType String | Out-Null
Invoke-VelaRemoval
if ([System.IO.File]::ReadAllText($sentinel) -ne 'keep') { throw 'Unrelated data changed' }
if ((Get-ItemProperty -LiteralPath $scheme).Unrelated -ne 'keep') { throw 'Unrelated scheme value removed' }
if (Test-Path -LiteralPath $command) { throw 'Owned protocol command remains' }
if ((Get-FileHash -LiteralPath $profileFile).Hash -ne $profileHash) { throw 'Settings changed on uninstall' }
# Remove only the fixture data created by this test, and only now-empty containers.
Remove-Item -LiteralPath $sentinel
Remove-Item -LiteralPath $profileFile
[System.IO.Directory]::Delete($dir, $false)
[System.IO.Directory]::Delete($config, $false)
Remove-ItemProperty -LiteralPath $scheme -Name Unrelated
$reg = Get-Item -LiteralPath $scheme
if ($reg.SubKeyCount -eq 0 -and $reg.ValueCount -eq 0) { Remove-Item -LiteralPath $scheme }
Write-Output 'Vela silent install, URI, locked upgrade, reinstall, retention and removal checks passed.'
