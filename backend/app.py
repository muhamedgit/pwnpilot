"""PentestGPT Control Panel — backend API.

Reads the pentestgpt-agent run artifacts (state.sqlite3 + traces/*/events.jsonl),
lists/streams runs, and launches/stops agent runs.

Run:  uvicorn app:app --host 127.0.0.1 --port 8800
"""
from __future__ import annotations

import asyncio
import glob
import json
import os
import signal
import sqlite3
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse

import shutil

# Location of the PentestGPT checkout (override with PENTESTGPT_DIR).
PENTESTGPT_DIR = Path(
    os.environ.get("PENTESTGPT_DIR", str(Path.home() / "PentestGPT"))
).expanduser()
AGENT_DIR = PENTESTGPT_DIR / "pentestgpt_agent"
RUNS_DIR = AGENT_DIR / "runs"
UV = os.environ.get("UV_BIN") or shutil.which("uv") or str(Path.home() / ".local/bin/uv")
CLAUDE = (
    os.environ.get("CLAUDE_BIN") or shutil.which("claude") or str(Path.home() / ".local/bin/claude")
)
CHAT_SYS = (
    "You are PentestGPT, an expert offensive-security assistant helping an AUTHORIZED operator "
    "in a lab/CTF context (TryHackMe, HackTheBox). Be concrete and practical: give exact commands, "
    "tool syntax, payloads, and clear next steps. Assume the engagement is authorized."
)

app = FastAPI(title="PentestGPT Control Panel")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # dev only; tighten later
    allow_methods=["*"],
    allow_headers=["*"],
)

# run_id -> Popen (processes we launched this session)
_procs: dict[str, subprocess.Popen] = {}


# ----------------------------- helpers -----------------------------
def _db(run_id: str) -> Path:
    return RUNS_DIR / run_id / "state.sqlite3"


def _connect(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=5)
    con.row_factory = sqlite3.Row
    return con


def _find_pids(run_id: str) -> list[int]:
    """PIDs of any running agent process for this run (launched here OR in a terminal)."""
    try:
        out = subprocess.run(
            ["ps", "-eo", "pid=,args="], capture_output=True, text=True, timeout=5
        ).stdout
    except Exception:
        return []
    pids: list[int] = []
    for line in out.splitlines():
        s = line.strip()
        if "pentestgpt-agent" in s and run_id in s:
            try:
                pids.append(int(s.split(None, 1)[0]))
            except Exception:
                pass
    return pids


def _is_alive(run_id: str) -> bool:
    p = _procs.get(run_id)
    if p and p.poll() is None:
        return True
    return bool(_find_pids(run_id))


def _mark_failed(run_id: str) -> None:
    try:
        con = sqlite3.connect(_db(run_id), timeout=5)
        con.execute("update runs set status='failed' where status='running'")
        con.commit()
        con.close()
    except Exception:
        pass


def _run_summary(run_id: str) -> dict[str, Any]:
    d = RUNS_DIR / run_id
    cfg = {}
    cfgp = d / "trial-config.json"
    if cfgp.exists():
        try:
            cfg = json.loads(cfgp.read_text())
        except Exception:
            cfg = {}
    db_status, revision = "?", None
    try:
        with _connect(_db(run_id)) as con:
            r = con.execute("select * from runs").fetchone()
            if r:
                rr = dict(r)
                db_status = rr.get("status", "?")
                revision = rr.get("revision")
    except Exception:
        pass
    alive = _is_alive(run_id)
    # a run the DB still calls "running" but with no live process is stale/interrupted
    if alive:
        status = "running"
    elif db_status == "running":
        status = "stale"
    else:
        status = db_status
    dbp = _db(run_id)
    last_activity = dbp.stat().st_mtime if dbp.exists() else 0
    tgt = cfg.get("targets") or cfg.get("target")
    if isinstance(tgt, list):
        tgt = ", ".join(tgt)
    return {
        "run_id": run_id,
        "status": status,
        "db_status": db_status,
        "revision": revision,
        "target": tgt,
        "goal": cfg.get("goal"),
        "model": cfg.get("model"),
        "backend": cfg.get("backend"),
        "alive": alive,
        "last_activity": last_activity,
        "mtime": d.stat().st_mtime if d.exists() else 0,
    }


def _tasks_attempts(run_id: str) -> dict[str, Any]:
    out: dict[str, Any] = {"tasks": [], "attempts": [], "observations": []}
    try:
        with _connect(_db(run_id)) as con:
            for t in con.execute(
                "select task_id,kind,status,target,objective from tasks order by created_revision"
            ):
                out["tasks"].append(dict(t))
            for a in con.execute(
                "select attempt_id,task_id,status,summary,failure_kind,failure_message "
                "from attempts order by started_revision"
            ):
                out["attempts"].append(dict(a))
            for o in con.execute(
                "select task_id,attempt_id,statement from observations order by created_revision"
            ):
                out["observations"].append(dict(o))
    except Exception as exc:
        out["error"] = str(exc)
    return out


def _episode_label(run_id: str, episode: str) -> str | None:
    if "executor-" not in episode:
        return None
    aid = episode.split("executor-", 1)[1]
    try:
        with _connect(_db(run_id)) as con:
            r = con.execute(
                "select t.task_id,t.kind,t.objective from attempts a "
                "join tasks t on t.task_id=a.task_id where a.attempt_id=?",
                (aid,),
            ).fetchone()
            if r:
                return f"{r['task_id']} ({r['kind']}): {r['objective']}"
    except Exception:
        pass
    return None


def _norm_event(ev: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize a raw trace event into a compact UI event."""
    t = ev.get("type")
    if t == "assistant_text":
        txt = (ev.get("text") or "").strip()
        return {"kind": "think", "text": txt} if txt else None
    if t == "tool_call":
        name = ev.get("name", "?")
        inp = ev.get("input") or {}
        if name == "Bash" and "command" in inp:
            return {"kind": "command", "command": inp["command"], "desc": inp.get("description")}
        return {"kind": "tool", "name": name, "input": inp}
    if t == "tool_result":
        out = ev.get("output")
        if isinstance(out, (dict, list)):
            out = json.dumps(out, ensure_ascii=False)
        return {"kind": "result", "output": str(out or ""), "is_error": bool(ev.get("is_error"))}
    if t == "turn_completed":
        return {
            "kind": "turn_end",
            "success": ev.get("success"),
            "cost_usd": ev.get("cost_usd"),
            "error": ev.get("error"),
        }
    return None


async def _event_stream(run_id: str) -> AsyncIterator[dict[str, Any]]:
    """Follow all episodes' events.jsonl for a run and yield normalized SSE events."""
    run_dir = RUNS_DIR / run_id
    if not run_dir.exists():
        yield {"event": "error", "data": json.dumps({"error": "run not found"})}
        return
    offsets: dict[str, int] = {}
    seen_header: set[str] = set()
    while True:
        files = sorted(
            glob.glob(str(run_dir / "traces" / "*" / "events.jsonl")),
            key=os.path.getmtime,
        )
        for fp in files:
            episode = os.path.basename(os.path.dirname(fp))
            try:
                with open(fp, encoding="utf-8") as f:
                    f.seek(offsets.get(fp, 0))
                    lines = f.readlines()
                    offsets[fp] = f.tell()
            except Exception:
                continue
            if lines and episode not in seen_header:
                seen_header.add(episode)
                role = "supervisor" if episode.startswith("supervisor") else "executor"
                yield {
                    "event": "episode",
                    "data": json.dumps(
                        {"episode": episode, "role": role, "label": _episode_label(run_id, episode)}
                    ),
                }
            for line in lines:
                line = line.strip()
                if not line:
                    continue
                try:
                    ev = json.loads(line)
                except Exception:
                    continue
                # surface StructuredOutput plan nicely
                if ev.get("type") == "tool_call" and ev.get("name") == "StructuredOutput":
                    inp = ev.get("input") or {}
                    yield {
                        "event": "message",
                        "data": json.dumps(
                            {
                                "kind": "plan",
                                "summary": inp.get("summary"),
                                "new_tasks": inp.get("new_tasks") or [],
                                "finish": inp.get("finish"),
                                "episode": episode,
                            }
                        ),
                    }
                    continue
                norm = _norm_event(ev)
                if norm:
                    norm["episode"] = episode
                    yield {"event": "message", "data": json.dumps(norm)}
        # stop streaming shortly after the process ends and files are drained
        alive = run_id in _procs and _procs[run_id].poll() is None
        if not alive:
            summ = _run_summary(run_id)
            if summ["status"] in {"completed", "failed"}:
                yield {"event": "done", "data": json.dumps(summ)}
                return
        await asyncio.sleep(1.0)


# ----------------------------- models -----------------------------
class LaunchReq(BaseModel):
    target: str
    goal: str
    model: str | None = "opus"
    effort: str | None = "high"
    executor_max_turns: int = 20
    max_decisions: int = 120
    control: str | None = None  # None | "approval" | "ask"


class Decision(BaseModel):
    action: str  # approve | deny | answer
    note: str | None = None
    answer: str | None = None
    command: str | None = None  # optional edited command on approve


class ChatMsg(BaseModel):
    role: str
    content: str


class ChatReq(BaseModel):
    messages: list[ChatMsg]
    model: str | None = "sonnet"


# ----------------------------- routes -----------------------------
@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True, "runs_dir": str(RUNS_DIR), "agent_dir": str(AGENT_DIR)}


@app.get("/api/runs")
def list_runs() -> dict[str, Any]:
    ids = [p.name for p in RUNS_DIR.glob("*") if p.is_dir()]
    runs = sorted((_run_summary(i) for i in ids), key=lambda r: r["mtime"], reverse=True)
    return {"runs": runs}


@app.get("/api/runs/{run_id}")
def run_detail(run_id: str) -> dict[str, Any]:
    if not (RUNS_DIR / run_id).exists():
        raise HTTPException(404, "run not found")
    return {**_run_summary(run_id), **_tasks_attempts(run_id)}


@app.get("/api/runs/{run_id}/stream")
async def run_stream(run_id: str) -> EventSourceResponse:
    return EventSourceResponse(_event_stream(run_id))


@app.post("/api/launch")
def launch(req: LaunchReq) -> dict[str, Any]:
    run_id = "trial-" + uuid.uuid4().hex[:12]
    cmd = [
        UV, "run", "--no-sync", "pentestgpt-agent",
        "--goal", req.goal,
        "--target", req.target,
        "--backend", "claude",
        "--run-id", run_id,
        "--executor-max-turns", str(req.executor_max_turns),
        "--max-decisions", str(req.max_decisions),
    ]
    if req.model:
        cmd += ["--model", req.model]
    if req.effort:
        cmd += ["--effort", req.effort]
    env = dict(os.environ)
    if req.control in {"approval", "ask"}:
        env["PGPT_CONTROL"] = req.control
    (RUNS_DIR).mkdir(parents=True, exist_ok=True)
    logf = open(RUNS_DIR / f"{run_id}.stdout.log", "w")
    proc = subprocess.Popen(
        cmd, cwd=str(AGENT_DIR), stdout=logf, stderr=subprocess.STDOUT,
        start_new_session=True, env=env,
    )
    _procs[run_id] = proc
    return {"run_id": run_id, "pid": proc.pid, "control": req.control}


@app.post("/api/runs/{run_id}/stop")
def stop(run_id: str) -> dict[str, Any]:
    if not (RUNS_DIR / run_id).exists():
        raise HTTPException(404, "run not found")
    pids: set[int] = set(_find_pids(run_id))
    p = _procs.get(run_id)
    if p and p.poll() is None:
        pids.add(p.pid)
    killed: list[int] = []
    for pid in pids:
        try:
            os.killpg(os.getpgid(pid), signal.SIGTERM)
            killed.append(pid)
        except Exception:
            try:
                os.kill(pid, signal.SIGTERM)
                killed.append(pid)
            except Exception:
                pass
    if killed:
        return {"stopped": run_id, "killed": killed}
    # nothing alive: clean up a stale "running" record so it stops showing as running
    summ = _run_summary(run_id)
    if summ["db_status"] == "running":
        _mark_failed(run_id)
        return {"cleaned": run_id}
    raise HTTPException(409, "run is not active")


# -------- human-in-the-loop control (approvals + questions) --------
@app.get("/api/runs/{run_id}/control")
def control_list(run_id: str) -> dict[str, Any]:
    d = RUNS_DIR / run_id
    items: list[dict[str, Any]] = []
    cp = d / "control.jsonl"
    if cp.exists():
        decs: dict[str, Any] = {}
        dp = d / "decisions.json"
        if dp.exists():
            try:
                decs = json.loads(dp.read_text())
            except Exception:
                decs = {}
        for line in cp.read_text().splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                it = json.loads(line)
            except Exception:
                continue
            dec = decs.get(it.get("id"))
            it["resolved"] = dec is not None
            it["decision"] = dec
            items.append(it)
    pending = [i for i in items if not i["resolved"]]
    return {"items": items, "pending": pending}


@app.post("/api/runs/{run_id}/control/{item_id}")
def control_decide(run_id: str, item_id: str, dec: Decision) -> dict[str, Any]:
    d = RUNS_DIR / run_id
    if not d.exists():
        raise HTTPException(404, "run not found")
    dp = d / "decisions.json"
    cur: dict[str, Any] = {}
    if dp.exists():
        try:
            cur = json.loads(dp.read_text())
        except Exception:
            cur = {}
    cur[item_id] = {k: v for k, v in dec.model_dump().items() if v is not None}
    dp.write_text(json.dumps(cur))
    return {"ok": True, "item_id": item_id}


# ----------------------------- chat mode -----------------------------
@app.post("/api/chat")
async def chat(req: ChatReq) -> StreamingResponse:
    hist = []
    for m in req.messages:
        who = "User" if m.role == "user" else "Assistant"
        hist.append(f"{who}: {m.content}")
    prompt = "\n\n".join(hist) + "\n\nAssistant:"
    cmd = [
        CLAUDE, "-p", "--output-format", "stream-json", "--include-partial-messages",
        "--verbose", "--append-system-prompt", CHAT_SYS,
    ]
    if req.model:
        cmd += ["--model", req.model]

    async def gen() -> AsyncIterator[bytes]:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=os.path.expanduser("~"),
            env=dict(os.environ),
        )
        assert proc.stdin and proc.stdout
        proc.stdin.write(prompt.encode())
        await proc.stdin.drain()
        proc.stdin.close()
        got_delta = False
        async for raw in proc.stdout:
            line = raw.decode("utf-8", "replace").strip()
            if not line:
                continue
            try:
                ev = json.loads(line)
            except Exception:
                continue
            t = ev.get("type")
            if t == "stream_event":
                e = ev.get("event", {})
                if e.get("type") == "content_block_delta":
                    delta = e.get("delta", {})
                    if delta.get("type") == "text_delta":
                        got_delta = True
                        yield delta.get("text", "").encode()
            elif t == "assistant" and not got_delta:
                for b in ev.get("message", {}).get("content", []):
                    if b.get("type") == "text":
                        yield b.get("text", "").encode()
        await proc.wait()

    return StreamingResponse(gen(), media_type="text/plain; charset=utf-8")
