"""PP-13 — agent-side record_finding tool (agent-addon/ui_tools.py).

Seam: a finding the tool writes to the run dir's findings.jsonl must be
readable by GET /api/runs/{id}/findings (the real integration boundary), plus
schema validation of the severity field.

The addon imports ``unified_agent`` (a PentestGPT dep absent from the backend
venv), so we stub it with a no-op ToolRegistry before loading ui_tools.py from
its file path, then call the tool functions directly.
"""

from __future__ import annotations

import importlib.util
import sys
import types
from pathlib import Path

import app as appmod
import pytest


def _load_ui_tools():
    """Load agent-addon/ui_tools.py with a stubbed unified_agent dependency."""
    stub = types.ModuleType("unified_agent")

    class _FakeRegistry:
        def __init__(self, *a, **kw):
            pass

        def tool(self, *a, **kw):
            # return the function unchanged so tests can call it directly
            def deco(fn):
                return fn

            return deco

    stub.ToolRegistry = _FakeRegistry
    sys.modules["unified_agent"] = stub

    path = Path(__file__).resolve().parents[2] / "agent-addon" / "ui_tools.py"
    spec = importlib.util.spec_from_file_location("pwnpilot_ui_tools", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
def ui_tools(monkeypatch, runs_dir):
    mod = _load_ui_tools()
    return mod


def _make_run(client, runs_dir) -> str:
    run_id = "trial-rec01"
    (runs_dir / run_id).mkdir(parents=True)
    return run_id


def test_record_finding_readable_via_api(ui_tools, client, runs_dir, monkeypatch):
    run_id = _make_run(client, runs_dir)
    monkeypatch.setenv("PGPT_RUNS_DIR", str(runs_dir))
    monkeypatch.setenv("PGPT_RUN_ID", run_id)

    out = ui_tools.record_finding(
        title="SQLi in login form",
        severity="high",
        description="Error-based SQL injection in the username field.",
        remediation="Use parameterized queries.",
        cvss=8.1,
        tags=["web", "sqli"],
    )
    assert "finding-" in out  # tool echoes the created id back to the agent

    r = client.get(f"/api/runs/{run_id}/findings")
    assert r.status_code == 200, r.text
    findings = r.json()["findings"]
    assert len(findings) == 1
    f = findings[0]
    assert f["title"] == "SQLi in login form"
    assert f["severity"] == "high"
    assert f["status"] == "open"  # lands as open; operator triages
    assert f["cvss"] == 8.1
    assert f["tags"] == ["web", "sqli"]
    assert f["remediation"] == "Use parameterized queries."
    assert f["id"].startswith("finding-")
    assert len(f["id"]) == len("finding-") + 10


def test_record_finding_rejects_bad_severity(ui_tools, runs_dir, monkeypatch):
    run_id = "trial-rec02"
    (runs_dir / run_id).mkdir(parents=True)
    monkeypatch.setenv("PGPT_RUNS_DIR", str(runs_dir))
    monkeypatch.setenv("PGPT_RUN_ID", run_id)

    out = ui_tools.record_finding(title="x", severity="catastrophic")
    assert "severity" in out.lower()
    # nothing written
    assert not (runs_dir / run_id / "findings.jsonl").exists()


def test_record_finding_defaults(ui_tools, client, runs_dir, monkeypatch):
    run_id = "trial-rec03"
    (runs_dir / run_id).mkdir(parents=True)
    monkeypatch.setenv("PGPT_RUNS_DIR", str(runs_dir))
    monkeypatch.setenv("PGPT_RUN_ID", run_id)

    ui_tools.record_finding(title="Default-severity finding")
    f = client.get(f"/api/runs/{run_id}/findings").json()["findings"][0]
    assert f["severity"] == "medium"  # mirrors NewFinding default
    assert f["status"] == "open"
    assert f["tags"] == []


def test_record_finding_appends(ui_tools, client, runs_dir, monkeypatch):
    run_id = "trial-rec04"
    (runs_dir / run_id).mkdir(parents=True)
    monkeypatch.setenv("PGPT_RUNS_DIR", str(runs_dir))
    monkeypatch.setenv("PGPT_RUN_ID", run_id)

    ui_tools.record_finding(title="first", severity="low")
    ui_tools.record_finding(title="second", severity="critical")
    titles = {f["title"] for f in client.get(f"/api/runs/{run_id}/findings").json()["findings"]}
    assert titles == {"first", "second"}


def test_addon_severity_set_matches_backend(ui_tools):
    # the tool validates against the same set the backend enforces
    assert ui_tools.VALID_SEVERITY == appmod.VALID_SEVERITY
