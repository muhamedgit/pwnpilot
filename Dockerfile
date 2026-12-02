# PwnPilot backend + PentestGPT agent, in one Linux image.
#
# This is what makes PwnPilot "run on any PC": the agent needs a Linux
# environment with real pentest tooling (nmap, openvpn, …) and the vendor CLIs.
# Instead of asking every machine to build that by hand (WSL, apt, uv, …), we
# bake it into this image. On any host with Docker, `docker compose up` is enough.
#
# Build context is the repo root. See docs/DOCKER.md.

FROM python:3.11-slim-bookworm

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

# --- OS packages ---------------------------------------------------------
#  - git/curl/ca-certificates : fetch PentestGPT + CLIs
#  - sudo                     : the VPN manager shells out to `sudo -n openvpn`
#  - gosu                     : drop from root to the app user in the entrypoint
#  - build-essential          : compile any native Python dep at `uv sync`
#  - openvpn/iproute2/iputils : the lab VPN tunnel + `ip`/ping the backend uses
#  - nmap + net tools         : the pentest tools the agent actually runs
#  - nodejs/npm               : the `claude` (and optional `codex`) CLIs
#  - procps                   : `pkill` (VPN disconnect)
RUN apt-get update && apt-get install -y --no-install-recommends \
      git curl ca-certificates sudo gosu procps \
      build-essential \
      openvpn iproute2 iputils-ping dnsutils \
      nmap netcat-openbsd \
      nodejs npm \
    && rm -rf /var/lib/apt/lists/*

# uv (PentestGPT's agent env is managed with uv) + the Claude Code CLI.
# Codex is best-effort: a failed install must not break the image.
RUN pip install uv \
    && npm install -g @anthropic-ai/claude-code \
    && (npm install -g @openai/codex || echo "codex CLI not installed (optional)")

# --- App user ------------------------------------------------------------
# The agent runs the `claude` CLI with --dangerously-skip-permissions, which
# refuses to run as root. So the backend (and the agent it spawns) run as this
# unprivileged user; the entrypoint drops to it via gosu after fixing volume
# perms. The VPN sudoers rule below is scoped to this user.
RUN useradd --create-home --shell /bin/bash pwnpilot

# --- PwnPilot source -----------------------------------------------------
WORKDIR /app
COPY . /app

# Backend (FastAPI) deps into the system interpreter — uvicorn runs directly.
RUN pip install -r /app/backend/requirements.txt

# --- PentestGPT (built AS the app user) ----------------------------------
# Clone, apply the PwnPilot control overlay (idempotent), sync the agent env.
# Done as `pwnpilot` so uv installs its managed Python + the venv under the
# user's home (root's home is 0700 and would be unreadable to the app user).
# --no-dev skips the dev group (mypy etc.) — not needed at runtime, and it
# otherwise forces a slow native build of mypy's `librt`.
ARG PENTESTGPT_REPO=https://github.com/GreyDGL/PentestGPT.git
ARG PENTESTGPT_REF=main
RUN mkdir -p /opt/PentestGPT && chown pwnpilot:pwnpilot /opt/PentestGPT
USER pwnpilot
RUN git clone --depth 1 --branch "$PENTESTGPT_REF" "$PENTESTGPT_REPO" /opt/PentestGPT \
    && python /app/agent-addon/apply_patch.py --pentestgpt-dir /opt/PentestGPT --bump-budgets \
    && cd /opt/PentestGPT/pentestgpt_agent \
    && uv sync --extra claude --no-dev
USER root

# --- VPN: scoped passwordless sudoers rule (baked, not a host step) -------
# Mirrors scripts/vpn-setup.sh, so the VPN manager works out of the box with
# no per-host setup. Scoped to openvpn + killing openvpn only, for the app user.
# The container still needs --cap-add=NET_ADMIN and /dev/net/tun (compose sets them).
RUN printf '%s\n' \
      '# Installed in the PwnPilot image — lets the backend bring the lab VPN up/down' \
      '# without a password. Scoped to openvpn + killing openvpn only.' \
      'pwnpilot ALL=(root) NOPASSWD: /usr/sbin/openvpn, /usr/bin/pkill -f openvpn*' \
      > /etc/sudoers.d/pwnpilot-openvpn \
    && chmod 0440 /etc/sudoers.d/pwnpilot-openvpn \
    && visudo -cf /etc/sudoers.d/pwnpilot-openvpn

# --- Runtime -------------------------------------------------------------
# Data that must survive container restarts. RUNS_DIR is fixed at
# $PENTESTGPT_DIR/pentestgpt_agent/runs; chats/vpn/config are relocated to /data
# so a single named volume persists everything the operator creates.
# uv / claude / codex are found on PATH via the backend's shutil.which() fallback.
# HOME points at the app user so the claude CLI finds its creds (~/.claude).
ENV PENTESTGPT_DIR=/opt/PentestGPT \
    HOME=/home/pwnpilot \
    OPENVPN_BIN=/usr/sbin/openvpn \
    PWNPILOT_CHATS_DIR=/data/chats \
    PWNPILOT_VPN_DIR=/data/vpn \
    PWNPILOT_CONFIG_FILE=/data/pwnpilot.config.json

WORKDIR /app/backend
EXPOSE 8800
COPY docker/entrypoint.sh /usr/local/bin/pwnpilot-entrypoint
RUN chmod +x /usr/local/bin/pwnpilot-entrypoint
# Entrypoint starts as root (to fix volume perms), then drops to `pwnpilot`.
ENTRYPOINT ["/usr/local/bin/pwnpilot-entrypoint"]
