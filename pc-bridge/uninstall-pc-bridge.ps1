# Removes the Autopilot PC bridge: the sign-in shortcut, the launcher, and the running bridge on port 8765.
$ErrorActionPreference = 'SilentlyContinue'
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Autopilot PC bridge.lnk'
Remove-Item $lnk -Force
Remove-Item (Join-Path $env:LOCALAPPDATA 'Autopilot\pc-bridge.vbs') -Force
$pids = (Get-NetTCPConnection -LocalPort 8765 -State Listen).OwningProcess | Sort-Object -Unique
foreach ($p in $pids) { Stop-Process -Id $p -Force }
Write-Host "PC bridge removed. PC Intelligence on the hosted site will say it can't see this PC again."
