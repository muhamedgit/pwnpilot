"""PP-22 — chat thread persistence: CRUD, title derivation, /api/chat persistence.

Threads live under {runs parent}/chats (the runs_dir fixture relocates it), so
these exercise real files. Streaming backends are mocked.
"""

from __future__ import annotations

import app as appmod


def test_create_list_get_roundtrip(client):
    created = client.post("/api/chats", json={"title": "First", "backend": "local"}).json()
    cid = created["id"]
    assert cid.startswith("chat-")
    assert created["messages"] == [] and created["backend"] == "local"

    listed = client.get("/api/chats").json()["chats"]
    assert any(c["id"] == cid and c["title"] == "First" for c in listed)

    got = client.get(f"/api/chats/{cid}").json()
    assert got["id"] == cid and got["title"] == "First"


def test_get_missing_404(client):
    assert client.get("/api/chats/chat-nope").status_code == 404


def test_rename(client):
    cid = client.post("/api/chats", json={}).json()["id"]
    r = client.patch(f"/api/chats/{cid}", json={"title": "Renamed"})
    assert r.status_code == 200 and r.json()["title"] == "Renamed"
    assert client.get(f"/api/chats/{cid}").json()["title"] == "Renamed"


def test_delete(client):
    cid = client.post("/api/chats", json={}).json()["id"]
    assert client.delete(f"/api/chats/{cid}").json()["ok"] is True
    assert client.get(f"/api/chats/{cid}").status_code == 404


def test_delete_missing_is_ok(client):
    # deleting a valid-but-absent id is idempotent; a bad id is rejected
    assert client.delete("/api/chats/chat-absent").json()["ok"] is True


def test_traversal_id_rejected(client):
    assert client.get("/api/chats/..%2f..%2fetc%2fpasswd").status_code in (404, 400)
    assert appmod._read_thread("../x") is None
    assert appmod._valid_chat_id("../x") is False


def test_list_ordered_by_updated_desc(client):
    c1 = client.post("/api/chats", json={"title": "one"}).json()["id"]
    client.post("/api/chats", json={"title": "two"}).json()
    # bump c1's updated so it sorts first
    client.patch(f"/api/chats/{c1}", json={"title": "one-bumped"})
    listed = client.get("/api/chats").json()["chats"]
    assert listed[0]["id"] == c1


def test_chat_persists_user_and_assistant(client, monkeypatch):
    async def fake_claude(prompt, model, system, env):
        yield b"ANSWER42"

    monkeypatch.setattr(appmod, "_stream_claude_cli", fake_claude)
    monkeypatch.setattr(appmod, "_cli_authenticated", lambda name: True)
    cid = client.post("/api/chats", json={}).json()["id"]

    r = client.post(
        "/api/chat",
        json={"thread_id": cid, "messages": [{"role": "user", "content": "whoami?"}]},
    )
    assert r.status_code == 200 and r.text == "ANSWER42"

    # re-read (simulates a reload): both turns persisted, title derived
    thread = client.get(f"/api/chats/{cid}").json()
    roles = [(m["role"], m["content"]) for m in thread["messages"]]
    assert roles == [("user", "whoami?"), ("assistant", "ANSWER42")]
    assert thread["title"] == "whoami?"


def test_chat_without_thread_is_stateless(client, monkeypatch):
    async def fake_claude(prompt, model, system, env):
        yield b"X"

    monkeypatch.setattr(appmod, "_stream_claude_cli", fake_claude)
    monkeypatch.setattr(appmod, "_cli_authenticated", lambda name: True)
    r = client.post("/api/chat", json={"messages": [{"role": "user", "content": "hi"}]})
    assert r.status_code == 200 and r.text == "X"
    assert client.get("/api/chats").json()["chats"] == []
