"""VPN manager tests — fully offline.

Never installs or runs openvpn, never touches the network: subprocess is mocked and
every .ovpn lives under a temp dir. Same safety contract as the rest of the suite.
"""

from __future__ import annotations

import os
import time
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


@pytest.fixture(autouse=True)
def _reset_vpn():
    appmod._vpn_proc = None
    appmod._vpn_meta = {"config": None, "since": None}
    appmod._vpn_last_disconnect = 0.0
    appmod._sudo_ready_cache = {"value": None, "at": 0.0}
    yield
    appmod._vpn_proc = None
    appmod._vpn_meta = {"config": None, "since": None}
    appmod._vpn_last_disconnect = 0.0
    appmod._sudo_ready_cache = {"value": None, "at": 0.0}


def _ns(returncode=0, stdout=""):
    return types.SimpleNamespace(returncode=returncode, stdout=stdout)


# ----------------------------- config store -----------------------------
def test_save_list_delete(runs_dir):
    name = appmod._save_vpn_config("thm.ovpn", SAMPLE_OVPN.encode())
    assert name == "thm.ovpn"
    assert appmod._list_vpn_configs() == ["thm.ovpn"]
    p = appmod._vpn_config_path("thm.ovpn")
    assert p.exists()
    if os.name == "posix":
        assert (p.stat().st_mode & 0o777) == 0o600
    p.unlink()
    assert appmod._list_vpn_configs() == []


def test_save_appends_extension(runs_dir):
    assert appmod._save_vpn_config("htb", SAMPLE_OVPN.encode()) == "htb.ovpn"


def test_save_rejects_non_ovpn_content(runs_dir):
    with pytest.raises(ValueError):
        appmod._save_vpn_config("bad.ovpn", b"just some random text\nnot a vpn\n")


def test_save_rejects_too_large(runs_dir):
    blob = b"remote x\n" + b"A" * (appmod._MAX_OVPN_BYTES + 1)
    with pytest.raises(ValueError):
        appmod._save_vpn_config("big.ovpn", blob)


def test_config_path_rejects_traversal(runs_dir):
    for bad in ["../evil.ovpn", "a/b.ovpn", "evil", "/etc/passwd", ".ovpn"]:
        with pytest.raises(ValueError):
            appmod._vpn_config_path(bad)


# ----------------------------- argv / parsing -----------------------------
def test_openvpn_argv_shape():
    argv = appmod._openvpn_argv(Path("/tmp/x.ovpn"), Path("/tmp/l.log"))
    assert argv[:2] == ["sudo", "-n"]
    assert appmod.OPENVPN_BIN in argv
    assert "--config" in argv and "--daemon" in argv


def test_tun_ip_parses(monkeypatch):
    sample = '[{"ifname":"tun0","addr_info":[{"family":"inet","local":"10.8.0.5"}]}]'
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, sample))
    assert appmod._tun_ip("tun0") == "10.8.0.5"


def test_tun_ip_none_when_down(monkeypatch):
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(1, ""))
    assert appmod._tun_ip("tun0") is None


# --------------------------- scoped-sudo readiness (SENT-35) ---------------------------
def test_sudo_ready_true_when_rule_present(monkeypatch):
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, ""))
    assert appmod._sudo_ready() is True


def test_sudo_ready_false_when_rule_absent(monkeypatch):
    # `sudo -n -l <bin>` exits non-zero when no rule permits the command.
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(1, ""))
    assert appmod._sudo_ready() is False


def test_sudo_ready_false_and_caches_on_error(monkeypatch):
    calls = {"n": 0}

    def boom(*a, **k):
        calls["n"] += 1
        raise FileNotFoundError("sudo")

    monkeypatch.setattr(appmod.subprocess, "run", boom)
    assert appmod._sudo_ready() is False
    # a second call within the TTL is served from cache — no second subprocess call
    assert appmod._sudo_ready() is False
    assert calls["n"] == 1


def test_status_reports_sudo_ready(client, monkeypatch):
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: None)
    monkeypatch.setattr(appmod, "_openvpn_installed", lambda: True)
    monkeypatch.setattr(appmod, "_sudo_ready", lambda: False)
    st = client.get("/api/vpn/status").json()
    assert st["installed"] is True and st["sudo_ready"] is False


# ----------------------------- connect / disconnect -----------------------------
def test_connect_spawns_openvpn(runs_dir, monkeypatch):
    appmod._save_vpn_config("thm.ovpn", SAMPLE_OVPN.encode())
    monkeypatch.setattr(appmod, "_openvpn_installed", lambda: True)
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, "[]"))
    captured: dict = {}

    class FakePopen:
        def __init__(self, argv, **kw):
            captured["argv"] = argv
            captured["kw"] = kw
            self.pid = 999

        def terminate(self):
            pass

    monkeypatch.setattr(appmod.subprocess, "Popen", FakePopen)
    appmod._vpn_connect("thm.ovpn")
    assert captured["argv"][2] == appmod.OPENVPN_BIN
    assert "thm.ovpn" in " ".join(captured["argv"])
    assert captured["kw"].get("start_new_session") is True
    assert appmod._vpn_meta["config"] == "thm.ovpn"


def test_connect_requires_install(runs_dir, monkeypatch):
    monkeypatch.setattr(appmod, "_openvpn_installed", lambda: False)
    with pytest.raises(ValueError):
        appmod._vpn_connect("thm.ovpn")


def test_connect_missing_config(runs_dir, monkeypatch):
    monkeypatch.setattr(appmod, "_openvpn_installed", lambda: True)
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, "[]"))
    with pytest.raises(ValueError):
        appmod._vpn_connect("nope.ovpn")


def test_disconnect_clears_state(runs_dir, monkeypatch):
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, ""))
    appmod._vpn_meta = {"config": "x.ovpn", "since": 1.0}
    assert appmod._vpn_disconnect()["ok"] is True
    assert appmod._vpn_meta["config"] is None


# ----------------------------- endpoints -----------------------------
def test_vpn_endpoints_flow(client, monkeypatch):
    r = client.post("/api/vpn/upload", json={"name": "thm.ovpn", "content": SAMPLE_OVPN})
    assert r.status_code == 200 and r.json()["name"] == "thm.ovpn"

    assert client.get("/api/vpn/configs").json()["configs"] == ["thm.ovpn"]

    # keep the status probe offline — don't shell out to a real `sudo`
    monkeypatch.setattr(appmod, "_sudo_ready", lambda: False)
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: None)
    assert client.get("/api/vpn/status").json()["connected"] is False

    monkeypatch.setattr(appmod, "_openvpn_installed", lambda: True)
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, "[]"))

    class FakePopen:
        def __init__(self, *a, **k):
            self.pid = 1

        def terminate(self):
            pass

    monkeypatch.setattr(appmod.subprocess, "Popen", FakePopen)
    assert client.post("/api/vpn/connect", json={"name": "thm.ovpn"}).status_code == 200
    assert appmod._vpn_meta["config"] == "thm.ovpn"

    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: "10.8.0.5")
    st = client.get("/api/vpn/status").json()
    assert st["connected"] is True and st["tun_ip"] == "10.8.0.5"

    assert client.post("/api/vpn/disconnect").status_code == 200
    assert client.delete("/api/vpn/configs/thm.ovpn").status_code == 200
    assert client.get("/api/vpn/configs").json()["configs"] == []


def test_upload_rejects_junk(client):
    r = client.post("/api/vpn/upload", json={"name": "x.ovpn", "content": "hello world"})
    assert r.status_code == 422


def test_connect_unknown_config_422(client, monkeypatch):
    monkeypatch.setattr(appmod, "_openvpn_installed", lambda: True)
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, "[]"))
    assert client.post("/api/vpn/connect", json={"name": "nope.ovpn"}).status_code == 422


# ----------------------------- reachability (VPN-07) -----------------------------
def _reach_ns(returncode=0, stdout="", stderr=""):
    return types.SimpleNamespace(returncode=returncode, stdout=stdout, stderr=stderr)


def test_reachable_ping_when_up(monkeypatch):
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: "10.8.0.5")
    captured: dict = {}

    def fake_run(argv, *a, **k):
        captured["argv"] = argv
        return _reach_ns(0, "1 received")

    monkeypatch.setattr(appmod.subprocess, "run", fake_run)
    res = appmod._vpn_reachable("10.10.10.5")
    assert res["reachable"] is True
    assert res["method"] == "ping"
    assert res["latency_ms"] is not None
    # Rides the tunnel interface and never touches a shell.
    assert captured["argv"][0] == "ping" and "-I" in captured["argv"]
    assert appmod.VPN_IFACE in captured["argv"]
    assert "10.10.10.5" in captured["argv"]


def test_reachable_tcp_when_port_given(monkeypatch):
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: "10.8.0.5")
    captured: dict = {}

    def fake_run(argv, *a, **k):
        captured["argv"] = argv
        return _reach_ns(0)

    monkeypatch.setattr(appmod.subprocess, "run", fake_run)
    res = appmod._vpn_reachable("target.thm", 80)
    assert res["reachable"] is True and res["method"] == "tcp"
    assert captured["argv"][0] == "nc" and "80" in captured["argv"]


def test_reachable_false_on_nonzero(monkeypatch):
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: "10.8.0.5")
    monkeypatch.setattr(
        appmod.subprocess, "run", lambda *a, **k: _reach_ns(1, "", "100% packet loss")
    )
    res = appmod._vpn_reachable("10.10.10.5")
    assert res["reachable"] is False
    assert res["latency_ms"] is None
    assert "packet loss" in res["detail"]


def test_reachable_requires_tunnel(monkeypatch):
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: None)
    with pytest.raises(ValueError):
        appmod._vpn_reachable("10.10.10.5")


def test_reachable_rejects_bad_host(monkeypatch):
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: "10.8.0.5")
    for bad in ["", "a b", "x;rm -rf /", "-oProxyCommand", "a|b"]:
        with pytest.raises(ValueError):
            appmod._vpn_reachable(bad)


def test_reachable_rejects_bad_port(monkeypatch):
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: "10.8.0.5")
    for bad in [0, 70000, -1]:
        with pytest.raises(ValueError):
            appmod._vpn_reachable("10.10.10.5", bad)


def test_reachable_endpoint(client, monkeypatch):
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: "10.8.0.5")
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _reach_ns(0, "ok"))
    r = client.post("/api/vpn/reachable", json={"host": "10.10.10.5", "port": 443})
    assert r.status_code == 200 and r.json()["reachable"] is True

    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: None)
    r2 = client.post("/api/vpn/reachable", json={"host": "10.10.10.5"})
    assert r2.status_code == 422


def _fake_lingering_daemon(monkeypatch):
    monkeypatch.setattr(appmod, "_openvpn_alive", lambda: True)
    monkeypatch.setattr(appmod, "_tun_ip", lambda iface=None: "10.8.0.5")
    monkeypatch.setattr(appmod, "_detect_tunnel_iface", lambda: "tun0")
    monkeypatch.setattr(appmod, "_openvpn_installed", lambda: True)
    monkeypatch.setattr(appmod, "_sudo_ready", lambda: True)


def test_status_down_immediately_after_disconnect(monkeypatch):
    _fake_lingering_daemon(monkeypatch)
    appmod._vpn_meta = {"config": None, "since": None}
    appmod._vpn_last_disconnect = time.time()
    st = appmod._vpn_status()
    assert st["state"] == "down"
    assert st["connected"] is False
    assert st["tun_ip"] is None


def test_disconnect_then_status_is_down(monkeypatch):
    _fake_lingering_daemon(monkeypatch)
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, ""))
    appmod._vpn_meta = {"config": "lab.ovpn", "since": 1.0}
    assert appmod._vpn_disconnect()["ok"] is True
    st = appmod._vpn_status()
    assert st["state"] == "down"
    assert st["connected"] is False
    assert st["tun_ip"] is None


def test_status_connected_when_config_active_despite_recent_disconnect(monkeypatch):
    _fake_lingering_daemon(monkeypatch)
    # Adversarial: a disconnect was just issued (as _vpn_connect does internally), but an
    # active config is set, so the fresh connection must not be suppressed.
    appmod._vpn_meta = {"config": "lab.ovpn", "since": time.time()}
    appmod._vpn_last_disconnect = time.time()
    st = appmod._vpn_status()
    assert st["state"] == "connected"
    assert st["connected"] is True
    assert st["tun_ip"] == "10.8.0.5"


def test_disconnect_endpoint_then_status_endpoint_is_down(client, monkeypatch):
    # The ticket's exact repro, through the HTTP routes: disconnect, then an immediate
    # status poll must not report a stale "connected" even while the daemon/iface drain.
    _fake_lingering_daemon(monkeypatch)
    monkeypatch.setattr(appmod.subprocess, "run", lambda *a, **k: _ns(0, ""))
    appmod._vpn_meta = {"config": "lab.ovpn", "since": 1.0}
    assert client.post("/api/vpn/disconnect").json()["ok"] is True
    st = client.get("/api/vpn/status").json()
    assert st["state"] == "down"
    assert st["connected"] is False
    assert st["tun_ip"] is None


def test_status_recovers_after_grace_window(monkeypatch):
    # The down override must be transient: once the grace window elapses, status reports
    # the honest state again (guards against the window becoming permanent).
    _fake_lingering_daemon(monkeypatch)
    appmod._vpn_meta = {"config": None, "since": None}
    appmod._vpn_last_disconnect = time.time() - (appmod._VPN_DISCONNECT_GRACE + 1)
    st = appmod._vpn_status()
    assert st["state"] == "connected"
    assert st["tun_ip"] == "10.8.0.5"
