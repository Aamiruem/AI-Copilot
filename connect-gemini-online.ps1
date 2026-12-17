<#
  Connects the online Autopilot site to Gemini with the key this PC already uses.
  It copies LLM_API_KEY from backend\.env to the clipboard and opens the AI Models page of the online site:
  sign in as Super Admin, press Ctrl+V in the key field, then "Check and connect".
  The key is not shown or saved anywhere else, and the clipboard is cleared after two minutes.

  Run: right-click this file > Run with PowerShell
#>
param([string]$Site = 'https://ai-copilot-7jkj.vercel.app')
$ErrorActionPreference = 'Stop'

$envFile = Join-Path $PSScriptRoot 'backend\.env'
if (-not (Test-Path $envFile)) { throw "Not found: $envFile" }
$line = Get-Content $envFile | Where-Object { $_ -match '^\s*LLM_API_KEY\s*=' } | Select-Object -First 1
$key = if ($line) { ($line -replace '^\s*LLM_API_KEY\s*=', '').Trim().Trim('"').Trim("'") } else { '' }
if (-not $key) { throw 'LLM_API_KEY is empty in backend\.env.' }

Set-Clipboard -Value $key
Start-Process "$Site/app/models"
Write-Host 'Your Gemini key is copied. On the page that opened:' -ForegroundColor Green
Write-Host '  1. Sign in as Super Admin.'
Write-Host '  2. Click the key field, press Ctrl+V, then "Check and connect".'
Write-Host 'Keep this window open: it clears the clipboard after two minutes.'
Start-Sleep -Seconds 120
if ((Get-Clipboard -Raw) -eq $key) { Set-Clipboard -Value ' ' }
