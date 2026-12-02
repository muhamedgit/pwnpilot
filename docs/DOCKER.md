# Running PwnPilot with Docker (any OS)

This is the easiest way to run PwnPilot — including the **agentic pentest runs**
and the **VPN manager** — on Windows, macOS, or Linux, without setting up WSL,
`uv`, or pentest tooling by hand. The Linux environment the agent needs is baked
into the image.

## Why Docker

PwnPilot's panel + chat are plain Python/JS and run anywhere. But the agent runs
real Linux tools (`nmap`, `openvpn`, …) and the vendor CLIs, so it needs a Linux
environment *somewhere*. Docker ships that environment with the app, so every
machine runs the same thing with one command. (On Windows, Docker Desktop uses
WSL2 under the hood, but **managed by Docker** — you never touch a WSL shell.)

## Prerequisites

- **Docker** with Compose v2:
  - Windows/macOS: Docker Desktop.
  - Linux: Docker Engine + the `docker compose` plugin.
- On Linux, the host must have the TUN module (`/dev/net/tun`) for the VPN —
  standard on desktops/servers. Docker Desktop provides it automatically.

## Quickstart

From the repo root:

```bash
docker compose up --build      # first run — builds the image (a few minutes)
# then just:
docker compose up
```

Open **http://localhost:5173**. The frontend proxies `/api` to the backend
container; both ports are published to `127.0.0.1` only (never the LAN). Reach a
remote host over an SSH tunnel as usual:
`ssh -L 5173:127.0.0.1:5173 <host>`.

Stop with `Ctrl-C`, or `docker compose down` (add `-v` to also wipe data).

## Authenticating the model CLIs

Agentic mode drives the `claude` (and optionally `codex`) CLI inside the
container. Authenticate once — the tokens persist in named volumes:

```bash
docker compose exec backend claude          # follow the login prompt
# or, for a headless token flow:
docker compose exec backend claude setup-token
docker compose exec backend codex login     # optional
```

Prefer to reuse auth you've **already** done on your host? Edit
`docker-compose.yml`: comment the `pwnpilot-claude` / `pwnpilot-codex` named
volumes and bind-mount your host creds instead:

```yaml
    volumes:
      - ${HOME}/.claude:/home/pwnpilot/.claude
      - ${HOME}/.codex:/home/pwnpilot/.codex
```

Check status any time in the UI: **Settings → Providers** (it shows "CLI
authenticated" and a Smoke-test button).

## VPN (THM / HTB / OpenVPN)

No host setup is needed — the image already contains `openvpn` and the scoped
passwordless sudoers rule (the same one `scripts/vpn-setup.sh` installs
natively). `docker-compose.yml` grants the container `NET_ADMIN` and the
`/dev/net/tun` device, so the tunnel comes up *inside* the container.

1. **Settings → Network / VPN → Choose .ovpn file** and upload your lab config.
2. Click **Connect**. The sidebar shows the lab IP when the tunnel is up.
3. Use **Test target reachable** against an authorized box.

Because the agent runs in the same container, it reaches lab boxes through that
tunnel automatically. One tunnel at a time.

## Data & persistence

Everything the operator creates persists in named volumes:

| Volume | Holds |
| --- | --- |
| `pwnpilot-data` | chats, uploaded `.ovpn` configs, `pwnpilot.config.json` |
| `pwnpilot-runs` | agent run artifacts (`state.sqlite3`, traces, findings) |
| `pwnpilot-claude` / `pwnpilot-codex` | CLI auth tokens |

`docker compose down` keeps them; `docker compose down -v` deletes them.

## Updating

```bash
git pull
docker compose build --no-cache     # rebuilds with the latest PwnPilot + PentestGPT
docker compose up
```

Pin PentestGPT to a specific commit/tag with build args if you need
reproducibility:

```bash
docker compose build --build-arg PENTESTGPT_REF=<tag-or-sha>
```

## Notes & troubleshooting

- **The backend runs as a non-root user** (`pwnpilot`) — the `claude` CLI
  refuses `--dangerously-skip-permissions` as root. The entrypoint starts as
  root only to fix mounted-volume ownership, then drops privileges with `gosu`.
  openvpn runs via a scoped passwordless sudoers rule for that user.
- **VPN won't connect on Linux:** ensure the host has `/dev/net/tun`
  (`sudo modprobe tun`) and that your Docker setup allows `--cap-add=NET_ADMIN`.
- **Frontend can't reach the API:** confirm both services are up
  (`docker compose ps`) and that `VITE_PROXY_TARGET=http://backend:8800` is set
  for the frontend service.
- **Native (non-Docker) setup** is still available: `./setup.sh` + `./run.sh` on
  Linux/WSL, or `pwsh scripts/dev.ps1` (panel + chat) / `scripts/dev-wsl.ps1`
  (full stack) on Windows.
