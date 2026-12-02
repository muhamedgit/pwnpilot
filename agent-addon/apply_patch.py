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

# PwnPilot pre-creates runs/<run_id>/ (it drops meta.json + gating.json there before
# launching the agent so the control hooks can read the advisory rules). Stock trial.py
# makes the run dir with exist_ok=False and crashes ("FileExistsError") when it already
# exists. Relax it to exist_ok=True so the control-panel launch flow works.
MKDIR_OLD = "run_dir.mkdir(parents=True, exist_ok=False, mode=0o700)"
MKDIR_NEW = "run_dir.mkdir(parents=True, exist_ok=True, mode=0o700)"

# The control overlay appends control-mode guidance to EXECUTOR_INSTRUCTIONS (telling
# the executor to route commands through mcp__pgpt__run_command / ask_human). Newer
# PentestGPT enforces an exact-match "prompt contract" on the Executor and rejects the
# suffix. Relax it to accept instructions that START WITH the contract prompt, so the
# base prompt is still guarded against drift while control mode can extend it. The
# Supervisor contract (unchanged by the overlay) is left intact.
CONTRACT_OLD = "if runner.agent.instructions != EXECUTOR_INSTRUCTIONS:"
CONTRACT_NEW = "if not runner.agent.instructions.startswith(EXECUTOR_INSTRUCTIONS):"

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

    # 2b) relax the run-dir mkdir so the agent tolerates the run dir the control
    #     panel pre-creates (meta.json + gating.json). Applied independently of the
    #     control-mode patch above so re-runs on an already-patched clone still fix it.
    text = trial.read_text()
    if MKDIR_NEW in text:
        print("[=] trial.py run_dir mkdir already relaxed")
    elif MKDIR_OLD in text:
        trial.write_text(text.replace(MKDIR_OLD, MKDIR_NEW))
        print("[+] relaxed trial.py run_dir mkdir (exist_ok=True)")
    else:
        print(
            "[!] could not find run_dir.mkdir(exist_ok=False) to relax — skipped (version differs?)"
        )

    # 2c) relax the Executor prompt contract so control-mode guidance can be
    #     appended to EXECUTOR_INSTRUCTIONS (see note above). Always applied.
    at = agents.read_text()
    if CONTRACT_NEW in at:
        print("[=] agents.py executor contract already relaxed")
    elif CONTRACT_OLD in at:
        agents.write_text(at.replace(CONTRACT_OLD, CONTRACT_NEW))
        print("[+] relaxed agents.py executor prompt contract (startswith)")
    else:
        print(
            "[!] could not find the executor prompt-contract check to relax — skipped (version differs?)"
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
