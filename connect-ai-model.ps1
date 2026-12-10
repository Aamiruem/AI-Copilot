<#
  Connects the live server (Render service "aamir-ai-api") to the real AI model in one step.

  - Reads LLM_API_KEY from backend\.env on this PC (git-ignored; the key never goes into the repository).
  - Asks for a Render API key (hidden input) unless RENDER_API_KEY is already set.
  - Saves LLM_API_KEY on the Render service, starts a redeploy and waits until /health reports the model is live.
  Neither key is printed or written anywhere else.

  Run from the project folder:   powershell -ExecutionPolicy Bypass -File .\connect-ai-model.ps1
  Render API key: https://dashboard.render.com/u/settings#api-keys
#>
param(
  [string]$Service = 'aamir-ai-api',
  [string]$HealthUrl = 'https://aamir-ai-api.onrender.com/health'
)
$ErrorActionPreference = 'Stop'

$envFile = Join-Path $PSScriptRoot 'backend\.env'
if (-not (Test-Path $envFile)) { throw "Not found: $envFile" }
$line = Get-Content $envFile | Where-Object { $_ -match '^\s*LLM_API_KEY\s*=' } | Select-Object -First 1
$llmKey = if ($line) { ($line -replace '^\s*LLM_API_KEY\s*=', '').Trim().Trim('"').Trim("'") } else { '' }
if (-not $llmKey) { throw 'LLM_API_KEY is empty in backend\.env. Add your Gemini key there first.' }

$renderKey = $env:RENDER_API_KEY
if (-not $renderKey) {
  Write-Host 'Create a Render API key at https://dashboard.render.com/u/settings#api-keys'
  $secure = Read-Host 'Paste your Render API key (input hidden)' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $renderKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
if (-not $renderKey) { throw 'No Render API key given.' }

$api = 'https://api.render.com/v1'
$headers = @{ Authorization = "Bearer $renderKey"; Accept = 'application/json' }

try { $found = Invoke-RestMethod "$api/services?name=$Service&limit=20" -Headers $headers }
catch { throw 'Render did not accept that API key. Create a new one in Render > Account Settings > API Keys.' }
$svc = @($found | ForEach-Object { $_.service } | Where-Object { $_.name -eq $Service })[0]
if (-not $svc) { throw "Render service '$Service' was not found for this API key." }

$body = @{ value = $llmKey } | ConvertTo-Json
Invoke-RestMethod -Method Put "$api/services/$($svc.id)/env-vars/LLM_API_KEY" -Headers $headers `
  -ContentType 'application/json' -Body $body | Out-Null
Write-Host "LLM_API_KEY saved on $Service (value not shown)." -ForegroundColor Green

$deploy = Invoke-RestMethod -Method Post "$api/services/$($svc.id)/deploys" -Headers $headers `
  -ContentType 'application/json' -Body '{}'
Write-Host "Redeploy started ($($deploy.id)). Waiting for the server; this usually takes 3-8 minutes..."

for ($i = 0; $i -lt 48; $i++) {
  Start-Sleep -Seconds 15
  try { $health = Invoke-RestMethod $HealthUrl -TimeoutSec 30 } catch { continue }
  if ($health.model_available) {
    Write-Host "Connected: the live server answers with $($health.provider) (version $($health.version))." `
      -ForegroundColor Green
    exit 0
  }
}
Write-Warning 'The server has not reported a model yet. Open the deploy log in the Render dashboard.'
exit 1
