# Manual patch (fallback)

`agent-addon/apply_patch.py` applies these changes automatically. If your PentestGPT version
differs and the anchors aren't found, apply them by hand in your PentestGPT checkout under
`pentestgpt_agent/src/pentestgpt_agent/`:

1. **Copy** `agent-addon/ui_tools.py` to `pentestgpt_agent/src/pentestgpt_agent/ui_tools.py`.

2. **`trial.py` — in `_build_roles`**, right after `role_sandbox = SandboxPolicy.FULL_ACCESS`,
   read `PGPT_CONTROL` from the environment and, when it is `"approval"`, `"ask"` or
   `"stealth"`, build the executor with:
   - `tools = "pentestgpt_agent.ui_tools:REGISTRY"`
   - extra env `PGPT_RUN_ID`, `PGPT_RUNS_DIR` (= `config.runs_root`), `PGPT_WORKDIR` (= the executor workspace)
   - for `"approval"` and `"stealth"`: `sandbox = SandboxPolicy.READ_ONLY` and append an
     instruction telling the executor it has no shell and must call `mcp__pgpt__run_command`
     for every command. (In `"stealth"` the add-on auto-runs commands that match no deny and no
     noisy pattern and only pauses the rest; the executor-side wiring is identical to
     `"approval"` — the gating decision lives entirely in `ui_tools.run_command`.)
   - for `"ask"`: keep `FULL_ACCESS` and append an instruction to call `mcp__pgpt__ask_human`
     when it needs operator input.
   Then pass those (`sandbox`, `tools`, `instructions`, `extra_env`) into the **executor's**
   `UnifiedAgent(...)` (leave the supervisor unchanged).

3. *(Optional)* Raise `_EXECUTOR_TURN_BUDGETS` in `agents.py` for long multi-step engagements.

The exact code is in `apply_patch.py` (constants `CONTROL_BLOCK` / `EXEC_NEW`).
