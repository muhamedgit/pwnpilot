"""VPN import / auto-connect / credentials / iface detection tests (SENT-47/48/49).

Fully offline: subprocess is mocked, configs live under a temp dir.
"""

from __future__ import annotations

import json
import os
import types
from pathlib import Path

import app as appmod
import pytest

SAMPLE_OVPN = (
    "client\n"
    "dev tun\n"
    "proto udp\n"
    "remote vpn.example.com 1194\n"
    "<ca>\n-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n</ca>\n"
)
BARE_AUTH = SAMPLE_OVPN + "auth-user-pass\n"
INLINE_AUTH = SAMPLE_OVPN + "<auth-user-pass>\nuser\nhunter2\n</auth-user-pass>\n"


@pytest.fixture(autouse=True)
def _reset_vpn():
    appmod._vpn_proc = None
    appmod._vpn_meta = {"config": None, "since": None}
    appmod._sudo_ready_cache = {"value": None, "at": 0.0}
    yield
    appmod._vpn_proc = None
    appmod._vpn_meta = {"config": None, "since": None}
    appmod._sudo_ready_cache = {"value": None, "at": 0.0}


def _ns(returncode=0, stdout=""):
    return types.SimpleNamespace(returncode=returncode, stdout=stdout, stderr="")


# ----------------------- tunnel iface auto-detect (SENT-49) -----------------------
def _ip_json(*ifaces):
    return json.dumps(
        [
            {"ifname": n, "addr_info": [{"family": "inet", "local": ip}] if ip else []}
            for n, ip in ifaces
        ]
    )


@pytest.fixture
def no_env(monkeypatch):
    monkeypatch.delenv("PWNPILOT_VPN_IFACE", raising=False)
    monkeypatch.delenv("VPN_IFACE", raising=False)


def test_detect_picks_tunnel_with_ip(monkeypatch, no_env):
    out = _ip_json(("lo", "127.0.0.1"), ("eth0", "172.20.0.2"), ("tun1", "10.8.0.5"))
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, out))
    assert appmod._detect_tunnel_iface() == "tun1"
    out = _ip_json(("eth0", "172.20.0.2"), ("tun0", None), ("wg0", "10.6.0.2"))
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, out))
    assert appmod._detect_tunnel_iface() == "wg0"


def test_detect_none_when_no_tunnel(monkeypatch, no_env):
    out = _ip_json(("lo", "127.0.0.1"), ("eth0", "172.20.0.2"), ("tun0", None))
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, out))
    assert appmod._detect_tunnel_iface() is None
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(1, ""))
    assert appmod._detect_tunnel_iface() is None


def test_detect_honours_env_override(monkeypatch):
    monkeypatch.setenv("PWNPILOT_VPN_IFACE", "tun7")
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: pytest.fail("no probe"))
    assert appmod._detect_tunnel_iface() == "tun7"


def test_status_uses_detected_iface(monkeypatch):
    monkeypatch.setattr(appmod, "_detect_tunnel_iface", lambda: "tun3")
    seen = []
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: seen.append(iface) or "10.8.0.9")
    monkeypatch.setattr(appmod, "_openvpn_alive", lambda: True)
    monkeypatch.setattr(appmod, "_sudo_ready", lambda: True)
    st = appmod._vpn_status()
    assert seen == ["tun3"] and st["iface"] == "tun3" and st["state"] == "connected"


# ----------------------------- connection state (SENT-47) -----------------------------
def _status(monkeypatch, ip, alive, tail, config="thm.ovpn"):
    monkeypatch.setattr(appmod, "_detect_tunnel_iface", lambda: None)
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: ip)
    monkeypatch.setattr(appmod, "_openvpn_alive", lambda: alive)
    monkeypatch.setattr(appmod, "_sudo_ready", lambda: True)
    monkeypatch.setattr(appmod, "_vpn_log_tail", lambda n=12: tail)
    appmod._vpn_meta = {"config": config, "since": 1.0}
    return appmod._vpn_status()


def test_state_connected(monkeypatch):
    st = _status(monkeypatch, "10.8.0.5", True, [])
    assert st["state"] == "connected" and st["connected"] is True and st["tun_ip"] == "10.8.0.5"


def test_state_connecting(monkeypatch):
    st = _status(monkeypatch, None, True, ["TLS: Initial packet"])
    assert st["state"] == "connecting" and st["connected"] is False


def test_state_failed_auth(monkeypatch):
    st = _status(monkeypatch, None, True, ["AUTH: Received control message: AUTH_FAILED"])
    assert st["state"] == "failed"
    assert st["detail"] == "Authentication failed — check credentials"


def test_state_failed_exit_without_ip(monkeypatch):
    st = _status(monkeypatch, None, False, ["a", "Exiting due to fatal error"])
    assert st["state"] == "failed" and "fatal" in st["detail"]


def test_state_down(monkeypatch):
    st = _status(monkeypatch, None, False, [], config=None)
    assert st["state"] == "down" and st["detail"] is None


def test_import_autoconnect(client, monkeypatch):
    monkeypatch.setattr(appmod, "_openvpn_installed", lambda: True)
    monkeypatch.setattr(appmod, "_detect_tunnel_iface", lambda: None)
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: None)
    monkeypatch.setattr(appmod, "_sudo_ready", lambda: True)
    monkeypatch.setattr(appmod, "_openvpn_alive", lambda: True)
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, "[]"))
    launched = []

    class FakePopen:
        def __init__(self, argv, **k):
            launched.append(argv)

        def terminate(self):
            pass

    monkeypatch.setattr(appmod.subprocess, "Popen", FakePopen)
    r = client.post("/api/vpn/import", json={"name": "thm", "content": SAMPLE_OVPN})
    j = r.json()
    assert r.status_code == 200 and j["saved"] == "thm.ovpn" and j["needs_credentials"] is False
    assert len(launched) == 1 and j["status"]["state"] == "connecting"
    launched.clear()
    r = client.post(
        "/api/vpn/import", json={"name": "b.ovpn", "content": SAMPLE_OVPN, "autoConnect": False}
    )
    assert r.status_code == 200 and launched == []
    assert client.post("/api/vpn/import", json={"name": "x", "content": "junk"}).status_code == 422


# ----------------------------- credentials (SENT-48) -----------------------------
def test_needs_credentials_detection():
    assert appmod._ovpn_needs_credentials(BARE_AUTH) is True
    assert appmod._ovpn_needs_credentials(INLINE_AUTH) is False
    assert appmod._ovpn_needs_credentials(SAMPLE_OVPN) is False
    assert appmod._ovpn_needs_credentials(SAMPLE_OVPN + "auth-user-pass creds.txt\n") is False
    assert appmod._ovpn_needs_credentials(SAMPLE_OVPN + "# auth-user-pass\n") is False


def test_import_needs_credentials_does_not_connect(client, monkeypatch):
    monkeypatch.setattr(
        appmod, "_vpn_connect", lambda name: pytest.fail("must not connect without creds")
    )
    r = client.post("/api/vpn/import", json={"name": "u.ovpn", "content": BARE_AUTH})
    assert r.status_code == 200
    assert r.json() == {"needs_credentials": True, "saved": "u.ovpn"}
    assert client.get("/api/vpn/configs").json()["credentials"] == {"u.ovpn": False}


def test_import_with_credentials_writes_sidecar(client, monkeypatch):
    monkeypatch.setattr(appmod, "_vpn_connect", lambda name: None)
    monkeypatch.setattr(appmod, "_detect_tunnel_iface", lambda: None)
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: None)
    monkeypatch.setattr(appmod, "_openvpn_alive", lambda: False)
    monkeypatch.setattr(appmod, "_sudo_ready", lambda: True)
    r = client.post(
        "/api/vpn/import",
        json={"name": "u.ovpn", "content": BARE_AUTH, "username": "alice", "password": "s3cret"},
    )
    assert r.status_code == 200 and r.json()["needs_credentials"] is False
    auth = appmod._vpn_auth_path("u.ovpn")
    assert auth.read_text() == "alice\ns3cret\n"
    if os.name == "posix":
        assert (auth.stat().st_mode & 0o777) == 0o600
    argv = appmod._openvpn_argv(appmod._vpn_config_path("u.ovpn"), Path("/tmp/l.log"))
    assert argv[-2:] == ["--auth-user-pass", str(auth)]
    assert client.get("/api/vpn/configs").json()["credentials"] == {"u.ovpn": True}
    # secrets never leak into the response body or the log tail
    assert "s3cret" not in r.text and "alice" not in r.text
    assert all("s3cret" not in ln for ln in appmod._vpn_log_tail())


def test_argv_without_sidecar_has_no_auth(runs_dir):
    appmod._save_vpn_config("p.ovpn", SAMPLE_OVPN.encode())
    argv = appmod._openvpn_argv(appmod._vpn_config_path("p.ovpn"), Path("/tmp/l.log"))
    assert "--auth-user-pass" not in argv


def test_delete_removes_sidecar_and_clear_endpoint(client):
    appmod._save_vpn_config("u.ovpn", BARE_AUTH.encode())
    appmod._save_vpn_credentials("u.ovpn", "alice", "s3cret")
    assert client.delete("/api/vpn/configs/u.ovpn/credentials").status_code == 200
    assert not appmod._vpn_auth_path("u.ovpn").exists()
    appmod._save_vpn_credentials("u.ovpn", "alice", "s3cret")
    assert client.delete("/api/vpn/configs/u.ovpn").status_code == 200
    assert not appmod._vpn_auth_path("u.ovpn").exists()


def test_credentials_reject_newlines(runs_dir):
    with pytest.raises(ValueError):
        appmod._save_vpn_credentials("u.ovpn", "al\nice", "pw")


def test_put_credentials_endpoint(client):
    appmod._save_vpn_config("u.ovpn", BARE_AUTH.encode())
    r = client.put("/api/vpn/configs/u.ovpn/credentials", json={"username": "a", "password": "b"})
    assert r.status_code == 200 and appmod._vpn_has_credentials("u.ovpn")
    r = client.put(
        "/api/vpn/configs/nope.ovpn/credentials", json={"username": "a", "password": "b"}
    )
    assert r.status_code == 422
