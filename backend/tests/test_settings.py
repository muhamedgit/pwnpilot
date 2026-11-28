"""PP-07 — provider settings: masked reads, non-clobbering .env writes, auth status."""

from __future__ import annotations

import app as appmod
import pytest


@pytest.fixture
def env_file(tmp_path, monkeypatch):
    p = tmp_path / ".env"
    monkeypatch.setattr(appmod, "ENV_FILE", p)
    return p


def test_get_settings_masks_keys(client, env_file):
    env_file.write_text("OPENAI_API_KEY=sk-secret-1234567890\nUNRELATED=keepme\n")
    s = client.get("/api/settings").json()
    openai = s["providers"]["openai"]
    assert openai["set"] is True
    # the raw secret must never be returned
    assert "sk-secret-1234567890" not in str(s)
    assert openai["masked"] and openai["masked"] != "sk-secret-1234567890"


def test_get_settings_reports_unset_provider(client, env_file):
    env_file.write_text("")
    s = client.get("/api/settings").json()
    assert s["providers"]["anthropic"]["set"] is False
    assert s["providers"]["anthropic"]["masked"] is None


def test_put_settings_updates_without_clobbering(client, env_file):
    env_file.write_text("OPENAI_API_KEY=old\nUNRELATED=keepme\n")
    r = client.put(
        "/api/settings",
        json={"providers": {"anthropic": "sk-ant-new"}, "reasoning_model": "gpt-4o"},
    )
    assert r.status_code == 200, r.text
    text = env_file.read_text()
    assert "UNRELATED=keepme" in text  # untouched
    assert "OPENAI_API_KEY=old" in text  # untouched
    assert "sk-ant-new" in text  # written
    assert "gpt-4o" in text  # model persisted
    # GET still masks
    s = client.get("/api/settings").json()
    assert s["providers"]["anthropic"]["set"] is True
    assert "sk-ant-new" not in str(s)
    assert s["reasoning_model"] == "gpt-4o"


def test_put_empty_value_does_not_overwrite(client, env_file):
    env_file.write_text("OPENAI_API_KEY=keepme\n")
    client.put("/api/settings", json={"providers": {"openai": ""}})
    assert "OPENAI_API_KEY=keepme" in env_file.read_text()


def test_auth_status_surfaced(client, env_file, monkeypatch):
    monkeypatch.setattr(appmod, "_cli_authenticated", lambda name: name == "claude")
    s = client.get("/api/settings").json()
    assert s["auth"]["claude"] is True
    assert s["auth"]["codex"] is False


# --- PP-15: quote/escape-safe .env round-trip ---
def test_env_read_strips_surrounding_quotes(client, env_file):
    env_file.write_text('OPENAI_API_KEY="sk-with space"\n')
    s = client.get("/api/settings").json()
    # masked value derives from the UNQUOTED secret (last 4 chars = "pace")
    assert s["providers"]["openai"]["masked"] == "••••pace"


def test_env_write_quotes_values_with_spaces_and_hash(client, env_file):
    env_file.write_text("")
    client.put("/api/settings", json={"reasoning_model": "gpt 4o #exp"})
    raw = env_file.read_text()
    # stored quoted so the space/# survive a re-read
    assert 'PGPT_REASONING_MODEL="gpt 4o #exp"' in raw
    s = client.get("/api/settings").json()
    assert s["reasoning_model"] == "gpt 4o #exp"


def test_env_write_does_not_clobber_quoted_unrelated_line(client, env_file):
    env_file.write_text('UNRELATED="keep me"\nOPENAI_API_KEY=old\n')
    client.put("/api/settings", json={"providers": {"anthropic": "x"}})
    assert 'UNRELATED="keep me"' in env_file.read_text()
