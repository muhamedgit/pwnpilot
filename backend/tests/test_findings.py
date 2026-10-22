"""PP-05 — per-run findings store, CRUD, and Markdown report."""
from __future__ import annotations

import json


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
