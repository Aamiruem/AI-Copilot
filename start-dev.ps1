# One-command local start on Windows:  powershell -ExecutionPolicy Bypass -File .\start-dev.ps1
# First run creates the Python venv, installs dependencies and generates backend/.env with a random JWT secret.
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
  $secret = .\.venv\Scripts\python -c "import secrets; print(secrets.token_urlsafe(48))"
  (Get-Content .env.example) -replace '^JWT_SECRET=.*', "JWT_SECRET=$secret" | Set-Content .env
  Write-Host "Generated backend/.env with a random JWT_SECRET. The first account you create becomes admin." -ForegroundColor Green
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
