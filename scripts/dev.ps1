# PwnPilot dev launcher (Windows / PowerShell).
#
#   pwsh scripts/dev.ps1          start backend :8800 + frontend :5173, open the UI
#   pwsh scripts/dev.ps1 -Stop    stop whatever is on those two ports
#
# Each service runs in its own window so you can watch its logs. The backend
# runs through `uv` (no venv needed) with auto-reload; the frontend is Vite,
# which hot-reloads on save. Both bind to 127.0.0.1 only.
param([switch]$Stop)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Stop-Port([int]$Port, [string]$Name) {
  $pids = (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).OwningProcess |
    Sort-Object -Unique
  if (-not $pids) { Write-Host "[=] $Name not running on :$Port"; return }
  foreach ($procId in $pids) { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }
  Write-Host "[-] stopped $Name (:$Port)"
}

if ($Stop) {
  Stop-Port 5173 "frontend"
  Stop-Port 8800 "backend"
  return
}

# First run: install frontend deps.
if (-not (Test-Path "$root\frontend\node_modules")) {
  Write-Host "==> Installing frontend deps (first run, one-time)..." -ForegroundColor Cyan
  Push-Location "$root\frontend"; npm install; Pop-Location
}

Write-Host "==> Starting backend  http://127.0.0.1:8800" -ForegroundColor Green
Start-Process pwsh -ArgumentList @(
  "-NoExit", "-Command",
  "Set-Location '$root\backend'; uv run --with-requirements requirements.txt uvicorn app:app --host 127.0.0.1 --port 8800 --reload"
)

Write-Host "==> Starting frontend http://127.0.0.1:5173" -ForegroundColor Green
Start-Process pwsh -ArgumentList @(
  "-NoExit", "-Command",
  "Set-Location '$root\frontend'; npm run dev"
)

Start-Sleep -Seconds 3
Start-Process "http://localhost:5173"
Write-Host "`nPwnPilot is up. UI: http://localhost:5173  (stop it with: pwsh scripts/dev.ps1 -Stop)" -ForegroundColor Yellow
