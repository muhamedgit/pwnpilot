"""PP-16 — app config store: defaults when missing, round-trip, validation.

Config lives at RUNS_DIR.parent / "pwnpilot.config.json"; the runs_dir fixture
points RUNS_DIR at a temp dir, so these exercise real files (no I/O mocking).
"""
from __future__ import annotations

import json

import app as appmod
import pytest


# --- pure merge helper -----------------------------------------------------
def test_merge_config_overlays_partial_onto_current():
    current = appmod.AppConfig().model_dump()
    merged = appmod._merge_config(current, {"model": "sonnet", "max_decisions": 50})
    assert merged["model"] == "sonnet"
    assert merged["max_decisions"] == 50
    # untouched fields keep their current values
    assert merged["control"] == current["control"]


def test_merge_config_rejects_unknown_keys():
    with pytest.raises(ValueError):
        appmod._merge_config(appmod.AppConfig().model_dump(), {"bogus": 1})


def test_merge_config_rejects_bad_control():
    with pytest.raises(ValueError):
        appmod._merge_config(appmod.AppConfig().model_dump(), {"control": "yolo"})


def test_merge_config_rejects_bad_backend():
    with pytest.raises(ValueError):
        appmod._merge_config(appmod.AppConfig().model_dump(), {"backend": "evilcorp"})


# --- read-when-missing returns defaults ------------------------------------
def test_read_config_defaults_when_missing(runs_dir):
    cfg = appmod._read_config()
    assert cfg["control"] == "approval"
    assert cfg["backend"] == "claude"
    assert cfg["require_authorization"] is True
    assert cfg["allow_rules"] == []
    assert cfg["deny_rules"] == []
    # noisy_rules seed with the curated IDS-noisy defaults (PP-D20)
    assert cfg["noisy_rules"] == appmod.DEFAULT_NOISY_RULES
    assert cfg["noisy_rules"]  # non-empty


def test_config_accepts_stealth_control(client, runs_dir):
    r = client.put("/api/config", json={"control": "stealth"})
    assert r.status_code == 200, r.text
    assert client.get("/api/config").json()["control"] == "stealth"


# --- endpoints: round-trip + validation ------------------------------------
def test_get_config_returns_defaults(client, runs_dir):
    cfg = client.get("/api/config").json()
    assert cfg["control"] == "approval"
    assert cfg["executor_max_turns"] == 20


def test_put_config_round_trips(client, runs_dir):
    r = client.put(
        "/api/config",
        json={"model": "sonnet", "out_of_scope": "prod", "deny_rules": ["rm -rf*"]},
    )
    assert r.status_code == 200, r.text
    assert r.json()["model"] == "sonnet"
    # persisted to disk
    cfgp = runs_dir.parent / "pwnpilot.config.json"
    stored = json.loads(cfgp.read_text())
    assert stored["model"] == "sonnet"
    assert stored["deny_rules"] == ["rm -rf*"]
    # and reads back
    back = client.get("/api/config").json()
    assert back["model"] == "sonnet"
    assert back["out_of_scope"] == "prod"
    assert back["deny_rules"] == ["rm -rf*"]
    # unspecified fields remain defaults
    assert back["control"] == "approval"


def test_put_config_rejects_bad_control(client, runs_dir):
    r = client.put("/api/config", json={"control": "yolo"})
    assert r.status_code == 422


def test_put_config_rejects_unknown_key(client, runs_dir):
    r = client.put("/api/config", json={"bogus": True})
    assert r.status_code == 422


def test_config_path_respects_env_override(tmp_path, monkeypatch):
    override = tmp_path / "custom.config.json"
    monkeypatch.setenv("PWNPILOT_CONFIG_FILE", str(override))
    assert appmod._config_path() == override


# --- PP review fix: one bad field must not discard the rest ----------------
def test_read_config_keeps_valid_fields_when_one_invalid(runs_dir):
    p = appmod._config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(
        json.dumps({"control": "bogus", "out_of_scope": "10.0.0.5", "max_decisions": 7}),
        encoding="utf-8",
    )
    cfg = appmod._read_config()
    assert cfg["control"] == "approval"       # invalid field reverts to default
    assert cfg["out_of_scope"] == "10.0.0.5"  # valid fields preserved
    assert cfg["max_decisions"] == 7
