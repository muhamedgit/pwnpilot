"""PP-03 — launch command/env building and engagement-meta persistence.

No real agent is spawned: subprocess.Popen is replaced with a fake.
"""

from __future__ import annotations

import json

import app


def test_build_launch_cmd_defaults_to_claude_backend():
    req = app.LaunchReq(target="10.10.10.10", goal="enumerate")
    cmd = app._build_launch_cmd(req, "trial-abc")
    assert cmd[cmd.index("--backend") + 1] == "claude"
    assert cmd[cmd.index("--run-id") + 1] == "trial-abc"
    assert cmd[cmd.index("--goal") + 1] == "enumerate"
    assert cmd[cmd.index("--target") + 1] == "10.10.10.10"


def test_build_launch_cmd_passes_codex_backend():
    req = app.LaunchReq(target="t", goal="g", backend="codex")
    cmd = app._build_launch_cmd(req, "r")
    assert cmd[cmd.index("--backend") + 1] == "codex"


def test_build_launch_env_sets_control_only_when_gated():
    assert "PGPT_CONTROL" not in app._build_launch_env(app.LaunchReq(target="t", goal="g"))
    env = app._build_launch_env(app.LaunchReq(target="t", goal="g", control="approval"))
    assert env["PGPT_CONTROL"] == "approval"


def test_build_launch_env_sets_control_for_stealth():
    # Stealth uses the same run_command plumbing as approval (PP-D20).
    env = app._build_launch_env(app.LaunchReq(target="t", goal="g", control="stealth"))
    assert env["PGPT_CONTROL"] == "stealth"
    # Autonomous ("none") never enables the control tools.
    assert "PGPT_CONTROL" not in app._build_launch_env(
        app.LaunchReq(target="t", goal="g", control="none")
    )


def test_launch_persists_meta_and_passes_backend(client, runs_dir, monkeypatch):
    captured: dict = {}

    class FakePopen:
        def __init__(self, cmd, **kw):
            self.pid = 4242
            captured["cmd"] = cmd
            captured["env"] = kw.get("env")

        def poll(self):
            return None

    monkeypatch.setattr(app.subprocess, "Popen", FakePopen)

    r = client.post(
        "/api/launch",
        json={
            "target": "10.10.10.10",
            "goal": "enum",
            "name": "HTB box",
            "out_of_scope": "prod.example.com",
            "backend": "codex",
            "control": "approval",
            "authorized": True,
        },
    )
    assert r.status_code == 200, r.text
    rid = r.json()["run_id"]

    meta = json.loads((runs_dir / rid / "meta.json").read_text())
    assert meta["name"] == "HTB box"
    assert meta["out_of_scope"] == "prod.example.com"
    assert meta["authorized"] is True
    assert meta["backend"] == "codex"

    assert "codex" in captured["cmd"]
    assert captured["env"]["PGPT_CONTROL"] == "approval"


def test_run_detail_returns_engagement_meta(client, runs_dir):
    rid = "trial-x"
    d = runs_dir / rid
    d.mkdir(parents=True)
    (d / "meta.json").write_text(json.dumps({"name": "My box", "out_of_scope": "prod"}))

    body = client.get(f"/api/runs/{rid}").json()
    assert body["name"] == "My box"
    assert body["out_of_scope"] == "prod"


def test_launch_backwards_compatible_without_new_fields(client, runs_dir, monkeypatch):
    class FakePopen:
        def __init__(self, cmd, **kw):
            self.pid = 1

        def poll(self):
            return None

    monkeypatch.setattr(app.subprocess, "Popen", FakePopen)
    # Disable the authorization gate so an unauthorized launch still proceeds,
    # keeping this test focused on field defaults (authorized stays False).
    client.put("/api/config", json={"require_authorization": False})
    r = client.post("/api/launch", json={"target": "t", "goal": "g"})
    assert r.status_code == 200, r.text
    meta = json.loads((runs_dir / r.json()["run_id"] / "meta.json").read_text())
    assert meta["backend"] == "claude"
    assert meta["authorized"] is False


def test_launch_rejects_unknown_backend(client, runs_dir, monkeypatch):
    class FakePopen:
        def __init__(self, cmd, **kw):
            self.pid = 1

        def poll(self):
            return None

    monkeypatch.setattr(app.subprocess, "Popen", FakePopen)
    r = client.post("/api/launch", json={"target": "t", "goal": "g", "backend": "evilcorp"})
    assert r.status_code == 400


# --- require_authorization enforcement (PP-D16/PP-D17) ---------------------
def test_launch_blocks_unauthorized_when_required(client, runs_dir, monkeypatch):
    """Default config requires authorization: an unauthorized launch is 403."""
    spawned: list[str] = []

    class FakePopen:
        def __init__(self, cmd, **kw):
            spawned.append("spawn")
            self.pid = 1

        def poll(self):
            return None

    monkeypatch.setattr(app.subprocess, "Popen", FakePopen)
    r = client.post("/api/launch", json={"target": "t", "goal": "g", "authorized": False})
    assert r.status_code == 403, r.text
    assert spawned == []  # rejected before spawning anything


def test_launch_allows_authorized_when_required(client, runs_dir, monkeypatch):
    """With authorization required, an authorized launch reaches the spawn path."""
    spawned: list[str] = []

    class FakePopen:
        def __init__(self, cmd, **kw):
            spawned.append("spawn")
            self.pid = 1

        def poll(self):
            return None

    monkeypatch.setattr(app.subprocess, "Popen", FakePopen)
    r = client.post("/api/launch", json={"target": "t", "goal": "g", "authorized": True})
    assert r.status_code == 200, r.text
    assert spawned == ["spawn"]


def test_launch_allows_unauthorized_when_not_required(client, runs_dir, monkeypatch):
    """When config turns off require_authorization, an unauthorized launch is allowed."""
    spawned: list[str] = []

    class FakePopen:
        def __init__(self, cmd, **kw):
            spawned.append("spawn")
            self.pid = 1

        def poll(self):
            return None

    monkeypatch.setattr(app.subprocess, "Popen", FakePopen)
    client.put("/api/config", json={"require_authorization": False})
    r = client.post("/api/launch", json={"target": "t", "goal": "g", "authorized": False})
    assert r.status_code == 200, r.text
    assert spawned == ["spawn"]
