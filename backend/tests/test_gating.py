"""PP-17 — advisory command gating classifier.

`classify_command` is the security-sensitive core: a PURE glob matcher over the
full command string, deny-wins. It never auto-runs or auto-denies anything — it
only annotates the approval card with a hint. These table-tests exercise it
directly (the only seam that matters here).
"""

from __future__ import annotations

import importlib.util
import json
import sys
import types
from pathlib import Path

import app as appmod
import pytest


def _load_ui_tools():
    """Load agent-addon/ui_tools.py with a stubbed unified_agent dependency.

    Mirrors test_record_finding.py: the addon imports ``unified_agent`` (a
    PentestGPT dep absent from the backend venv), so stub it before loading.
    """
    stub = types.ModuleType("unified_agent")

    class _FakeRegistry:
        def __init__(self, *a, **kw):
            pass

        def tool(self, *a, **kw):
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


@pytest.mark.parametrize(
    "command,allow,deny,expected",
    [
        # deny wins when both an allow and a deny rule match
        ("rm -rf /tmp/x", ["rm*"], ["rm -rf*"], {"match": "deny", "rule": "rm -rf*"}),
        # allow-only match
        ("nmap -sV 10.0.0.1", ["nmap*"], [], {"match": "allow", "rule": "nmap*"}),
        # no rule matches
        ("whoami", ["nmap*"], ["rm -rf*"], {"match": None, "rule": None}),
        # deny-only match
        ("rm -rf /", [], ["rm -rf*"], {"match": "deny", "rule": "rm -rf*"}),
        # glob edge: rm without -rf is not flagged by the rf-specific deny rule
        ("rm foo.txt", [], ["rm -rf*"], {"match": None, "rule": None}),
        # empty rule sets never match
        ("anything goes", [], [], {"match": None, "rule": None}),
        # first matching deny rule is reported (deny evaluated before allow)
        ("curl http://evil", ["curl*"], ["*evil*"], {"match": "deny", "rule": "*evil*"}),
    ],
)
def test_classify_command(command, allow, deny, expected):
    assert appmod.classify_command(command, allow, deny) == expected


@pytest.mark.parametrize(
    "command,allow,deny",
    [
        # deny-wins when both match
        ("rm -rf /tmp/x", ["rm*"], ["rm -rf*"]),
        # allow-only
        ("nmap -sV 10.0.0.1", ["nmap*"], []),
        # no match
        ("whoami", ["nmap*"], ["rm -rf*"]),
        # the classic rm -rf* deny glob
        ("rm -rf /", [], ["rm -rf*"]),
        # empty rule sets
        ("anything goes", [], []),
    ],
)
def test_classify_command_parity_backend_vs_addon(command, allow, deny):
    """The two copies of classify_command (backend + agent-addon) must agree.

    The addon keeps a hand-synced copy of the logic (it cannot import the
    backend); this test is the guard that the two stay in sync.
    """
    ui_tools = _load_ui_tools()
    assert appmod.classify_command(command, allow, deny) == ui_tools.classify_command(
        command, allow, deny
    )


def test_classify_command_matches_full_command_string():
    # fnmatch is anchored to the whole string: a bare substring pattern misses.
    assert appmod.classify_command("sudo reboot", [], ["reboot"]) == {
        "match": None,
        "rule": None,
    }
    assert appmod.classify_command("sudo reboot", [], ["*reboot*"]) == {
        "match": "deny",
        "rule": "*reboot*",
    }


# --- stealth gating (PP-D20): gate_command decides auto-run vs. operator -----
@pytest.mark.parametrize(
    "command,allow,deny,noisy,expected",
    [
        # quiet command, no rules: auto-runs
        ("whoami", [], [], [], {"autorun": True, "reason": None, "rule": None}),
        # noisy match: gated to the operator with reason "noisy"
        (
            "nmap -T4 10.0.0.1",
            [],
            [],
            ["*nmap *-T4*"],
            {"autorun": False, "reason": "noisy", "rule": "*nmap *-T4*"},
        ),
        # deny match gates and wins over noisy (deny checked first)
        (
            "rm -rf /",
            [],
            ["rm -rf*"],
            ["rm*"],
            {"autorun": False, "reason": "deny", "rule": "rm -rf*"},
        ),
        # allow rule is advisory only — it does NOT force auto-run past a noisy match
        (
            "nmap -T4 x",
            ["nmap*"],
            [],
            ["*-T4*"],
            {"autorun": False, "reason": "noisy", "rule": "*-T4*"},
        ),
        # quiet command with an allow hint still auto-runs
        ("nmap -sV x", ["nmap*"], [], ["*-T4*"], {"autorun": True, "reason": None, "rule": None}),
    ],
)
def test_gate_command(command, allow, deny, noisy, expected):
    got = appmod.gate_command(command, allow, deny, noisy)
    assert got["autorun"] == expected["autorun"]
    assert got["reason"] == expected["reason"]
    assert got["rule"] == expected["rule"]
    # hint mirrors the advisory classifier
    assert got["hint"] == appmod.classify_command(command, allow, deny)


@pytest.mark.parametrize(
    "command,allow,deny,noisy",
    [
        ("whoami", [], [], []),
        ("nmap -T4 10.0.0.1", [], [], ["*nmap *-T4*"]),
        ("rm -rf /", [], ["rm -rf*"], ["rm*"]),
        ("nmap -sV x", ["nmap*"], [], ["*-T4*"]),
    ],
)
def test_gate_command_parity_backend_vs_addon(command, allow, deny, noisy):
    """The two copies of gate_command (backend + agent-addon) must agree."""
    ui_tools = _load_ui_tools()
    assert appmod.gate_command(command, allow, deny, noisy) == ui_tools.gate_command(
        command, allow, deny, noisy
    )


# --- gating.json is written into the run dir at launch ---------------------
def test_launch_writes_gating_json(client, runs_dir, fake_popen, monkeypatch):
    # Configure some advisory rules in the app config store.
    client.put(
        "/api/config",
        json={"allow_rules": ["nmap*"], "deny_rules": ["rm -rf*"], "noisy_rules": ["*masscan*"]},
    )
    r = client.post(
        "/api/launch",
        json={"target": "10.0.0.1", "goal": "enumerate", "authorized": True},
    )
    assert r.status_code == 200, r.text
    run_id = r.json()["run_id"]
    gp = runs_dir / run_id / "gating.json"
    assert gp.exists()
    stored = json.loads(gp.read_text())
    assert stored["allow_rules"] == ["nmap*"]
    assert stored["deny_rules"] == ["rm -rf*"]
    assert stored["noisy_rules"] == ["*masscan*"]
