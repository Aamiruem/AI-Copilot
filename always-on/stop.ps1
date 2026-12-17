# Stops the always-on host and the servers it started (until the next sign-in, or until install.ps1 runs again).
$marker = Join-Path $env:LOCALAPPDATA 'Autopilot\host\host.mjs'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($marker) } |
    ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }
