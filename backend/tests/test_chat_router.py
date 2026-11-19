"""PP-21 — chat provider router: backend selection, validation, back-compat.

Streaming helpers are mocked so each backend path is asserted without a real CLI
or network. Each fake yields a backend marker so the streamed body identifies the
path taken.
"""
from __future__ import annotations

import app as appmod
import pytest


# --- pure helpers ----------------------------------------------------------
def test_select_chat_backend_valid():
    assert appmod._select_chat_backend(appmod.ChatReq(messages=[], backend="local")) == "local"
    assert appmod._select_chat_backend(appmod.ChatReq(messages=[])) == "claude"  # default


def test_select_chat_backend_unknown_raises():
    with pytest.raises(ValueError):
        appmod._select_chat_backend(appmod.ChatReq(messages=[], backend="bogus"))


def test_build_chat_prompt_format():
    msgs = [appmod.ChatMsg(role="user", content="hi"), appmod.ChatMsg(role="assistant", content="yo")]
    out = appmod._build_chat_prompt(msgs)
    assert out == "User: hi\n\nAssistant: yo\n\nAssistant:"


# --- routing ---------------------------------------------------------------
@pytest.fixture
def mark_backends(monkeypatch):
    async def fake_claude(prompt, model, system, env):
        yield b"CLAUDE"

    def fake_codex(prompt, model, env):
        async def g():
            yield b"CODEX"
        return g()

    async def fake_local(base, model, messages, system):
        yield b"LOCAL"

    monkeypatch.setattr(appmod, "_stream_claude_cli", fake_claude)
    monkeypatch.setattr(appmod, "_stream_codex_cli", fake_codex)
    monkeypatch.setattr(appmod, "_stream_local_chat", fake_local)


def _post(client, backend=None):
    body = {"messages": [{"role": "user", "content": "hi"}]}
    if backend is not None:
        body["backend"] = backend
    return client.post("/api/chat", json=body)


def test_default_backend_is_claude(client, mark_backends):
    r = _post(client)
    assert r.status_code == 200
    assert r.text == "CLAUDE"


def test_routes_to_codex(client, mark_backends):
    assert _post(client, "codex").text == "CODEX"


def test_routes_to_local(client, mark_backends):
    assert _post(client, "local").text == "LOCAL"


def test_unknown_backend_422(client, mark_backends):
    assert _post(client, "bogus").status_code == 422


def test_empty_messages_422(client, mark_backends):
    assert client.post("/api/chat", json={"messages": []}).status_code == 422


def test_local_error_degrades_in_stream(client, monkeypatch):
    async def boom(base, model, messages, system):
        raise RuntimeError("no local model selected")
        yield b""  # pragma: no cover

    monkeypatch.setattr(appmod, "_stream_local_chat", boom)
    r = _post(client, "local")
    assert r.status_code == 200
    assert "local backend error" in r.text
