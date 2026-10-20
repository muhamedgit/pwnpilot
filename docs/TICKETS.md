# PwnPilot — Web UI implementation backlog

Tickets for building the four-screen PentestGPT/PwnPilot web UI from the design
canvas (`PentestGPT Web UI`: Chat session · New engagement · Findings · Settings).
Built on the existing FastAPI backend (`backend/app.py`) and the current bare-starter
`frontend/`. Implement a ticket with `/mattpocock-skills:implement PP-0X`.

**Stack decisions (fixed):** React + TypeScript (existing), React Router, plain CSS
design tokens matching the design palette, **no UI framework**. Services stay bound to
`127.0.0.1`; keep paths env-configurable (`PENTESTGPT_DIR`, `CLAUDE_BIN`, `UV_BIN`).

**Palette / type (from the design):** bg `#0A0C0B`, surface `#0F1211`, border `#262C2A`,
text `#E7EAE8` / muted `#9BA5A1`, accent `#3DDC97`; Inter (UI) + JetBrains Mono (code/meta).

Status legend: `TODO` · `IN-PROGRESS` · `BLOCKED` · `DONE`

## Overview

| ID | Title | Phase | Status | Depends on |
|----|-------|-------|--------|------------|
| PP-01 | Frontend foundation (router, tokens, app shell, API client) | 0 | TODO | — |
| PP-02 | Chat / session screen (Main) | 1 | TODO | PP-01 |
| PP-03 | Launch backend extension (name, out-of-scope, backend param) | 1 | TODO | — |
| PP-04 | New engagement screen | 1 | TODO | PP-01, PP-03 |
| PP-05 | Findings backend (store + CRUD + Markdown report) | 2 | TODO | — |
| PP-06 | Findings screen | 2 | TODO | PP-01, PP-05 |
| PP-07 | Settings backend (providers / `.env` / CLI auth status) | 3 | TODO | — |
| PP-08 | Settings · Providers screen | 3 | TODO | PP-01, PP-07 |

Suggested order: **PP-01 → PP-03 → PP-02 / PP-04 → PP-05 → PP-06 → PP-07 → PP-08.**

---

## PP-01 — Frontend foundation
**Phase 0 · Status: TODO · Depends on: —**

Replace the Vite starter with the app skeleton every screen builds on.

**Scope**
- Add React Router with routes: `/` (Chat), `/new` (New engagement), `/runs/:id` (Chat for a run), `/runs/:id/findings` (Findings), `/settings` (Settings).
- CSS design-token layer (`:root` custom properties) for the palette + type above; load Inter + JetBrains Mono.
- Shared app shell: left **Sidebar** (sessions list placeholder + New-engagement button + settings/user footer), content region.
- Typed `/api` client wrapping existing endpoints: `health`, `runs`, `runDetail`, `stream` (SSE helper), `stop`, `controlList`, `controlDecide`, `launch`, `chat`. One place for base URL + error handling.

**Acceptance**
- `npm run build` and typecheck pass; all five routes render a stub using the shared shell and tokens.
- API client compiles against the real endpoint shapes in `backend/app.py`; no screen logic yet.
- No UI framework / CSS library added to `package.json`.

---

## PP-02 — Chat / session screen (Main)
**Phase 1 · Status: TODO · Depends on: PP-01**

The live engagement view: transcript, engagement plan, tool output, approvals, composer.

**Scope**
- Sidebar session list from `GET /api/runs` (active/earlier grouping, status dot, findings count link).
- Top bar: engagement name, AGENT MODE badge, model chip, Findings count link → `/runs/:id/findings`.
- Transcript streamed from `GET /api/runs/{id}/stream` (SSE): user/assistant turns, **tool/terminal cards** (command + output + exit code).
- **Engagement plan** task tree from `GET /api/runs/{id}` (`_tasks_attempts`): step states (done / running / pending / needs-approval).
- Approval controls wired to `GET /api/runs/{id}/control` + `POST /api/runs/{id}/control/{item_id}`: **Continue = approve**, deny, and the composer **answer** flow for `ask` questions; support the edited-command field on approve.
- Composer with send + **Pause** (`POST /api/runs/{id}/stop`); authorized-use footer line.

**Acceptance**
- Launching a run and opening it shows the live transcript updating via SSE.
- A pending approval renders actionable controls; approve/deny/answer round-trips through the control endpoints and the step tree reflects progress.

**Stretch (tagged, non-blocking):** "Adjust plan" and "Explain this step" buttons.

---

## PP-03 — Launch backend extension
**Phase 1 · Status: TODO · Depends on: —**

Make `POST /api/launch` accept what New engagement needs.

**Scope**
- Extend `LaunchReq` with `name: str`, `out_of_scope: str | None`, `backend: str = "claude"` (`claude`|`codex`), and keep `control` (`none`|`ask`|`approval`).
- Replace the hardcoded `--backend claude` with `req.backend`.
- Persist `name`, `out_of_scope`, and the authorization confirmation to the run directory (e.g. `meta.json`) so the UI and report can read them back.

**Acceptance**
- Launch with a non-claude backend passes it through to `pentestgpt-agent`.
- `GET /api/runs/{id}` (or a meta read) returns name + out-of-scope.
- Existing callers without the new fields still work (defaults applied).

---

## PP-04 — New engagement screen
**Phase 1 · Status: TODO · Depends on: PP-01, PP-03**

The engagement setup form.

**Scope**
- Fields: engagement name, target host/URL, out-of-scope (textarea), authorization banner.
- **Operating mode** radios: Agent (default) vs Legacy. Agent → `POST /api/launch`; Legacy → route to the Chat screen (`/api/chat` conversational).
- **Provider** card selecting backend (Claude / Codex) + "Manage providers" link → `/settings`.
- **Advanced**: control-level selector (autonomous / ask / approval), default **approval**.
- "I confirm I am authorized" checkbox **gates** the Start button (client-side) and is sent/stored with the run.

**Acceptance**
- Start is disabled until the authorization box is checked.
- Submitting Agent mode launches a run and navigates to its Chat view; Legacy mode opens the chat conversation.
- Selected backend + control level reach the backend (verified against PP-03).

---

## PP-05 — Findings backend
**Phase 2 · Status: TODO · Depends on: —**

Give findings a real home (backend has none today).

**Scope**
- Per-run findings store: `findings.jsonl` in the run dir. Fields: `id`, `title`, `severity` (critical/high/medium/low), `cvss`, `status` (open/needs-review/confirmed), `description`, `remediation`, `tags[]`.
- Endpoints: `GET /api/runs/{id}/findings`, `POST /api/runs/{id}/findings`, `PATCH /api/runs/{id}/findings/{fid}` (status/edits).
- `GET /api/runs/{id}/report` → generated **Markdown** report (engagement meta + findings grouped by severity).

**Acceptance**
- CRUD round-trips to `findings.jsonl`; severity counts derivable from the list.
- Report endpoint returns valid Markdown including engagement name + all findings.

**Stretch (tagged, non-blocking):** agent-addon tool (`agent-addon/ui_tools.py`) so the agent can append findings during a run.

---

## PP-06 — Findings screen
**Phase 2 · Status: TODO · Depends on: PP-01, PP-05**

**Scope**
- Severity summary cards (Critical/High/Medium/Low counts from the findings list).
- Filter toolbar (All / Open / Confirmed), sorted by severity.
- Findings list: severity badge, CVSS, title, description, tag chips, expand → remediation; **editable status**.
- "Export report" downloads the Markdown from `GET /api/runs/{id}/report`.
- Back link to the session.

**Acceptance**
- Counts and list reflect `GET /api/runs/{id}/findings`; filters work; a status edit persists via PATCH.
- Export downloads a `.md` report.

---

## PP-07 — Settings backend
**Phase 3 · Status: TODO · Depends on: —**

Provider configuration, with the secrets guardrails agreed in grilling.

**Scope**
- `GET /api/settings` / `PUT /api/settings`: legacy provider keys persisted to `.env`, plus `--reasoning-model` / `--parsing-model` selections.
- **Keys are masked on read** (never returned in plaintext); writes localhost-only; keep 127.0.0.1 binding.
- Agentic CLI **auth status** detection for `claude` and `codex` (authenticated / not) — read-only.

**Acceptance**
- Saving writes/updates `.env` without clobbering unrelated keys; GET returns masked values.
- Auth-status endpoint reports claude/codex state.
- No plaintext secret ever leaves the backend; no interactive login is spawned.

---

## PP-08 — Settings · Providers screen
**Phase 3 · Status: TODO · Depends on: PP-01, PP-07**

**Scope**
- Segmented control: **Agentic** vs **Legacy**.
- Agentic: Claude Code + Codex backend cards — model select, live auth-status dot, and a **copyable login command** (`claude setup-token` / `codex login`); no in-UI PTY login this batch.
- Legacy: session model selectors (`--reasoning-model` / `--parsing-model`), provider key cards (OpenAI, Anthropic, Gemini, DeepSeek, Ollama) with **masked** inputs, "Smoke-test providers", "Save .env".
- Settings sub-nav (Providers / Agent behavior / Safety & scope / Appearance) — Providers implemented; others stubbed.

**Acceptance**
- Toggling Agentic/Legacy swaps panels (matches the design's interactive artboard).
- Saving legacy keys calls PUT; masked values render on reload; auth-status dots reflect PP-07.

---

## Discovered during implementation

Raised while building/testing PP-01..PP-08. `[backend]` items surfaced from the
backend tickets (PP-03/05/07); add frontend-discovered items below, append-only.

| ID | Title | Kind | Status | Notes |
|----|-------|------|--------|-------|
| PP-09 | Harden agentic CLI auth-status detection | bug | TODO | `_cli_authenticated` is file-existence heuristic |
| PP-10 | Findings: DELETE endpoint + screen action | feature | TODO | PP-05 shipped create/read/update only |
| PP-11 | Provider "smoke-test" backend | feature | TODO | PP-08 design has the button; no backend yet |
| PP-12 | Tighten CORS for the tunnelled deployment | bug | TODO | `allow_origins=["*"]` is dev-only |
| PP-13 | Agent-side finding auto-capture tool | feature | TODO | PP-05 stretch; agent-addon `ui_tools.py` |
| PP-14 | Wire legacy model selections to the agent | bug | TODO | settings persist but may not take effect |
| PP-15 | Quote/escape-safe `.env` read/write | bug | TODO | values with spaces/quotes/`#` handled naively |

### PP-09 — Harden agentic CLI auth-status detection `[backend]`
**Kind: bug · Status: TODO**

`_cli_authenticated()` reports logged-in purely from credential-file existence.
Fixed the clearest false-positive during PP-07 (dropped `~/.claude.json`, a config
file present even when logged out; now keys on `~/.claude/.credentials.json`), but
detection is still heuristic: a stale/expired credentials file reads as
authenticated, and codex paths are unverified. Consider a read-only token-validity
check (expiry parse) without ever spawning an interactive login.

### PP-10 — Findings DELETE `[backend]` + screen action
**Kind: feature · Status: TODO · Depends on: PP-05, PP-06**

PP-05 implemented create / read / update (status edits) but no delete. Add
`DELETE /api/runs/{id}/findings/{fid}` (rewrite `findings.jsonl` without the row)
and a remove affordance on the Findings screen.

### PP-11 — Provider smoke-test backend `[backend]`
**Kind: feature · Status: TODO · Depends on: PP-07**

The Settings·Providers design has a "Smoke-test providers" button. Add a backend
endpoint that does a minimal, read-only reachability/auth check per configured
provider (no spend-heavy calls), returning per-provider ok/fail. Must not leak keys.

### PP-12 — Tighten CORS `[backend]`
**Kind: bug · Status: TODO**

`app.add_middleware(CORSMiddleware, allow_origins=["*"], ...)` is marked dev-only.
Since both services bind `127.0.0.1` and are reached via SSH tunnel, restrict
origins to the tunnelled dev origin(s) (e.g. `http://127.0.0.1:5173`) before any
non-dev use.

### PP-13 — Agent-side finding auto-capture `[backend]`
**Kind: feature · Status: TODO · Depends on: PP-05**

PP-05 stretch: give the agent a gated `record_finding` tool in
`agent-addon/ui_tools.py` that appends to the run's `findings.jsonl`, so confirmed
findings during a run show up in the Findings screen without manual entry.

### PP-14 — Wire legacy model selections to the agent `[backend]`
**Kind: bug · Status: TODO · Depends on: PP-07**

PP-07 persists reasoning/parsing model choices to `.env` under
`PGPT_REASONING_MODEL` / `PGPT_PARSING_MODEL`, but nothing yet passes
`--reasoning-model` / `--parsing-model` to the legacy PentestGPT invocation, and
those env names aren't confirmed to be read by PentestGPT. The selection saves but
may not take effect. Confirm how legacy PentestGPT consumes the models and wire the
selection through (flags on the legacy launch, or the env names it actually reads).

### PP-15 — Quote/escape-safe `.env` read/write `[backend]`
**Kind: bug · Status: TODO · Depends on: PP-07**

`_read_env_file` / `_write_env_merge` split on the first `=` and write raw
`KEY=value`. Values containing spaces, `#`, or surrounding quotes round-trip
incorrectly (a pre-quoted value masks with its quotes; a special-char secret is
written unquoted). Use a small quote-aware parse/serialise for `.env`.
