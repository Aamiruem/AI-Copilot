# One-command local start on Windows:  powershell -ExecutionPolicy Bypass -File .\start-dev.ps1
# First run creates the Python venv, installs dependencies and generates backend/.env with a random API key.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Push-Location "$root\backend"
if (-not (Test-Path ".venv")) {
  Write-Host "Creating Python virtual environment..." -ForegroundColor Cyan
  python -m venv .venv
  .\.venv\Scripts\python -m pip install --upgrade pip
  .\.venv\Scripts\python -m pip install -r requirements-dev.txt
}
if (-not (Test-Path ".env")) {
  $key = .\.venv\Scripts\python -c "import secrets; print(secrets.token_urlsafe(32))"
  (Get-Content .env.example) -replace '^APP_API_KEY=.*', "APP_API_KEY=$key" | Set-Content .env
  Set-Content "$root\frontend\.env" "VITE_API_BASE=http://127.0.0.1:8000`nVITE_API_KEY=$key"
  Write-Host "Generated backend/.env (API key also written to frontend/.env for local use)." -ForegroundColor Green
}
Pop-Location

Push-Location "$root\frontend"
if (-not (Test-Path "node_modules")) { npm install }
Pop-Location

Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\backend'; .\.venv\Scripts\python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\frontend'; npm run dev"
Start-Sleep -Seconds 4
Start-Process "http://127.0.0.1:5173"
Write-Host "Backend: http://127.0.0.1:8000/docs   Web: http://127.0.0.1:5173" -ForegroundColor Green
