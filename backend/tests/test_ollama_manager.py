"""PP-20 — in-app Ollama manager API (setup + download). Ollama HTTP mocked."""

from __future__ import annotations

import json

import app as appmod


# --- status ----------------------------------------------------------------
def test_status_installed_and_running(client, monkeypatch):
    monkeypatch.setattr(appmod.shutil, "which", lambda n: "/usr/bin/ollama")
    monkeypatch.setattr(appmod, "_ollama_version", lambda t: "0.1.2")
    s = client.get("/api/local/status").json()
    assert s["installed"] is True and s["running"] is True
    assert s["version"] == "0.1.2" and s["hint"] is None


def test_status_installed_not_running(client, monkeypatch):
    monkeypatch.setattr(appmod.shutil, "which", lambda n: "/usr/bin/ollama")
    monkeypatch.setattr(appmod, "_ollama_version", lambda t: None)
    s = client.get("/api/local/status").json()
    assert s["installed"] is True and s["running"] is False
    assert "serve" in s["hint"]


def test_status_not_installed(client, monkeypatch):
    monkeypatch.setattr(appmod.shutil, "which", lambda n: None)
    monkeypatch.setattr(appmod, "_ollama_version", lambda t: None)
    s = client.get("/api/local/status").json()
    assert s["installed"] is False and s["running"] is False
    assert "Install" in s["hint"]


# --- models ----------------------------------------------------------------
def test_models_parses_tags(client, monkeypatch):
    tags = {
        "models": [
            {
                "name": "qwen2.5-coder:7b",
                "size": 4700000000,
                "modified_at": "2026-01-01",
                "details": {
                    "family": "qwen2",
                    "parameter_size": "7.6B",
                    "quantization_level": "Q4_K_M",
                },
            },
        ]
    }
    monkeypatch.setattr(appmod, "_ollama_tags", lambda t: (200, tags))
    m = client.get("/api/local/models").json()["models"]
    assert m[0]["name"] == "qwen2.5-coder:7b"
    assert m[0]["params"] == "7.6B" and m[0]["quant"] == "Q4_K_M"
    assert m[0]["size_bytes"] == 4700000000


def test_models_unreachable_503(client, monkeypatch):
    monkeypatch.setattr(appmod, "_ollama_tags", lambda t: (0, None))
    assert client.get("/api/local/models").status_code == 503


# --- pull frame mapping (pure) ---------------------------------------------
def test_map_pull_frame_derives_percent():
    f = appmod._map_pull_frame(
        {"status": "downloading", "total": 200, "completed": 50, "digest": "sha"}
    )
    assert f["percent"] == 25.0 and f["digest"] == "sha" and f["status"] == "downloading"


def test_map_pull_frame_no_total_omits_percent():
    f = appmod._map_pull_frame({"status": "verifying"})
    assert "percent" not in f and f["status"] == "verifying"


def test_map_pull_frame_error():
    f = appmod._map_pull_frame({"error": "model not found"})
    assert f == {"status": "error", "detail": "model not found"}


# --- pull endpoint ---------------------------------------------------------
def test_pull_rejects_bad_name_before_network(client, monkeypatch):
    def boom(name):
        raise AssertionError("must not reach network")  # pragma: no cover

    monkeypatch.setattr(appmod, "_ollama_pull_stream", boom)
    assert client.post("/api/local/pull", json={"name": "../etc"}).status_code == 422


def test_pull_streams_frames(client, monkeypatch):
    async def fake_stream(name):
        mapped = appmod._map_pull_frame({"status": "downloading", "total": 100, "completed": 100})
        yield (json.dumps(mapped) + "\n").encode()
        yield (json.dumps({"status": "success"}) + "\n").encode()

    monkeypatch.setattr(appmod, "_ollama_pull_stream", fake_stream)
    r = client.post("/api/local/pull", json={"name": "qwen2.5-coder:7b"})
    assert r.status_code == 200
    lines = [json.loads(x) for x in r.text.strip().splitlines()]
    assert lines[0]["percent"] == 100.0
    assert lines[-1]["status"] == "success"


# --- delete ----------------------------------------------------------------
def test_delete_ok(client, monkeypatch):
    monkeypatch.setattr(appmod, "_ollama_delete", lambda name, t: 200)
    assert client.delete("/api/local/models/qwen2.5-coder:7b").json()["ok"] is True


def test_delete_bad_name_422(client):
    assert client.delete("/api/local/models/..%2f..%2fetc").status_code in (422, 404)
