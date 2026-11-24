"""UI control tools for human-in-the-loop pentest runs.

Injected into the executor (via ``tools="pentestgpt_agent.ui_tools:REGISTRY"``)
when the Control Panel launches a run in a controlled mode. In READ_ONLY sandbox
the backend's own shell is removed, so ``run_command`` becomes the ONLY way the
agent can execute anything — every command is gated on operator approval.

Communication with the UI is file-based, under the run directory:
  control.jsonl   append-only log of requests (approval / question)
  decisions.json  {item_id: {"action": "approve|deny|answer", "note"|"answer": ...}}

Env (set by the backend when spawning the agent):
  PGPT_RUN_ID, PGPT_RUNS_DIR, PGPT_WORKDIR
"""

from __future__ import annotations

import asyncio
import contextlib

try:
    import fcntl  # Unix only; absent on native Windows
except ImportError:  # pragma: no cover
    fcntl = None  # type: ignore[assignment]
import fnmatch
import json
import os
import time
import uuid
from pathlib import Path

from unified_agent import ToolRegistry

REGISTRY = ToolRegistry(server_name="pgpt")

_POLL = 1.0
_TIMEOUT = 3600.0


def _run_dir() -> Path:
    base = Path(os.environ.get("PGPT_RUNS_DIR", "."))
    rid = os.environ.get("PGPT_RUN_ID", "unknown")
    d = base / rid
    d.mkdir(parents=True, exist_ok=True)
    return d


def _append(entry: dict) -> None:
    p = _run_dir() / "control.jsonl"
    with open(p, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")
        f.flush()
        os.fsync(f.fileno())


@contextlib.contextmanager
def _file_lock(name: str):
    """Cross-process exclusive flock on ``name`` in the run dir.

    The backend takes the matching lock (``findings.lock``) around its
    read-modify-rewrite of findings.jsonl, so our append is never clobbered.

    Without ``fcntl`` (native Windows) this is a no-op; the real agent host is Linux.
    """
    if fcntl is None:
        yield
        return
    p = _run_dir() / name
    lf = open(p, "w")
    try:
        fcntl.flock(lf, fcntl.LOCK_EX)
        yield
    finally:
        fcntl.flock(lf, fcntl.LOCK_UN)
        lf.close()


def _append_jsonl(name: str, entry: dict) -> None:
    """Append one JSON record as a line to ``name`` in the run dir (fsync'd).

    For findings.jsonl, hold ``findings.lock`` so a concurrent operator
    read-modify-rewrite in the backend cannot drop the appended record.
    """
    lock = _file_lock("findings.lock") if name == "findings.jsonl" else contextlib.nullcontext()
    p = _run_dir() / name
    with lock, open(p, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
        f.flush()
        os.fsync(f.fileno())


# Allowed finding severities — mirrors the backend's VALID_SEVERITY set so a
# tool-recorded finding validates the same way an operator-created one does.
VALID_SEVERITY = {"critical", "high", "medium", "low"}


def classify_command(command: str, allow: list[str], deny: list[str]) -> dict:
    """Glob-match ``command`` against advisory allow/deny rules; deny wins.

    ADVISORY ONLY: the result only annotates the approval card. ``run_command``
    still blocks on operator approval for EVERY command. The LOGIC here is kept
    in sync with ``backend/app.py:classify_command`` — the addon is copied into
    the PentestGPT package alone and cannot import the backend, so the pure logic
    is duplicated (a backend parity test guards that the two agree). Keep the two
    in sync when editing.

    Returns ``{"match": "deny"|"allow"|None, "rule": <pattern or None>}``.
    """
    for pattern in deny or []:
        if fnmatch.fnmatch(command, pattern):
            return {"match": "deny", "rule": pattern}
    for pattern in allow or []:
        if fnmatch.fnmatch(command, pattern):
            return {"match": "allow", "rule": pattern}
    return {"match": None, "rule": None}


def gate_command(command: str, allow: list[str], deny: list[str], noisy: list[str]) -> dict:
    """Decide stealth auto-run vs. operator gate for ``command``.

    Mirrors ``backend/app.py:gate_command`` LOGIC-for-LOGIC (the backend cannot be
    imported from inside the PentestGPT package, so the pure logic is duplicated;
    a backend parity test guards that the two agree). Keep the two in sync.

    Auto-runs only when the command matches no deny AND no noisy pattern. A deny
    or noisy match routes the command to the operator (never an auto-deny).
    Returns ``{"autorun": bool, "reason": "deny"|"noisy"|None,
    "rule": <pattern or None>, "hint": <classify_command result>}``.
    """
    hint = classify_command(command, allow, deny)
    for pattern in deny or []:
        if fnmatch.fnmatch(command, pattern):
            return {"autorun": False, "reason": "deny", "rule": pattern, "hint": hint}
    for pattern in noisy or []:
        if fnmatch.fnmatch(command, pattern):
            return {"autorun": False, "reason": "noisy", "rule": pattern, "hint": hint}
    return {"autorun": True, "reason": None, "rule": None, "hint": hint}


def _read_gating() -> tuple[list[str], list[str], list[str]]:
    """Load the allow/deny/noisy rules snapshotted into the run dir at launch."""
    gp = _run_dir() / "gating.json"
    if not gp.exists():
        return [], [], []
    try:
        data = json.loads(gp.read_text(encoding="utf-8"))
    except Exception:
        return [], [], []
    allow = [p for p in (data.get("allow_rules") or []) if isinstance(p, str)]
    deny = [p for p in (data.get("deny_rules") or []) if isinstance(p, str)]
    noisy = [p for p in (data.get("noisy_rules") or []) if isinstance(p, str)]
    return allow, deny, noisy


def _read_decision(item_id: str) -> dict | None:
    dp = _run_dir() / "decisions.json"
    if not dp.exists():
        return None
    try:
        d = json.loads(dp.read_text(encoding="utf-8"))
    except Exception:
        return None
    return d.get(item_id)


async def _wait(item_id: str) -> dict:
    start = time.time()
    while time.time() - start < _TIMEOUT:
        dec = _read_decision(item_id)
        if dec is not None:
            return dec
        await asyncio.sleep(_POLL)
    return {"action": "deny", "note": "operator did not respond in time"}


async def _exec_shell(command: str) -> str:
    """Run ``command`` on the attack host and return its combined output."""
    cwd = os.environ.get("PGPT_WORKDIR") or os.path.expanduser("~")
    try:
        proc = await asyncio.create_subprocess_shell(
            command,
            cwd=cwd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=1800)
        text = out.decode("utf-8", "replace")
        return f"$ {command}\n{text}\n[exit {proc.returncode}]"
    except TimeoutError:
        return f"[TIMEOUT] command exceeded 30 min: {command}"
    except Exception as exc:
        return f"[ERROR] {exc}"


@REGISTRY.tool(
    description="Request operator approval, then execute a shell command on the attack host. Use this for EVERY command; it blocks until the operator approves or denies."
)
async def run_command(command: str, description: str = "") -> str:
    """Approve-then-run a shell command.

    In ``stealth`` control, a command matching no deny and no noisy pattern runs
    autonomously (logged as an auto-approved card for the timeline); only deny/
    noisy matches pause for the operator. In ``approval``/``ask`` control every
    command waits for the operator (PP-D20).
    """
    item_id = "cmd-" + uuid.uuid4().hex[:10]
    allow, deny, noisy = _read_gating()
    gate = gate_command(command, allow, deny, noisy)
    rule_hint = gate["hint"]
    mode = os.environ.get("PGPT_CONTROL", "").strip().lower()

    # Stealth: quiet commands run without the operator in the loop.
    if mode == "stealth" and gate["autorun"]:
        _append(
            {
                "id": item_id,
                "type": "approval",
                "command": command,
                "description": description,
                "ts": time.time(),
                "status": "auto",
                "rule_hint": rule_hint,
                "gate_reason": None,
                "gate_rule": None,
            }
        )
        return await _exec_shell(command)

    _append(
        {
            "id": item_id,
            "type": "approval",
            "command": command,
            "description": description,
            "ts": time.time(),
            "status": "pending",
            "rule_hint": rule_hint,
            "gate_reason": gate["reason"],
            "gate_rule": gate["rule"],
        }
    )
    dec = await _wait(item_id)
    if dec.get("action") != "approve":
        note = dec.get("note") or "denied by operator"
        return f"[DENIED] The operator declined to run this command. Reason: {note}. Choose a different approach."
    edited = dec.get("command") or command  # operator may edit before approving
    return await _exec_shell(edited)


@REGISTRY.tool(
    description="Ask the human operator a question and wait for their answer. Use when you need a decision, scope clarification, credentials, or guidance."
)
async def ask_human(question: str) -> str:
    """Pause and ask the operator a free-text question; returns their answer."""
    item_id = "q-" + uuid.uuid4().hex[:10]
    _append(
        {
            "id": item_id,
            "type": "question",
            "question": question,
            "ts": time.time(),
            "status": "pending",
        }
    )
    dec = await _wait(item_id)
    return dec.get("answer") or dec.get("note") or "(no answer provided)"


@REGISTRY.tool(
    description="Record a security finding as you discover it. It is saved to the engagement's findings list (status 'open') for the operator to triage. Provide a clear title and an accurate severity (critical|high|medium|low)."
)
def record_finding(
    title: str,
    severity: str = "medium",
    description: str = "",
    remediation: str = "",
    cvss: float | None = None,
    tags: list[str] | None = None,
) -> str:
    """Persist a finding to ``findings.jsonl`` in the run dir (no network).

    Fields mirror the backend ``NewFinding`` schema; the record lands as status
    ``open`` and is immediately readable via ``GET /api/runs/{id}/findings``.
    """
    if severity not in VALID_SEVERITY:
        return (
            f"[ERROR] severity must be one of {sorted(VALID_SEVERITY)} (got {severity!r}). "
            "Finding not recorded — call record_finding again with a valid severity."
        )
    fid = "finding-" + uuid.uuid4().hex[:10]
    entry = {
        "title": title,
        "severity": severity,
        "cvss": cvss,
        "status": "open",
        "description": description or None,
        "remediation": remediation or None,
        "tags": list(tags or []),
        "id": fid,
        "ts": time.time(),
    }
    _append_jsonl("findings.jsonl", entry)
    return f"Recorded finding {fid} ({severity}): {title}"
