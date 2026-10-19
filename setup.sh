#!/usr/bin/env bash
# PentestAGENT — one-command setup.
# Prereqs: a PentestGPT checkout, Python 3.11+, Node 18+, and the `claude` CLI (authenticated).
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"

echo "==> PentestAGENT setup"

# 1) locate PentestGPT
PGPT="${PENTESTGPT_DIR:-$HOME/PentestGPT}"
if [ ! -d "$PGPT/pentestgpt_agent" ]; then
  echo "ERROR: PentestGPT not found at '$PGPT'."
  echo "       Clone it first:  git clone https://github.com/GreyDGL/PentestGPT.git ~/PentestGPT"
  echo "       then re-run, or set PENTESTGPT_DIR=/path/to/PentestGPT ./setup.sh"
  exit 1
fi
echo "==> PentestGPT: $PGPT"

# 2) overlay the control add-on onto PentestGPT (idempotent)
echo "==> Applying agent add-on (control hooks)"
python3 "$ROOT/agent-addon/apply_patch.py" --pentestgpt-dir "$PGPT" --bump-budgets

# 3) ensure the PentestGPT agent env is synced (so uv run works)
if command -v uv >/dev/null 2>&1; then
  echo "==> Syncing PentestGPT agent env (uv sync --extra claude)"
  ( cd "$PGPT/pentestgpt_agent" && uv sync --extra claude >/dev/null ) || \
    echo "   (uv sync skipped/failed — run it manually if needed)"
else
  echo "   NOTE: 'uv' not found. Install it (https://astral.sh/uv) so PentestGPT's agent can run."
fi

# 4) backend venv
echo "==> Backend (FastAPI) venv"
python3 -m venv "$ROOT/backend/.venv"
# shellcheck disable=SC1091
. "$ROOT/backend/.venv/bin/activate"
pip -q install --disable-pip-version-check -r "$ROOT/backend/requirements.txt"
deactivate

# 5) frontend deps
echo "==> Frontend (Vite/React) deps"
( cd "$ROOT/frontend" && npm install >/dev/null )

cat <<DONE

==> Done.

Start it:   ./run.sh
Then open:  http://localhost:5173   (tunnel if remote:  ssh -L 5173:127.0.0.1:5173 <host>)

Requirements still to verify on your side:
  - 'claude' CLI installed and authenticated   (claude --version)
  - PENTESTGPT_DIR is '$PGPT'  (export it if you start the backend in a new shell)
DONE
