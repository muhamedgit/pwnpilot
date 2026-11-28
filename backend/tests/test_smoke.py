"""PP-11 — per-provider smoke-test POST /api/providers/{name}/smoke-test.

Network (legacy providers) and the CLI probe (agentic backends) are always
mocked. Asserts the {ok, latency_ms, detail} shape, timeout handling, and that a
stored key is never echoed in the response.
"""

from __future__ import annotations

import json

import app as appmod
import pytest


@pytest.fixture
def env_file(tmp_path, monkeypatch):
    p = tmp_path / ".env"
    monkeypatch.setattr(appmod, "ENV_FILE", p)
    return p


def test_legacy_smoke_ok_shape(client, env_file, monkeypatch):
    env_file.write_text("OPENAI_API_KEY=sk-distinct-999\n")
    monkeypatch.setattr(appmod, "_http_get", lambda url, headers, timeout: 200)
    r = client.post("/api/providers/openai/smoke-test")
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"ok", "latency_ms", "detail"}
    assert body["ok"] is True
    assert isinstance(body["latency_ms"], int)


def test_smoke_never_returns_key(client, env_file, monkeypatch):
    env_file.write_text("OPENAI_API_KEY=sk-distinct-999\n")
    captured: dict = {}

    def http_get(url, headers, timeout):
        captured["headers"] = headers
        return 200

    monkeypatch.setattr(appmod, "_http_get", http_get)
    r = client.post("/api/providers/openai/smoke-test")
    assert "sk-distinct-999" not in json.dumps(r.json())
    # the key goes in the request headers, never the response
    assert "sk-distinct-999" in json.dumps(captured["headers"])


def test_legacy_smoke_auth_rejected(client, env_file, monkeypatch):
    env_file.write_text("ANTHROPIC_API_KEY=bad\n")
    monkeypatch.setattr(appmod, "_http_get", lambda url, headers, timeout: 401)
    body = client.post("/api/providers/anthropic/smoke-test").json()
    assert body["ok"] is False


def test_legacy_smoke_timeout(client, env_file, monkeypatch):
    env_file.write_text("DEEPSEEK_API_KEY=k\n")

    def boom(url, headers, timeout):
        raise TimeoutError()

    monkeypatch.setattr(appmod, "_http_get", boom)
    body = client.post("/api/providers/deepseek/smoke-test").json()
    assert body["ok"] is False
    assert body["latency_ms"] is None


def test_legacy_smoke_no_key_configured(client, env_file, monkeypatch):
    env_file.write_text("")
    called = {"n": 0}

    def http_get(url, headers, timeout):
        called["n"] += 1
        return 200

    monkeypatch.setattr(appmod, "_http_get", http_get)
    body = client.post("/api/providers/openai/smoke-test").json()
    assert body["ok"] is False
    assert called["n"] == 0  # no request attempted without a key


def test_ollama_smoke_probes_without_key(client, env_file, monkeypatch):
    env_file.write_text("")  # no OLLAMA_HOST -> default localhost
    monkeypatch.setattr(appmod, "_http_get", lambda url, headers, timeout: 200)
    body = client.post("/api/providers/ollama/smoke-test").json()
    assert body["ok"] is True


def test_agentic_smoke_reuses_cli_auth(client, runs_dir, monkeypatch):
    monkeypatch.setattr(appmod, "_cli_authenticated", lambda name: name == "claude")
    assert client.post("/api/providers/claude/smoke-test").json()["ok"] is True
    assert client.post("/api/providers/codex/smoke-test").json()["ok"] is False


def test_smoke_unknown_provider_404(client):
    assert client.post("/api/providers/bogus/smoke-test").status_code == 404
