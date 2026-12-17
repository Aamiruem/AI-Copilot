# Stops the always-on host and removes it from sign-in. Your data, databases and settings are kept.
& "$PSScriptRoot\stop.ps1"
foreach ($file in @(
        (Join-Path ([Environment]::GetFolderPath('Startup')) 'Autopilot always on.lnk'),
        (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Autopilot.url'),
        (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Nova AI.url'))) {
    if (Test-Path $file) { Remove-Item $file }
}
Write-Host 'Removed. Autopilot no longer starts at sign-in.'
