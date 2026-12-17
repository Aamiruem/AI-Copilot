# Sets up Autopilot + Nova AI to run on this PC all the time: hidden, from every sign-in, restarted if they stop.
#   Install / update:  powershell -ExecutionPolicy Bypass -File always-on\install.ps1
#   After web changes: powershell -ExecutionPolicy Bypass -File always-on\install.ps1 -Rebuild
#   Don't open the browser at sign-in: add -NoBrowser
#   Remove:            powershell -ExecutionPolicy Bypass -File always-on\uninstall.ps1
param([switch]$Rebuild, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'

$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$root = Join-Path $env:LOCALAPPDATA 'Autopilot'
$hostDir = Join-Path $root 'host'
New-Item -ItemType Directory -Force -Path $hostDir, (Join-Path $root 'logs'), (Join-Path $root 'nova-data') | Out-Null
$node = (Get-Command node -ErrorAction Stop).Source
$utf8 = New-Object System.Text.UTF8Encoding $false

function Invoke-Step([string]$Name, [scriptblock]$Command) {
    Write-Host $Name -ForegroundColor Cyan
    # Windows PowerShell turns anything a program writes to stderr into an error, so judge by the exit code only.
    $ErrorActionPreference = 'Continue'
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$Name failed (exit code $LASTEXITCODE)." }
}

if (-not (Test-Path "$project\backend\.venv\Scripts\python.exe") -or -not (Test-Path "$project\backend\.env")) {
    throw 'The Autopilot backend is not set up yet. Run start-dev.ps1 once, then run this again.'
}

# --- Nova AI backend: Python environment on C: (fast disk) and settings that need no Postgres, Redis or Qdrant server
$novaVenv = Join-Path $root 'nova-venv'
if (-not (Test-Path "$novaVenv\Scripts\uvicorn.exe")) {
    $python312 = @('C:\Python312\python.exe', "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe") |
        Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $python312) { throw 'Nova AI needs Python 3.12 (its pinned packages have no builds for newer versions).' }
    Invoke-Step 'Creating the Nova AI Python environment...' { & $python312 -m venv $novaVenv }
    Invoke-Step 'Installing Nova AI packages...' {
        & "$novaVenv\Scripts\python.exe" -m pip install -q --disable-pip-version-check `
            -r "$project\nova-ai\backend\requirements.txt" 'aiosqlite==0.20.*'
    }
}
$novaEnv = "$project\nova-ai\backend\.env"
if (-not (Test-Path $novaEnv)) {
    $bytes = New-Object byte[] 48
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $secret = [Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_')
    $data = (Join-Path $root 'nova-data').Replace('\', '/')
    $text = @"
# Local Nova AI settings (created by always-on/install.ps1). Data is kept on C: in %LOCALAPPDATA%\Autopilot\nova-data.
ENVIRONMENT=development
SECRET_KEY=$secret
CORS_ORIGINS=["http://localhost:3000","http://127.0.0.1:3000"]
FRONTEND_URL=http://localhost:3000
DATABASE_URL=sqlite+aiosqlite:///$data/nova.db
REDIS_URL=
VECTOR_STORE=qdrant
QDRANT_URL=$data/qdrant
UPLOAD_DIR=$data/uploads
# LLM_API_KEY is taken from backend/.env when it is not set here.
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_MODEL=gemini-2.5-flash
LLM_FALLBACK_MODELS=["gemini-3.5-flash-lite"]
EMBEDDING_PROVIDER=openai
EMBEDDING_MODEL=gemini-embedding-001
"@
    [IO.File]::WriteAllText($novaEnv, $text.Replace("`r`n", "`n") + "`n", $utf8)
}

# --- Web apps: built for this PC (they call the backends on 127.0.0.1, not the cloud)
$web = Join-Path $root 'web'
if ($Rebuild -or -not (Test-Path "$web\index.html")) {
    if (-not (Test-Path "$project\frontend\node_modules")) {
        Invoke-Step 'Installing web packages...' { npm --prefix "$project\frontend" ci --no-audit --no-fund }
    }
    $new = Join-Path $root 'web-new'
    Push-Location "$project\frontend"
    try {
        $env:VITE_API_BASE = 'http://127.0.0.1:8000'
        Invoke-Step 'Building the Autopilot web app (a few minutes)...' { npx vite build --outDir $new --emptyOutDir }
    } finally { Pop-Location; Remove-Item Env:\VITE_API_BASE -ErrorAction SilentlyContinue }
    if (Test-Path $web) { Remove-Item -Recurse -Force $web }
    Move-Item $new $web
}
$novaWeb = Join-Path $root 'nova-web'
$novaChanged = $Rebuild -or -not (Test-Path "$novaWeb\server.js")

# --- The host: lives on C:, so it can start before the project drive is ready and wait for it
& "$PSScriptRoot\stop.ps1"
if ($novaChanged) {
    $build = Join-Path $root 'nova-web-build'
    robocopy "$project\nova-ai\frontend" $build /E /XD node_modules .next /NFL /NDL /NJH /NJS | Out-Null
    Push-Location $build
    try {
        $env:NEXT_PUBLIC_API_URL = 'http://localhost:8010/api'
        $env:NEXT_TELEMETRY_DISABLED = '1'
        if (-not (Test-Path 'node_modules\next')) { Invoke-Step 'Installing Nova AI web packages...' { npm ci --no-audit --no-fund } }
        Invoke-Step 'Building the Nova AI web app...' { npm run build }
    } finally { Pop-Location; Remove-Item Env:\NEXT_PUBLIC_API_URL -ErrorAction SilentlyContinue }
    if (Test-Path $novaWeb) { Remove-Item -Recurse -Force $novaWeb }
    Copy-Item -Recurse "$build\.next\standalone" $novaWeb
    Copy-Item -Recurse "$build\.next\static" "$novaWeb\.next\static"
    if (Test-Path "$build\public") { Copy-Item -Recurse "$build\public" "$novaWeb\public" }
}
Copy-Item "$PSScriptRoot\host.mjs" "$hostDir\host.mjs" -Force
$config = @{ project = $project; openAtSignIn = -not $NoBrowser } | ConvertTo-Json
[IO.File]::WriteAllText("$hostDir\host.json", $config, $utf8)
$vbs = @"
' Autopilot always-on launcher (generated by always-on\install.ps1). Window style 0 = hidden.
CreateObject("WScript.Shell").Run """$node"" ""$hostDir\host.mjs"" --open", 0, False
"@
Set-Content -Path "$hostDir\start.vbs" -Value $vbs -Encoding ASCII

$shell = New-Object -ComObject WScript.Shell
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
$link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Autopilot always on.lnk'))
$link.TargetPath = $wscript
$link.Arguments = "`"$hostDir\start.vbs`""
$link.WorkingDirectory = $hostDir
$link.Description = 'Starts Autopilot and Nova AI hidden at sign-in'
$link.Save()
foreach ($app in @(@('Autopilot', 'http://127.0.0.1:5173/app'), @('Nova AI', 'http://localhost:3000'))) {
    $url = Join-Path ([Environment]::GetFolderPath('Desktop')) "$($app[0]).url"
    Set-Content -Path $url -Value "[InternetShortcut]`r`nURL=$($app[1])" -Encoding ASCII
}

Write-Host 'Starting...' -ForegroundColor Cyan
Start-Process $wscript -ArgumentList "`"$hostDir\start.vbs`""
$status = $null
for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 2
    try { $status = Invoke-RestMethod 'http://127.0.0.1:5173/_host/status' -TimeoutSec 3 } catch { continue }
    if ($status.ok) { break }
}
if ($status) { $status.services | Format-Table name, up, note -AutoSize | Out-String | Write-Host }
if ($status.ok) {
    Write-Host 'Everything is running and will start by itself at every sign-in.' -ForegroundColor Green
    Write-Host 'Autopilot: http://127.0.0.1:5173    Nova AI: http://localhost:3000'
} else { Write-Warning "Not everything answered yet. Logs: $root\logs" }
