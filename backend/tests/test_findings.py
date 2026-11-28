"""PP-05 — per-run findings store, CRUD, and Markdown report."""

from __future__ import annotations

import json

import app as appmod


def _mk_run(runs_dir, rid="trial-f", meta=None):
    d = runs_dir / rid
    d.mkdir(parents=True)
    (d / "meta.json").write_text(json.dumps(meta or {"name": "Test engagement"}))
    return rid


def test_findings_empty_by_default(client, runs_dir):
    rid = _mk_run(runs_dir)
    r = client.get(f"/api/runs/{rid}/findings")
    assert r.status_code == 200
    assert r.json()["findings"] == []


def test_create_finding_assigns_id_and_persists(client, runs_dir):
    rid = _mk_run(runs_dir)
    body = {
        "title": "SQL injection in /login",
        "severity": "high",
        "cvss": 8.1,
        "status": "open",
        "description": "Unsanitised username parameter.",
        "remediation": "Use parameterised queries.",
        "tags": ["web", "sqli"],
    }
    r = client.post(f"/api/runs/{rid}/findings", json=body)
    assert r.status_code == 200, r.text
    created = r.json()
    assert created["id"]
    assert created["severity"] == "high"

    # persisted to findings.jsonl and visible via GET
    listed = client.get(f"/api/runs/{rid}/findings").json()["findings"]
    assert len(listed) == 1
    assert listed[0]["title"] == "SQL injection in /login"
    assert (runs_dir / rid / "findings.jsonl").exists()


def test_patch_finding_updates_status(client, runs_dir):
    rid = _mk_run(runs_dir)
    fid = client.post(
        f"/api/runs/{rid}/findings",
        json={"title": "XSS", "severity": "medium", "status": "open", "tags": []},
    ).json()["id"]

    r = client.patch(f"/api/runs/{rid}/findings/{fid}", json={"status": "confirmed"})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "confirmed"

    listed = client.get(f"/api/runs/{rid}/findings").json()["findings"]
    assert listed[0]["status"] == "confirmed"
    assert listed[0]["title"] == "XSS"  # unchanged fields preserved


def test_patch_unknown_finding_404(client, runs_dir):
    rid = _mk_run(runs_dir)
    r = client.patch(f"/api/runs/{rid}/findings/nope", json={"status": "confirmed"})
    assert r.status_code == 404


def test_report_is_markdown_grouped_by_severity(client, runs_dir):
    rid = _mk_run(runs_dir, meta={"name": "Acme web app", "target": "acme.test"})
    for sev, title in [
        ("low", "Verbose server header"),
        ("critical", "Remote code execution"),
        ("high", "SQL injection"),
    ]:
        client.post(
            f"/api/runs/{rid}/findings",
            json={"title": title, "severity": sev, "status": "open", "tags": []},
        )
    r = client.get(f"/api/runs/{rid}/report")
    assert r.status_code == 200
    md = r.text
    assert "Acme web app" in md
    # critical section appears before low section (severity ordering)
    assert md.index("Remote code execution") < md.index("Verbose server header")
    assert "SQL injection" in md


def test_create_finding_rejects_invalid_severity(client, runs_dir):
    rid = _mk_run(runs_dir, rid="trial-badsev")
    r = client.post(
        f"/api/runs/{rid}/findings",
        json={"title": "x", "severity": "spicy", "status": "open", "tags": []},
    )
    assert r.status_code == 422


def test_patch_finding_rejects_invalid_status(client, runs_dir):
    rid = _mk_run(runs_dir, rid="trial-badstatus")
    fid = client.post(
        f"/api/runs/{rid}/findings",
        json={"title": "x", "severity": "low", "status": "open", "tags": []},
    ).json()["id"]
    r = client.patch(f"/api/runs/{rid}/findings/{fid}", json={"status": "maybe"})
    assert r.status_code == 422


# --- PP-10: delete a finding ---
def test_delete_finding_removes_it(client, runs_dir):
    rid = _mk_run(runs_dir, rid="trial-del")
    fid = client.post(
        f"/api/runs/{rid}/findings",
        json={"title": "temp", "severity": "low", "status": "open", "tags": []},
    ).json()["id"]
    r = client.delete(f"/api/runs/{rid}/findings/{fid}")
    assert r.status_code == 200, r.text
    assert client.get(f"/api/runs/{rid}/findings").json()["findings"] == []


def test_delete_unknown_finding_404(client, runs_dir):
    rid = _mk_run(runs_dir, rid="trial-del2")
    assert client.delete(f"/api/runs/{rid}/findings/nope").status_code == 404


# --- PP review fix #3: cross-process lock serializes findings writes --------
def test_findings_lock_is_exclusive(runs_dir):
    import threading
    import time

    run_id = "trial-lock"
    (runs_dir / run_id).mkdir()
    order: list[str] = []

    def worker(tag: str, hold: float):
        with appmod._findings_lock(run_id):
            order.append(f"{tag}-in")
            time.sleep(hold)
            order.append(f"{tag}-out")

    t1 = threading.Thread(target=worker, args=("a", 0.15))
    t1.start()
    time.sleep(0.03)  # ensure a holds the lock first
    t2 = threading.Thread(target=worker, args=("b", 0.0))
    t2.start()
    t1.join()
    t2.join()
    # b must not interleave inside a's critical section
    assert order == ["a-in", "a-out", "b-in", "b-out"]


def test_mutations_preserve_an_agent_written_finding(client, runs_dir):
    import json as _json

    run_id = "trial-preserve"
    (runs_dir / run_id).mkdir()
    # simulate the agent-addon appending a finding directly to findings.jsonl
    fp = appmod._findings_path(run_id)
    fp.write_text(
        _json.dumps(
            {
                "id": "finding-agent",
                "title": "agent",
                "severity": "low",
                "status": "open",
                "tags": [],
            }
        )
        + "\n",
        encoding="utf-8",
    )
    # operator adds another via the API (locked read-modify-write)
    r = client.post(
        f"/api/runs/{run_id}/findings", json={"title": "op", "severity": "high", "tags": []}
    )
    assert r.status_code == 200
    ids = {f["id"] for f in client.get(f"/api/runs/{run_id}/findings").json()["findings"]}
    assert "finding-agent" in ids and r.json()["id"] in ids
