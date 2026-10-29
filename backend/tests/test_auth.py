"""PP-09 — real, bounded agentic-CLI auth detection.

The subprocess is always mocked; no real CLI is spawned. A bounded probe that
parses the CLI's own status output (or falls back to the exit code) replaces the
old best-effort creds-file read, so stale creds never read as authenticated.
"""
from __future__ import annotations

import subprocess

import app as appmod

# Capture the real probe before the autouse offline fixture stubs it out.
REAL_PROBE = appmod._probe_cli_auth


class _Proc:
    def __init__(self, returncode: int = 0, stdout: str = "") -> None:
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = ""


def test_probe_authenticated_when_logged_in(monkeypatch):
    monkeypatch.setattr(
        appmod.subprocess, "run", lambda *a, **k: _Proc(0, '{"loggedIn": true}')
    )
    assert REAL_PROBE("claude") is True


def test_probe_not_authenticated_when_status_reports_logged_out(monkeypatch):
    # exit 0 but explicitly logged out — must NOT read as authenticated
    monkeypatch.setattr(
        appmod.subprocess, "run", lambda *a, **k: _Proc(0, '{"loggedIn": false}')
    )
    assert REAL_PROBE("claude") is False


def test_probe_not_authenticated_on_nonzero_exit(monkeypatch):
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _Proc(1, ""))
    assert REAL_PROBE("claude") is False


def test_probe_not_authenticated_on_timeout(monkeypatch):
    def boom(*a, **k):
        raise subprocess.TimeoutExpired(cmd="claude", timeout=4)

    monkeypatch.setattr(appmod.subprocess, "run", boom)
    assert REAL_PROBE("claude") is False


def test_probe_handles_missing_binary(monkeypatch):
    def boom(*a, **k):
        raise FileNotFoundError()

    monkeypatch.setattr(appmod.subprocess, "run", boom)
    assert REAL_PROBE("codex") is False


def test_probe_is_bounded_by_a_timeout(monkeypatch):
    captured: dict = {}

    def run(*a, **k):
        captured.update(k)
        return _Proc(0, '{"loggedIn": true}')

    monkeypatch.setattr(appmod.subprocess, "run", run)
    REAL_PROBE("claude")
    assert captured.get("timeout") and captured["timeout"] > 0


def test_cli_authenticated_caches_probe(monkeypatch):
    calls = {"n": 0}

    def probe(name):
        calls["n"] += 1
        return True

    appmod._auth_cache.clear()
    monkeypatch.setattr(appmod, "_probe_cli_auth", probe)
    assert appmod._cli_authenticated("claude") is True
    assert appmod._cli_authenticated("claude") is True
    assert calls["n"] == 1  # second call served from the brief cache
