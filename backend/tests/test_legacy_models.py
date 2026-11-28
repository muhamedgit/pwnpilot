"""PP-14 — stored reasoning/parsing models reach the legacy launch/chat runtime.

The models persist in .env (PGPT_REASONING_MODEL / PGPT_PARSING_MODEL); these
tests prove they are forwarded into the launch and chat subprocess environments.
No real process is spawned.
"""

from __future__ import annotations

import app as appmod
import pytest


@pytest.fixture
def env_file(tmp_path, monkeypatch):
    p = tmp_path / ".env"
    monkeypatch.setattr(appmod, "ENV_FILE", p)
    return p


# --- pure helper -----------------------------------------------------------
def test_legacy_model_env_forwards_set_values():
    env = {appmod.REASONING_MODEL_ENV: "gpt-4o", appmod.PARSING_MODEL_ENV: "gpt-4o-mini"}
    out = appmod._legacy_model_env(env)
    assert out == {
        appmod.REASONING_MODEL_ENV: "gpt-4o",
        appmod.PARSING_MODEL_ENV: "gpt-4o-mini",
    }


def test_legacy_model_env_omits_unset_or_blank():
    assert appmod._legacy_model_env({}) == {}
    assert appmod._legacy_model_env({appmod.REASONING_MODEL_ENV: "   "}) == {}


# --- launch path -----------------------------------------------------------
def test_launch_invocation_carries_configured_models(client, runs_dir, env_file, monkeypatch):
    env_file.write_text("PGPT_REASONING_MODEL=rmodel\nPGPT_PARSING_MODEL=pmodel\n")
    captured: dict = {}

    class FakePopen:
        def __init__(self, cmd, **kw):
            self.pid = 4242
            captured["env"] = kw.get("env")

        def poll(self):
            return None

    monkeypatch.setattr(appmod.subprocess, "Popen", FakePopen)
    r = client.post("/api/launch", json={"target": "t", "goal": "g", "authorized": True})
    assert r.status_code == 200, r.text
    assert captured["env"]["PGPT_REASONING_MODEL"] == "rmodel"
    assert captured["env"]["PGPT_PARSING_MODEL"] == "pmodel"


# --- chat path -------------------------------------------------------------
class _FakeChatStdin:
    def write(self, b):
        pass

    async def drain(self):
        pass

    def close(self):
        pass


class _FakeChatStdout:
    def __aiter__(self):
        return self

    async def __anext__(self):
        raise StopAsyncIteration


class _FakeChatProc:
    def __init__(self):
        self.stdin = _FakeChatStdin()
        self.stdout = _FakeChatStdout()

    async def wait(self):
        return 0


def test_chat_invocation_carries_configured_models(client, env_file, monkeypatch):
    env_file.write_text("PGPT_REASONING_MODEL=rmodel\nPGPT_PARSING_MODEL=pmodel\n")
    captured: dict = {}

    async def fake_exec(*args, **kwargs):
        captured["env"] = kwargs.get("env")
        return _FakeChatProc()

    monkeypatch.setattr(appmod.asyncio, "create_subprocess_exec", fake_exec)
    monkeypatch.setattr(appmod, "_cli_authenticated", lambda name: True)
    r = client.post("/api/chat", json={"messages": [{"role": "user", "content": "hi"}]})
    assert r.status_code == 200, r.text
    _ = r.text  # drain the stream so gen() runs
    assert captured["env"]["PGPT_REASONING_MODEL"] == "rmodel"
    assert captured["env"]["PGPT_PARSING_MODEL"] == "pmodel"
