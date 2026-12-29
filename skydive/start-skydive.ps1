# Skydive AI OS One-Click Windows Launcher (single-folder layout)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PythonExe = "C:\Users\My Pc\AppData\Local\Programs\Python\Python314\python.exe"
if (-not (Test-Path $PythonExe)) {
    $PythonExe = "python"
}

Write-Host "Starting Skydive AI OS Backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$BackendProc = Start-Process -FilePath $PythonExe -ArgumentList "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000" -WorkingDirectory $Root -PassThru

Write-Host "Starting Skydive Frontend on http://127.0.0.1:5173 ..." -ForegroundColor Cyan
$FrontendProc = Start-Process -FilePath "npm.cmd" -ArgumentList "run", "dev" -WorkingDirectory $Root -PassThru

Write-Host "Skydive launched! Backend PID: $($BackendProc.Id), Frontend PID: $($FrontendProc.Id)" -ForegroundColor Green
Write-Host "Press Enter to stop both servers..."
[void](Read-Host)

Stop-Process -Id $BackendProc.Id, $FrontendProc.Id -ErrorAction SilentlyContinue
