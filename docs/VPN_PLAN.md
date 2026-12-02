# PwnPilot — VPN manager (plan & tickets)

> **Frozen — design & plan reference.** Live ticket status lives on the T3 board
> (`SENT-*`), the single source of truth (SENT-40). This file is kept for the VPN
> design, the WSL/sudo rationale, and acceptance criteria; the `Status:` markers
> below are a historical snapshot and may be stale.

## Goal

Let the operator connect the agent's network to a lab VPN — **TryHackMe, HackTheBox,
or any OpenVPN provider** — from inside the app, so `pentestgpt-agent` can reach the
attack boxes. Upload a `.ovpn`, click Connect, see your lab IP, click Disconnect.

## Why it has to run in WSL

The agent runs its commands (`nmap`, exploits) **inside WSL**. A VPN on Windows would
not route the agent's traffic. So OpenVPN runs in WSL, in the same network namespace as
the agent. The PwnPilot backend already runs in WSL, so it manages the OpenVPN process
directly — no new moving parts.

```
UI (Windows)  ──/api──►  backend (WSL)  ──spawns──►  sudo openvpn --config lab.ovpn
                                                         │
                                        creates tun0 ◄───┘  ← agent's nmap/exploits ride this
```

## Architecture decisions

1. **VPN runs in WSL**, managed by the backend as a subprocess. ✓ (not negotiable — it's
   why the agent can reach targets)
2. **Root for OpenVPN** — creating `tun0` needs root. See the decision below.
3. **`.ovpn` storage** — under `{runs parent}/vpn/`, `chmod 600`, **never logged, never
   committed** (added to `.gitignore`). Some configs embed credentials.
4. **One active connection at a time** in v1.

## ⚠️ Decisions I need from you (edit these)

- [x] **Sudo approach** — OpenVPN needs root: **CONFIRMED → (A) one-time passwordless scoped rule.**
  A `/etc/sudoers.d/pwnpilot-openvpn` entry lets the backend run *only* the openvpn/stop
  commands without a password (installed once with your sudo password; scoped to those exact
  commands, not blanket sudo).
- [ ] **Auto-install OpenVPN** if missing (`apt-get install openvpn`, one-time, needs sudo)? → **yes**
- [ ] **Auto-connect** a chosen VPN when the app starts? → **no (manual Connect)**
- [ ] **Providers** — anything beyond "upload any `.ovpn`" (THM/HTB both just give a file)? → **generic .ovpn covers all**

---

## Tickets

| ID | Title | Status |
|----|-------|--------|
| VPN-01 | WSL prerequisites & one-time sudo setup (`scripts/vpn-setup.sh`) | DONE |
| VPN-02 | Backend: config store | DONE |
| VPN-03 | Backend: connect / disconnect / status | DONE |
| VPN-04 | Frontend: VPN panel in Settings | DONE |
| VPN-05 | Global "VPN connected" indicator (sidebar) | DONE |
| VPN-06 | Docs & safety | DONE |
| VPN-07 | Reachability check | DONE |

> **Built & green:** backend 180 pytest (15 new VPN), frontend 56 vitest (6 new), lint/build clean.
> **To go live:** run `sudo bash scripts/vpn-setup.sh` once in WSL, then upload a `.ovpn` in the UI.

### VPN-01 — WSL prerequisites & one-time sudo setup
**Status: DONE · Depends on: —**

- A script `scripts/vpn-setup.sh` (run once, with sudo) that:
  - `apt-get install -y openvpn` if missing.
  - installs a **scoped** sudoers drop-in `/etc/sudoers.d/pwnpilot-openvpn`:
    `<user> ALL=(root) NOPASSWD: /usr/sbin/openvpn, /usr/bin/pkill -f ^openvpn`
    (only those exact commands — not blanket sudo).
- **Acceptance:** `sudo -n /usr/sbin/openvpn --version` succeeds (no password); documented in README.

### VPN-02 — Backend: config store
**Status: DONE · Depends on: —**

- Config dir `{runs parent}/vpn/`; save/list/delete `.ovpn` at `0600`.
- Validate an upload *looks* like OpenVPN (`client` / `remote ` / `dev tun` present); reject otherwise.
- Never write file contents to logs.
- **Tests (pytest, offline):** save→list→delete against a tmp dir; validation rejects junk; perms are 600.

### VPN-03 — Backend: connect / disconnect / status endpoints
**Status: DONE · Depends on: VPN-02**

- `GET  /api/vpn/status` → `{installed, connected, config, tun_ip, since}`
- `GET  /api/vpn/configs` → list stored configs
- `POST /api/vpn/upload` (multipart) → store a `.ovpn`
- `POST /api/vpn/connect {name}` → spawn `sudo openvpn --config <path> --log <vpn>/openvpn.log --writepid <pid>`; track state
- `POST /api/vpn/disconnect` → stop it
- `DELETE /api/vpn/configs/{name}`
- Status = parse `ip -j addr show tun0` for the assigned IP + watch the log for
  `Initialization Sequence Completed`.
- **Tests (pytest, offline):** mock `subprocess.Popen` (like the existing `fake_popen`
  fixture); assert the argv and the state transitions; parse a sample `ip`/log snippet.
  **No real openvpn, no network — same safety rule as the rest of the suite.**

### VPN-04 — Frontend: VPN panel in Settings
**Status: DONE · Depends on: VPN-03**

- New Settings sub-nav tab **"Network / VPN"**.
- Upload a `.ovpn` (file picker), list configs, **Connect / Disconnect**, live status
  (connected dot, assigned `tun0` IP, config name, connected-since).
- Uses the existing design tokens (`TICKETS.md` palette) — no new UI framework.
- **Tests (vitest):** renders; upload hits the API; connect/disconnect call the endpoints;
  status area reflects connected/disconnected.

### VPN-05 — Global "VPN connected" indicator
**Status: DONE · Depends on: VPN-03**

- Poll `/api/vpn/status`; show a small indicator (sidebar footer or top bar) with the lab
  IP when connected, so it's obvious the agent is on the lab network.
- **Tests (vitest):** indicator appears only when connected.

### VPN-06 — Docs & safety
**Status: DONE · Depends on: VPN-01..05**

- README + `CLAUDE.md`: how to set up (the one-time sudo step) and how to connect THM/HTB.
- Add `*.ovpn` and `**/vpn/` to `.gitignore`; reinforce authorized-use.

### VPN-07 — Reachability check
**Status: DONE · Depends on: VPN-03**

- A "Test target reachable" check in the VPN panel (shown only when connected): host + optional
  port; `nc -z` for a TCP check or an ICMP `ping -I tun0` **through the tunnel**, so you know the
  box is up before launching the agent.
- Backend: `POST /api/vpn/reachable {host, port?}` → `{reachable, host, port, method, latency_ms,
  detail}`; host validated against injection, requires an active tunnel. Offline-tested (subprocess
  mocked), 7 new pytest + 2 new vitest.

## Out of scope (v1)

WireGuard, multiple simultaneous tunnels, `auth-user-pass` interactive prompts (THM/HTB
don't need them), and any Windows-side VPN.

## Suggested build order

`VPN-01 → VPN-02 → VPN-03 → VPN-04 → VPN-05 → VPN-06` (VPN-07 optional, anytime after 03).
VPN-02/03 (backend) and VPN-04 (frontend) are separable — good candidates to split between
the Sonnet `implementer` and me per `docs/AGENT_WORKFLOW.md`.
