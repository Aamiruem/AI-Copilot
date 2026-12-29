# Starts Skydive AI OS at http://127.0.0.1:8010. Keep this window open; press Ctrl+C or close it to stop.
# -Dev also starts the hot-reload page at http://127.0.0.1:5190. -NoBrowser does not open a browser.
param([switch]$Dev, [switch]$NoBrowser)
$ErrorActionPreference = "Stop"
$Port = 8010
$Url = "http://127.0.0.1:$Port"
$PythonExe = "$env:LOCALAPPDATA\Programs\Python\Python314\python.exe"
if (-not (Test-Path $PythonExe)) { $PythonExe = "python" }
Set-Location $PSScriptRoot
$Host.UI.RawUI.WindowTitle = "Skydive AI OS"

function Test-Skydive {
    try { (Invoke-RestMethod "$Url/api/health" -TimeoutSec 2).service -eq "skydive-ai-os" } catch { $false }
}

if (Test-Skydive) {
    Write-Host "Skydive is already running at $Url" -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process $Url }
    return
}

if (-not (Test-Path "dist\index.html")) { npm.cmd run build }

$Server = Start-Process $PythonExe -ArgumentList "-m uvicorn main:app --host 127.0.0.1 --port $Port --log-level warning" -NoNewWindow -PassThru
$Ui = $null
try {
    Write-Host "Starting Skydive ..." -ForegroundColor Cyan
    for ($i = 0; $i -lt 60 -and -not $Server.HasExited -and -not (Test-Skydive); $i++) { Start-Sleep 1 }
    if (-not (Test-Skydive)) { throw "Skydive did not start. The error is shown above." }
    if ($Dev) {
        $Ui = Start-Process "npm.cmd" -ArgumentList "run dev" -NoNewWindow -PassThru
        $Url = "http://127.0.0.1:5190"
        Start-Sleep 3
    }
    Write-Host "Skydive is running at $Url - keep this window open." -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process $Url }
    while (-not $Server.HasExited) { Start-Sleep 1 }
} finally {
    if ($Ui) { taskkill /PID $Ui.Id /T /F 2>$null | Out-Null }
    if (-not $Server.HasExited) { Stop-Process -Id $Server.Id -ErrorAction SilentlyContinue }
}
