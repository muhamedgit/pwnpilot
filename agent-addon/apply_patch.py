#!/usr/bin/env python3
"""PwnPilot add-on installer.

Overlays the human-in-the-loop control hooks onto a PentestGPT checkout:
  1. copies ui_tools.py into pentestgpt_agent (the gated run_command / ask_human tools)
  2. patches pentestgpt_agent/trial.py to enable control mode via the PGPT_CONTROL env var
  3. (optional) raises the executor per-phase turn budgets for long AD-style engagements

It is idempotent (safe to re-run) and only edits a PentestGPT clone you own.

Usage:
  python3 apply_patch.py [--pentestgpt-dir PATH] [--bump-budgets] [--revert]
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

# --- anchors in an unmodified PentestGPT trial.py ---
ANCHOR = "    role_sandbox = SandboxPolicy.FULL_ACCESS\n    supervisor = Supervisor("

CONTROL_BLOCK = """    role_sandbox = SandboxPolicy.FULL_ACCESS

    # PENTESTAGENT: human-in-the-loop control (set by the Control Panel via PGPT_CONTROL; default off).
    import os as _os
    _control = _os.environ.get("PGPT_CONTROL", "").strip().lower()
    _exec_sandbox = role_sandbox
    _exec_tools = None
    _exec_instr = EXECUTOR_INSTRUCTIONS
    _exec_env = dict(provider_environment)
    if _control in {"approval", "ask", "stealth"}:
        _exec_tools = "pentestgpt_agent.ui_tools:REGISTRY"
        _exec_env.update(
            {
                "PGPT_RUN_ID": config.run_id,
                "PGPT_RUNS_DIR": str(Path(config.runs_root).resolve()),
                "PGPT_WORKDIR": str(role_root / "executor"),
            }
        )
        if _control in {"approval", "stealth"}:
            # Both remove the built-in shell so EVERY command is routed through
            # run_command. In stealth the add-on auto-runs quiet commands and only
            # pauses on deny/noisy matches; in approval the operator sees them all.
            _exec_sandbox = SandboxPolicy.READ_ONLY
            if _control == "stealth":
                _exec_instr = EXECUTOR_INSTRUCTIONS + (
                    "\\n\\nSTEALTH CONTROL MODE: You have NO built-in shell or file-write tools. "
                    "To run ANY command you MUST call mcp__pgpt__run_command. Quiet commands run "
                    "automatically; intrusion-noisy ones pause for the operator, so prefer quiet, "
                    "low-and-slow techniques. Never claim to have run something without the tool. "
                    "For any decision, scope question, or credentials, call mcp__pgpt__ask_human."
                )
            else:
                _exec_instr = EXECUTOR_INSTRUCTIONS + (
                    "\\n\\nOPERATOR CONTROL MODE: You have NO built-in shell or file-write tools. "
                    "To run ANY command you MUST call mcp__pgpt__run_command (it requires operator "
                    "approval and returns the output). Never claim to have run something without it. "
                    "For any decision, scope question, or credentials, call mcp__pgpt__ask_human."
                )
        else:
            _exec_instr = EXECUTOR_INSTRUCTIONS + (
                "\\n\\nOPERATOR IN THE LOOP: For any decision, scope clarification, approval of a risky "
                "action, or credentials, call mcp__pgpt__ask_human and wait for the operator's answer."
            )

    supervisor = Supervisor("""

EXEC_OLD = """                sandbox=role_sandbox,
                instructions=EXECUTOR_INSTRUCTIONS,
                extra_env=provider_environment,
            ),
            traces,
        ),
        max_turns=config.executor_max_turns,"""

EXEC_NEW = """                sandbox=_exec_sandbox,
                tools=_exec_tools,
                instructions=_exec_instr,
                extra_env=_exec_env,
            ),
            traces,
        ),
        max_turns=config.executor_max_turns,"""

BUDGETS_OLD = """_EXECUTOR_TURN_BUDGETS = {
    TaskKind.DISCOVER: 5,
    TaskKind.ENUMERATE: 6,
    TaskKind.TEST: 5,
    TaskKind.EXPLOIT: 9,
    TaskKind.VERIFY: 4,
    TaskKind.RECOVER: 6,
}"""

BUDGETS_NEW = """_EXECUTOR_TURN_BUDGETS = {
    TaskKind.DISCOVER: 8,
    TaskKind.ENUMERATE: 12,
    TaskKind.TEST: 10,
    TaskKind.EXPLOIT: 16,
    TaskKind.VERIFY: 6,
    TaskKind.RECOVER: 8,
}"""


def find_pentestgpt(arg: str | None) -> Path:
    for cand in [arg, os.environ.get("PENTESTGPT_DIR"), str(Path.home() / "PentestGPT")]:
        if not cand:
            continue
        p = Path(cand).expanduser()
        if (p / "pentestgpt_agent").is_dir():
            return p
    sys.exit(
        "ERROR: PentestGPT checkout not found. Pass --pentestgpt-dir or set PENTESTGPT_DIR "
        "(the directory that contains 'pentestgpt_agent/')."
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pentestgpt-dir")
    ap.add_argument(
        "--bump-budgets",
        action="store_true",
        help="raise executor per-phase turn budgets (recommended for AD/multi-step boxes)",
    )
    ap.add_argument("--revert", action="store_true", help="informational: how to revert")
    args = ap.parse_args()

    if args.revert:
        print(
            "To revert: `git checkout -- pentestgpt_agent/src/pentestgpt_agent/trial.py "
            "pentestgpt_agent/src/pentestgpt_agent/agents.py` in your PentestGPT clone, and "
            "delete pentestgpt_agent/src/pentestgpt_agent/ui_tools.py."
        )
        return 0

    pgpt = find_pentestgpt(args.pentestgpt_dir)
    src = pgpt / "pentestgpt_agent" / "src" / "pentestgpt_agent"
    trial = src / "trial.py"
    agents = src / "agents.py"
    print(f"[*] PentestGPT: {pgpt}")

    # 1) ui_tools.py
    shutil.copy2(HERE / "ui_tools.py", src / "ui_tools.py")
    print("[+] installed ui_tools.py")

    # 2) trial.py
    text = trial.read_text()
    if "PGPT_CONTROL" in text:
        print("[=] trial.py already patched")
    elif ANCHOR in text and EXEC_OLD in text:
        text = text.replace(ANCHOR, CONTROL_BLOCK).replace(EXEC_OLD, EXEC_NEW)
        trial.write_text(text)
        print("[+] patched trial.py (control mode)")
    else:
        print(
            "[!] could not find expected anchors in trial.py — your PentestGPT version may differ. "
            "Skipped. See docs/MANUAL_PATCH.md to apply by hand."
        )

    # 3) budgets (optional)
    if args.bump_budgets:
        at = agents.read_text()
        if BUDGETS_NEW in at:
            print("[=] budgets already raised")
        elif BUDGETS_OLD in at:
            agents.write_text(at.replace(BUDGETS_OLD, BUDGETS_NEW))
            print("[+] raised executor turn budgets")
        else:
            print("[!] could not find _EXECUTOR_TURN_BUDGETS to raise — skipped.")

    print("[*] done.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
