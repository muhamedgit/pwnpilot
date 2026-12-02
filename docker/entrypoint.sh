#!/usr/bin/env bash
# PwnPilot container entrypoint: prepare persistent dirs, then run the backend.
set -euo pipefail

# Persistent data (chats / vpn configs / config file + run artifacts).
mkdir -p /data/chats /data/vpn "${PENTESTGPT_DIR:-/opt/PentestGPT}/pentestgpt_agent/runs"

# Bind to 0.0.0.0 *inside* the container only — docker-compose publishes the
# port to the host loopback (127.0.0.1) so it never reaches the LAN. This keeps
# CLAUDE.md's "never expose the ports" intent while letting the frontend
# container and a tunneled browser reach the API.
exec uvicorn app:app --host 0.0.0.0 --port 8800 "$@"
