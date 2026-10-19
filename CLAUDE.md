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
  (`state.sqlite3` + `traces/*/events.jsonl`); launches `pentestgpt-agent`; chat via the `claude` CLI.
- **frontend/** — Vite + React (port 5173, proxies `/api` → 8800). ChatGPT-style: sidebar, start
  form, live pentest view, chat view.
- **agent-addon/** — `ui_tools.py` (gated `run_command` / `ask_human`) + `apply_patch.py`
  (idempotent, reversible overlay that enables control mode in PentestGPT's `trial.py` via `PGPT_CONTROL`).
- **setup.sh / run.sh** — install & start. Docs: `README.md`, `DISCLAIMER.md`, `docs/MANUAL_PATCH.md`.

## Control levels (PGPT_CONTROL)
- *autonomous* (none) — agent runs itself.
- *ask* — autonomous but calls `mcp__pgpt__ask_human` for decisions.
- *approval* — executor runs READ_ONLY with no shell; every command goes through
  `mcp__pgpt__run_command`, approved/edited/denied by the operator in the UI.

## Conventions
- Both services bind to `127.0.0.1` only; reach them via SSH tunnel. Never expose the ports.
- Keep paths env-configurable (`PENTESTGPT_DIR`, `CLAUDE_BIN`, `UV_BIN`); don't hardcode `/home/...`.
- Authorized-use-only project: keep the legal/ethical notices intact (see `DISCLAIMER.md`).
- License: MIT. PentestGPT (MIT) is credited in `NOTICE`.
