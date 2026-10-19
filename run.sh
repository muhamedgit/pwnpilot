#!/usr/bin/env bash
# Start PentestAGENT (backend :8800 + frontend dev :5173). Both bind to 127.0.0.1.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
export PENTESTGPT_DIR="${PENTESTGPT_DIR:-$HOME/PentestGPT}"
LOG="${TMPDIR:-/tmp}"

if ! ss -tlnH 2>/dev/null | grep -q '127.0.0.1:8800'; then
  ( cd "$ROOT/backend" && . .venv/bin/activate && \
    nohup uvicorn app:app --host 127.0.0.1 --port 8800 >"$LOG/pentestagent-backend.log" 2>&1 & )
  echo "[+] backend  http://127.0.0.1:8800"
else echo "[=] backend already on :8800"; fi

if ! ss -tlnH 2>/dev/null | grep -q '127.0.0.1:5173'; then
  ( cd "$ROOT/frontend" && nohup npm run dev >"$LOG/pentestagent-frontend.log" 2>&1 & )
  echo "[+] frontend http://127.0.0.1:5173"
else echo "[=] frontend already on :5173"; fi

echo
echo "Open http://localhost:5173  (remote:  ssh -L 5173:127.0.0.1:5173 <host>)"
echo "Logs: $LOG/pentestagent-{backend,frontend}.log"
