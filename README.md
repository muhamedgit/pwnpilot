# PwnPilot

**A human-in-the-loop control panel for [PentestGPT](https://github.com/GreyDGL/PentestGPT)'s agentic mode — powered by PentestGPT.**

PwnPilot is a thin, self-hostable web UI (FastAPI + React) that wraps PentestGPT's
autonomous agent so you stay in control: launch an engagement from a form, watch every
reasoning step and command **live**, chat with an advisor, and — when you want it —
**approve or deny every single command before it runs**.

> ⚠️ **Authorized security testing only.** PwnPilot drives an autonomous offensive
> agent. Use it **exclusively** against systems you own or are **explicitly authorized**
> to test (your own lab, TryHackMe/HackTheBox, or an engagement with written permission).
> **We do not support, endorse, or condone any illegal use.** See
> **[DISCLAIMER.md](DISCLAIMER.md)** — by using this software you accept it.

---

## What it does

- **🖥️ ChatGPT-style UI** — sidebar with sessions, a start form, and live views.
- **🎯 Start a pentest** — target, goal, model, effort, budgets, in one form.
- **📡 Live view** — the agent's plan, reasoning, **exact commands**, results, and cost, streamed as it works.
- **🧠 Control levels:**
  | Mode | Behavior |
  |---|---|
  | **Autonomous** | the agent runs by itself (fastest) |
  | **Stealth** | runs by itself, but pauses for approval on **IDS-noisy** commands (aggressive scans, brute-forcers, …) — quiet commands run automatically. Edit the noisy-pattern list in Settings → Safety & scope. Reduces obvious noise on your own lab; not a guarantee of evading any IDS |
  | **Ask me questions** | autonomous, but pauses to ask you when it needs a decision |
  | **Approve every command** | the agent has **no shell** of its own — every command needs your approval (you can edit it first) |
- **💬 Chat** — a ChatGPT-style pentest advisor for commands, methodology, and reading output.
  Pick the backend per conversation (**Claude**, **Codex**, or a **local model**), replies render
  as markdown with copy-able code blocks, and **threads are saved** in the sidebar (rename/delete).
- **🖧 Local models** — run an OpenAI-compatible server (**Ollama / LM Studio / llama.cpp**) for
  chat with **no API key, nothing leaving the box**. Settings → Providers → *Local models* detects
  Ollama, **recommends a model for your hardware** (RAM/VRAM-aware), and **pulls it in-app** with a
  live progress bar. An optional **Direct mode** (Settings → *Chat*) uses a permissive prompt so a
  local model answers authorized-lab questions directly — it changes only the *model's* wording and
  **never** relaxes PwnPilot's operator controls (approval, scope, authorization gate).

PwnPilot does **not** fork or redistribute PentestGPT. It ships a small overlay that is
applied to *your own* PentestGPT checkout at install time (one new module + a tiny, reversible
patch that gates the executor behind the approval tool).

## Architecture

```
Browser ──SSH tunnel──▶ Vite/React (5173) ──/api proxy──▶ FastAPI (8800)
                                                           │  reads runs/*/state.sqlite3 + traces
                                                           │  launches `pentestgpt-agent`
                                                           ▼
                                               PentestGPT agent  ──(control mode)──▶  gated run_command / ask_human
                                                                                      (operator approves in the UI)
```

## Requirements

- A **PentestGPT** checkout (`git clone https://github.com/GreyDGL/PentestGPT.git`)
- **Python 3.11+**, **Node 18+**
- **[uv](https://astral.sh/uv)** (PentestGPT's agent runner)
- The **`claude` CLI**, installed and authenticated (the default agent backend + chat)
- *Optional:* **[Ollama](https://ollama.com)** (or any OpenAI-compatible server) to run **local
  models** for chat — install it and PwnPilot can pull a hardware-matched model for you
- A Linux pentest host with your tools (Kali recommended)

## Run with Docker (easiest — any OS)

The simplest way to run everything (panel, chat, **agent runs, and VPN**) on
Windows, macOS, or Linux, with no WSL/`uv`/tooling setup by hand:

```bash
git clone <your-private-repo-url> pwnpilot && cd pwnpilot
docker compose up --build        # first run builds the image
# open http://localhost:5173
```

Authenticate the CLI once (`docker compose exec backend claude`), upload a lab
`.ovpn` in **Settings → Network / VPN**, and you're running. The Linux pentest
environment and OpenVPN are baked into the image — nothing else to install. Full
details, auth, and VPN notes: **[docs/DOCKER.md](docs/DOCKER.md)**.

The native setup below is still available if you'd rather not use Docker.

## Install (native)

```bash
# 1) get PentestGPT (if you don't have it)
git clone https://github.com/GreyDGL/PentestGPT.git ~/PentestGPT

# 2) get PwnPilot and set it up
git clone <your-private-repo-url> ~/pwnpilot
cd ~/pwnpilot
./setup.sh                      # finds ~/PentestGPT, overlays the add-on, installs deps
# (custom path:  PENTESTGPT_DIR=/path/to/PentestGPT ./setup.sh)
```

## Run

```bash
./run.sh
# open http://localhost:5173
# remote host?  ssh -L 5173:127.0.0.1:5173 <user>@<host>   then open http://localhost:5173
```

Both services bind to **127.0.0.1 only** — reach them through an SSH tunnel, never expose them.

## Lab VPN (TryHackMe / HackTheBox / OpenVPN)

To let the agent reach lab attack boxes, connect a provider's VPN from the UI
(**Settings → Network / VPN**): upload the `.ovpn`, click **Connect**, and the sidebar shows
your assigned lab IP. The tunnel runs where the agent runs (the backend host / WSL).

One-time setup (installs OpenVPN + a *scoped* passwordless sudo rule for it only):

```bash
sudo bash scripts/vpn-setup.sh
```

`.ovpn` profiles are stored at `0600` under the runs dir and are git-ignored. Only connect to
labs you are authorized to use.

## Security

- Binds to localhost; use an SSH tunnel. **Do not** expose ports 8800/5173 to a network.
- It controls an offensive agent and can run arbitrary commands on the host — treat access as privileged.
- Keep your firewall tight (e.g., deny inbound except management SSH).
- Prefer **Approve every command** mode when testing anything unfamiliar.

## Legal & ethical use

PwnPilot is for **authorized** security testing and education **only**. You are solely
responsible for how you use it and for having permission for every target. The authors do
not support or condone illegal activity. Read **[DISCLAIMER.md](DISCLAIMER.md)**.

## License & credits

- PwnPilot is released under the **MIT License** — see [LICENSE](LICENSE).
- Built as an add-on for **[PentestGPT](https://github.com/GreyDGL/PentestGPT)** by Grey_D,
  also MIT-licensed — see [NOTICE](NOTICE). PentestGPT is a separate project; PwnPilot is
  not affiliated with or endorsed by its authors.
- "powered by PentestGPT".
