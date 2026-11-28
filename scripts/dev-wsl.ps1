# PwnPilot integrated dev launcher (Windows + WSL).
#
#   pwsh scripts/dev-wsl.ps1          start backend (WSL, wired to PentestGPT) + frontend (Windows), open UI
#   pwsh scripts/dev-wsl.ps1 -Stop    stop both
#
# Layout: PentestGPT + the PwnPilot backend run inside WSL Ubuntu (Linux-native,
# next to the agent it launches); the Vite frontend runs on Windows and proxies
# /api to the WSL backend over localhost. Edit the code in Windows as usual — WSL
# runs the same files via /mnt/c.
param([switch]$Stop, [string]$Distro = "Ubuntu")

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$wslRoot = (wsl -d $Distro wslpath -a "$root").Trim()

if ($Stop) {
  Write-Host "Stopping backend (WSL) + frontend (Windows)..." -ForegroundColor Yellow
  wsl -d $Distro -- bash -lc "pkill -f 'uvicorn app:app' 2>/dev/null; echo backend-stopped"
  $fe = (Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue).OwningProcess | Sort-Object -Unique
  foreach ($procId in $fe) { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }
  Write-Host "Stopped." -ForegroundColor Yellow
  return
}

# First run: install frontend deps on Windows.
if (-not (Test-Path "$root\frontend\node_modules")) {
  Write-Host "==> Installing frontend deps (first run)..." -ForegroundColor Cyan
  Push-Location "$root\frontend"; npm install; Pop-Location
}

Write-Host "==> Starting backend in WSL  http://127.0.0.1:8800" -ForegroundColor Green
$beCmd = 'export PATH=$HOME/.local/node_modules/.bin:$HOME/.local/bin:$PATH; export PENTESTGPT_DIR=$HOME/PentestGPT; ' +
         'export UV_BIN=$HOME/.local/bin/uv; export CLAUDE_BIN=/usr/bin/claude; export CODEX_BIN=$HOME/.local/node_modules/.bin/codex; ' +
         'cd ''' + $wslRoot + '/backend''; ' +
         'uv run --no-project --with-requirements requirements.txt uvicorn app:app --host 127.0.0.1 --port 8800'
Start-Process wsl -ArgumentList @('-d', $Distro, '--', 'bash', '-lc', $beCmd)

Write-Host "==> Starting frontend on Windows  http://127.0.0.1:5173" -ForegroundColor Green
Start-Process pwsh -ArgumentList @('-NoExit', '-Command', "Set-Location '$root\frontend'; npm run dev")

Start-Sleep -Seconds 5
Start-Process "http://localhost:5173"
Write-Host "`nPwnPilot is up. UI: http://localhost:5173  (stop: pwsh scripts/dev-wsl.ps1 -Stop)" -ForegroundColor Yellow
