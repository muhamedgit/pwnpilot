#!/usr/bin/env bash
# PwnPilot container entrypoint. Starts as root to prepare persistent dirs and
# fix the ownership of mounted named volumes, then drops to the unprivileged
# `pwnpilot` user (the claude CLI refuses to run as root) to run the backend.
set -euo pipefail

APP_USER=pwnpilot
RUNS_DIR="${PENTESTGPT_DIR:-/opt/PentestGPT}/pentestgpt_agent/runs"

# Persistent data (chats / vpn configs / config file + run artifacts) and the
# CLI auth dirs. Named volumes mount root-owned on first use — hand them to the
# app user so the non-root backend can write.
mkdir -p /data/chats /data/vpn "$RUNS_DIR" "$HOME/.claude" "$HOME/.codex"
chown -R "$APP_USER:$APP_USER" /data "$RUNS_DIR" "$HOME/.claude" "$HOME/.codex" 2>/dev/null || true

# Bind to 0.0.0.0 *inside* the container only — docker-compose publishes the
# port to the host loopback (127.0.0.1) so it never reaches the LAN. This keeps
# CLAUDE.md's "never expose the ports" intent while letting the frontend
# container and a tunneled browser reach the API.
exec gosu "$APP_USER" uvicorn app:app --host 0.0.0.0 --port 8800 "$@"
