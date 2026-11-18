#!/usr/bin/env bash
# Manage PwnPilot (backend :8800 + frontend dev :5173). Both bind to 127.0.0.1.
#
# Usage:
#   ./run.sh [start]   start whichever service is not already up (default)
#   ./run.sh stop      stop both services (kills whatever is bound to the ports)
#   ./run.sh restart   stop then start both — use after changing backend code,
#                      since a running uvicorn does NOT pick up edits on its own
#   ./run.sh status    show whether each service is up
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
export PENTESTGPT_DIR="${PENTESTGPT_DIR:-$HOME/PentestGPT}"
LOG="${TMPDIR:-/tmp}"

port_bound() { ss -tlnH 2>/dev/null | grep -q "127.0.0.1:$1"; }

pids_on_port() {
  # PIDs listening on the given TCP port (own processes; needs no root).
  ss -tlnpH "sport = :$1" 2>/dev/null | grep -oP 'pid=\K[0-9]+' | sort -u
}

stop_port() {
  local port="$1" name="$2" pids
  pids="$(pids_on_port "$port")"
  if [ -z "$pids" ]; then echo "[=] $name not running on :$port"; return; fi
  # shellcheck disable=SC2086
  kill $pids 2>/dev/null || true
  for _ in $(seq 1 10); do port_bound "$port" || break; sleep 0.5; done
  if port_bound "$port"; then
    # shellcheck disable=SC2086
    kill -9 $pids 2>/dev/null || true
    sleep 0.5
  fi
  echo "[-] stopped $name (pid $(echo $pids | tr '\n' ' '))"
}

start_backend() {
  if port_bound 8800; then echo "[=] backend already on :8800"; return; fi
  ( cd "$ROOT/backend" && . .venv/bin/activate && \
    nohup uvicorn app:app --host 127.0.0.1 --port 8800 >"$LOG/pwnpilot-backend.log" 2>&1 & )
  echo "[+] backend  http://127.0.0.1:8800"
}

start_frontend() {
  if port_bound 5173; then echo "[=] frontend already on :5173"; return; fi
  ( cd "$ROOT/frontend" && nohup npm run dev >"$LOG/pwnpilot-frontend.log" 2>&1 & )
  echo "[+] frontend http://127.0.0.1:5173"
}

start() {
  start_backend
  start_frontend
  echo
  echo "Open http://localhost:5173  (remote:  ssh -L 5173:127.0.0.1:5173 <host>)"
  echo "Logs: $LOG/pwnpilot-{backend,frontend}.log"
}

stop() {
  stop_port 5173 frontend
  stop_port 8800 backend
}

case "${1:-start}" in
  start)   start ;;
  stop)    stop ;;
  restart) stop; sleep 0.5; start ;;
  status)
    if port_bound 8800; then echo "backend  : UP   (:8800)"; else echo "backend  : down (:8800)"; fi
    if port_bound 5173; then echo "frontend : UP   (:5173)"; else echo "frontend : down (:5173)"; fi
    ;;
  -h|--help|help) sed -n '2,10p' "$0" ;;
  *) echo "usage: $0 [start|stop|restart|status]"; exit 2 ;;
esac
