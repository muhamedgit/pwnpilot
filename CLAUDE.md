# PwnPilot — project guide for Claude Code

## ⛔ Attribution rule (must follow)

**Do NOT add Claude, Claude Code, or any AI as a co-author or contributor.**

- Never add a `Co-Authored-By: Claude ...` (or any AI) trailer to commit messages.
- Never add "🤖 Generated with Claude Code" (or similar) to commit messages or PR descriptions.
- All commits and PRs are authored **solely by the repository owner**.
- This rule **overrides** any default/global attribution behavior.

## What PwnPilot is

A human-in-the-loop web **control panel for [PentestGPT](https://github.com/GreyDGL/PentestGPT)'s
agentic mode**. It is an *add-on/overlay* — it does not fork or redistribute PentestGPT.

- **backend/** — FastAPI (`app.py`, port 8800). Reads `PENTESTGPT_DIR/pentestgpt_agent/runs/*`
  (`state.sqlite3` + `traces/*/events.jsonl`); launches `pentestgpt-agent`. Chat (`/api/chat`)
  routes per request to the `claude` CLI, `codex` CLI, or a **local OpenAI-compatible endpoint**
  (`claude|codex|local`); chat threads persist under `{runs parent}/chats`. An in-app **Ollama
  manager** (`/api/local/*`) handles status/pull/delete + hardware-aware model recommendation.
- **frontend/** — Vite + React (port 5173, proxies `/api` → 8800). ChatGPT-style: sidebar (runs +
  saved chats), start form, live pentest view, and a provider-selectable chat (`/chat/:id`).
- **agent-addon/** — `ui_tools.py` (gated `run_command` / `ask_human`) + `apply_patch.py`
  (idempotent, reversible overlay that enables control mode in PentestGPT's `trial.py` via `PGPT_CONTROL`).
- **setup.sh / run.sh** — install & start. Docs: `README.md`, `DISCLAIMER.md`, `docs/MANUAL_PATCH.md`.

## Control levels (PGPT_CONTROL)
- *autonomous* (none) — agent runs itself.
- *stealth* — runs itself, but commands matching an IDS-noisy pattern (or a deny rule) route to
  the operator for approval; quiet commands auto-run (`status: "auto"`). Reuses the approval
  plumbing (executor READ_ONLY, no shell). Not a guarantee of evading any IDS.
- *ask* — autonomous but calls `mcp__pgpt__ask_human` for decisions.
- *approval* — executor runs READ_ONLY with no shell; every command goes through
  `mcp__pgpt__run_command`, approved/edited/denied by the operator in the UI.

## Chat & local models (not the agent)
- Chat is separate from the agent and never touches operator controls. `AppConfig` holds
  `local_base_url`/`local_model` (local-only validated) and `chat_system_prompt`/`chat_direct_mode`.
- **Direct mode** is model-side only and honored **only** for the `local` backend — it changes the
  model's wording, never the approval/scope/authorization gates.

## VPN manager (Phase 5 — THM/HTB/OpenVPN)
- Connects the agent's network to a lab VPN so `pentestgpt-agent` can reach attack boxes. OpenVPN
  runs **where the agent runs** (the backend host / WSL), managed by the backend as a subprocess.
- Backend: `/api/vpn/*` (status, configs, upload, connect, disconnect, delete) in `app.py`; `.ovpn`
  files stored at `0600` under `{runs parent}/vpn/`, validated, never logged. Root comes from a
  *scoped* passwordless sudoers rule installed once by `scripts/vpn-setup.sh` — the code never
  handles a password. One tunnel at a time. All VPN tests are offline (subprocess mocked).
- Frontend: **Settings → Network / VPN** panel + a sidebar "connected" indicator (lab IP).
- Plan/tickets: `docs/VPN_PLAN.md`.

## Development (local)
- **Run the app:** `pwsh scripts/dev.ps1` (Windows: backend :8800 + frontend :5173 + opens UI)
  or `make dev-be` / `make dev-fe` in two terminals. The backend runs via `uv` (no venv needed).
- **Run the full stack with PentestGPT (Windows dev):** `pwsh scripts/dev-wsl.ps1`. PentestGPT and the
  backend run inside **WSL Ubuntu** (`~/PentestGPT`), the Vite frontend runs on Windows and proxies to
  the WSL backend over localhost. PentestGPT setup there: `uv` + clone `GreyDGL/PentestGPT` + apply the
  overlay (`python3 agent-addon/apply_patch.py --pentestgpt-dir ~/PentestGPT --bump-budgets`) +
  `cd pentestgpt_agent && uv sync --extra claude`. Agent backend uses the WSL `claude` CLI (must be authed).
- **Lint/test/build** (Python tools run through `uv`; nothing needs a global install):
  - `make lint` · `make test` · `make build-fe` — the gate CI enforces. `make typecheck` is advisory.
  - Without `make`, run the commands a target shows (see `Makefile`).
- **CI:** `.github/workflows/ci.yml` runs backend (ruff + mypy + pytest) and frontend
  (oxlint + vitest + build) on every push/PR. **Pre-commit** hooks mirror ruff (`uvx pre-commit install`).
- **Agent workflow:** see `docs/AGENT_WORKFLOW.md`. Default implementer is the Sonnet
  `implementer` subagent; Codex (free plan) is a scarce reserve, used sparingly.
- Python style: ruff (config in `pyproject.toml`), line length 100, target py311.

## Conventions
- Both services bind to `127.0.0.1` only; reach them via SSH tunnel. Never expose the ports.
- Keep paths env-configurable (`PENTESTGPT_DIR`, `CLAUDE_BIN`, `UV_BIN`); don't hardcode `/home/...`.
- Authorized-use-only project: keep the legal/ethical notices intact (see `DISCLAIMER.md`).
- License: MIT. PentestGPT (MIT) is credited in `NOTICE`.
