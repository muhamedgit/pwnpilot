"""Pytest fixtures for the PwnPilot backend.

Tests NEVER launch a real agent or touch a target: the launch endpoint's
subprocess.Popen is replaced with a fake, and all run artifacts live under a
temporary directory. This keeps the suite safe and offline.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

import app as appmod  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


@pytest.fixture(autouse=True)
def _offline_cli_auth(monkeypatch):
    """Keep the suite offline: never spawn a real agentic-CLI auth probe.

    Tests that care about auth status override this — they monkeypatch
    _cli_authenticated, or test _probe_cli_auth directly with a mocked
    subprocess (see test_auth.py).
    """
    appmod._auth_cache.clear()
    appmod._local_reach_cache = None  # PP-19: deterministic local reachability per test
    monkeypatch.setattr(appmod, "_probe_cli_auth", lambda name: False)


@pytest.fixture
def runs_dir(tmp_path, monkeypatch):
    """Point the app's run artifacts at a temp dir for the duration of a test."""
    d = tmp_path / "runs"
    d.mkdir()
    monkeypatch.setattr(appmod, "RUNS_DIR", d)
    monkeypatch.setattr(appmod, "AGENT_DIR", tmp_path)
    return d


@pytest.fixture
def client(runs_dir):
    return TestClient(appmod.app)


@pytest.fixture
def fake_popen(monkeypatch):
    """Replace subprocess.Popen so /api/launch never spawns a real process."""
    calls: list[list[str]] = []

    class FakePopen:
        def __init__(self, cmd, *a, **kw):
            calls.append(cmd)
            self.pid = 4242
            self._cmd = cmd

        def poll(self):
            return 0

    monkeypatch.setattr(appmod.subprocess, "Popen", FakePopen)
    return calls
