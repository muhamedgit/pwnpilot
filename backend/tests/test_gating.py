"""PP-17 — advisory command gating classifier.

`classify_command` is the security-sensitive core: a PURE glob matcher over the
full command string, deny-wins. It never auto-runs or auto-denies anything — it
only annotates the approval card with a hint. These table-tests exercise it
directly (the only seam that matters here).
"""
from __future__ import annotations

import json

import app as appmod
import pytest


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


# --- gating.json is written into the run dir at launch ---------------------
def test_launch_writes_gating_json(client, runs_dir, fake_popen, monkeypatch):
    # Configure some advisory rules in the app config store.
    client.put("/api/config", json={"allow_rules": ["nmap*"], "deny_rules": ["rm -rf*"]})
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
