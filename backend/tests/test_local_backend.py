"""PP-19 — OpenAI-compatible local backend abstraction.

Covers the pure payload/SSE helpers, the async streamer (httpx mocked with a
dependency-free fake client), the local-only base-URL validator, and the
/api/providers/local/smoke-test + /api/settings surfaces. No real network.
"""

from __future__ import annotations

import asyncio

import app as appmod
import httpx
import pytest


# --- pure helpers ----------------------------------------------------------
def test_local_chat_payload_prepends_system_only_when_set():
    msgs = [{"role": "user", "content": "hi"}]
    with_sys = appmod._local_chat_payload(msgs, "m", "SYS", stream=True)
    assert with_sys["messages"][0] == {"role": "system", "content": "SYS"}
    assert with_sys["model"] == "m" and with_sys["stream"] is True
    without = appmod._local_chat_payload(msgs, "m", None)
    assert without["messages"][0]["role"] == "user"


def test_local_chat_payload_role_mapping():
    msgs = [
        {"role": "user", "content": "a"},
        {"role": "assistant", "content": "b"},
        {"role": "weird", "content": "c"},  # non-assistant -> user
    ]
    out = appmod._local_chat_payload(msgs, "m", None)
    assert [x["role"] for x in out["messages"]] == ["user", "assistant", "user"]


@pytest.mark.parametrize(
    "line,expected",
    [
        ('data: {"choices":[{"delta":{"content":"hel"}}]}', "hel"),
        ('data: {"choices":[{"delta":{"role":"assistant"}}]}', None),  # role-only
        ("data: [DONE]", None),
        ("data: {not json", None),
        (": keep-alive", None),
        ("", None),
        ('data: {"choices":[]}', None),
    ],
)
def test_parse_openai_sse_line(line, expected):
    assert appmod._parse_openai_sse_line(line) == expected


# --- fake httpx client -----------------------------------------------------
class _FakeStreamResp:
    def __init__(self, status_code=200, lines=None, body=b"", enter_exc=None):
        self.status_code = status_code
        self._lines = lines or []
        self._body = body
        self._enter_exc = enter_exc

    async def __aenter__(self):
        if self._enter_exc:
            raise self._enter_exc
        return self

    async def __aexit__(self, *a):
        return False

    async def aiter_lines(self):
        for ln in self._lines:
            yield ln

    async def aread(self):
        return self._body


class _FakeClient:
    def __init__(self, resp, **kw):
        self._resp = resp

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    def stream(self, method, url, **kw):
        return self._resp


def _patch_httpx(monkeypatch, resp):
    monkeypatch.setattr(appmod.httpx, "AsyncClient", lambda **kw: _FakeClient(resp))


async def _collect(agen):
    return b"".join([c async for c in agen])


# --- async streamer --------------------------------------------------------
def test_stream_local_chat_concatenates_deltas(monkeypatch):
    lines = [
        'data: {"choices":[{"delta":{"content":"Hel"}}]}',
        'data: {"choices":[{"delta":{"content":"lo"}}]}',
        "data: [DONE]",
    ]
    _patch_httpx(monkeypatch, _FakeStreamResp(200, lines))
    out = asyncio.run(
        _collect(appmod._stream_local_chat("http://127.0.0.1:11434/v1", "m", [], None))
    )
    assert out == b"Hello"


def test_stream_local_chat_raises_on_http_500(monkeypatch):
    _patch_httpx(monkeypatch, _FakeStreamResp(500, body=b"boom"))
    with pytest.raises(RuntimeError) as e:
        asyncio.run(_collect(appmod._stream_local_chat("http://127.0.0.1:11434/v1", "m", [], None)))
    assert "500" in str(e.value)


def test_stream_local_chat_raises_cleanly_on_connect_error(monkeypatch):
    resp = _FakeStreamResp(enter_exc=httpx.ConnectError("refused"))
    _patch_httpx(monkeypatch, resp)
    with pytest.raises(RuntimeError) as e:
        asyncio.run(_collect(appmod._stream_local_chat("http://127.0.0.1:11434/v1", "m", [], None)))
    assert "unreachable" in str(e.value)


def test_stream_local_chat_distinguishes_midstream_failure(monkeypatch):
    # reached the server but the stream failed (not a connect error)
    resp = _FakeStreamResp(enter_exc=httpx.ReadError("dropped"))
    _patch_httpx(monkeypatch, resp)
    with pytest.raises(RuntimeError) as e:
        asyncio.run(_collect(appmod._stream_local_chat("http://127.0.0.1:11434/v1", "m", [], None)))
    assert "connection failed" in str(e.value)


def test_stream_local_chat_requires_model():
    with pytest.raises(RuntimeError):
        asyncio.run(_collect(appmod._stream_local_chat("http://127.0.0.1:11434/v1", "", [], None)))


# --- local-only base-URL validator ----------------------------------------
@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:11434/v1",
        "http://localhost:1234/v1",
        "http://192.168.1.50:11434/v1",
        "http://10.0.0.5:8080/v1",
        "http://ollama:11434/v1",  # single-label container name
    ],
)
def test_local_base_url_accepts_local(url):
    cfg = appmod.AppConfig(local_base_url=url)
    assert cfg.local_base_url == url.rstrip("/")


@pytest.mark.parametrize(
    "url",
    [
        "http://evil.example.com/v1",
        "https://api.openai.com/v1",
        "ftp://127.0.0.1/v1",
        "",
    ],
)
def test_local_base_url_rejects_public_or_bad(url):
    with pytest.raises(ValueError):
        appmod.AppConfig(local_base_url=url)


def test_is_local_endpoint_helper():
    assert appmod._is_local_endpoint("http://127.0.0.1:11434/v1") is True
    assert appmod._is_local_endpoint("http://8.8.8.8/v1") is False
    assert appmod._is_local_endpoint("not a url") is False


# --- routes ----------------------------------------------------------------
def test_local_smoke_test_shape_ok(client, monkeypatch):
    monkeypatch.setattr(appmod, "_http_get", lambda url, headers, timeout: 200)
    r = client.post("/api/providers/local/smoke-test")
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"ok", "latency_ms", "detail"}
    assert body["ok"] is True
    assert "reachable" in body["detail"]


def test_local_smoke_test_unreachable(client, monkeypatch):
    def boom(url, headers, timeout):
        raise OSError("refused")

    monkeypatch.setattr(appmod, "_http_get", boom)
    r = client.post("/api/providers/local/smoke-test")
    assert r.json()["ok"] is False


def test_settings_includes_local(client, monkeypatch):
    monkeypatch.setattr(appmod, "_http_get", lambda url, headers, timeout: 200)
    r = client.get("/api/settings")
    assert r.status_code == 200
    local = r.json()["local"]
    assert set(local) == {"reachable", "base_url", "model"}
    assert local["reachable"] is True
    assert local["base_url"].endswith("/v1")
