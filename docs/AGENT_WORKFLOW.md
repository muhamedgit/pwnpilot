# PwnPilot — agent development workflow

How we split work across AI agents to build PwnPilot efficiently, given the
available plans: a **Claude** subscription (lots of Sonnet headroom) and a
**free Codex** plan (very limited usage — treat it as a scarce reserve).

## Who does what

| Agent | Model | Role | When |
|-------|-------|------|------|
| **Orchestrator** | Opus (you, in the main thread) | Plan, split tasks, review, integrate, decide | Always — the brain. Spend Opus on judgment, not boilerplate. |
| **Implementer** | **Sonnet 5.5** (`implementer` subagent) | Build one scoped feature/fix, run lint+tests, return a diff | **Default workhorse.** Most coding goes here. |
| **Reviewer** | Sonnet 5.5 (`reviewer` subagent) or `/code-review` | Find bugs / scope creep / rule breaks before merge | Every non-trivial diff. |
| **Critic** | Sonnet 5.5 (`critic` subagent) | Propose concrete improvements **and** fixes (correctness, simplification, robustness, UX, usefulness-for-students) | Every change, in a **3-pass refine loop** before merge. |
| **Codex** | Codex (via `delegate_task`) | A second implementer for small, isolated chunks | **Sparingly** — free plan, little usage. Reserve for when Sonnet is busy or you want an independent take on a small, well-defined task. |

> **Codex budget rule:** do not make Codex the default. Prefer the Sonnet
> `implementer`. Reach for Codex only for a small, self-contained task, and only
> when it genuinely helps — the free quota runs out fast.

## The loop for a feature or fix

1. **Describe** the change in plain terms (the human does this).
2. **Plan** — orchestrator (Opus) breaks it into scoped, non-overlapping tasks,
   each touching one file-set, and writes a short spec per task.
3. **Implement** — hand each task to the **Sonnet `implementer`** (one agent per
   file-set, so no merge collisions). Use Codex only if a task is small and you
   want to parallelize without spending Sonnet.
4. **Verify** — each agent must leave the project green:
   - Backend: `make lint-py` + `make test-py`
   - Frontend: `make lint-js` + `make test-js`
   (Without `make`: run the commands those targets contain — see the `Makefile`.)
5. **Review** — run `/code-review` (or the `reviewer` subagent) on the diff.
   Orchestrator fixes small findings directly; sends larger ones back.
6. **Refine (3-pass critic gate)** — before anything merges to `main`, run the
   **`critic` subagent** on the change, have the implementer apply its `must`
   items (and worthwhile `nice` ones), and repeat. Do this **up to 3 times**, or
   stop early when the critic returns **converged**. The critic proposes; the
   implementer applies; the orchestrator decides.
7. **Ship** — only once the critic has converged (within 3 passes), green and
   reviewed: commit, push, open the PR, and watch CI until merged or closed.

## Rules that keep parallel agents from colliding

- **One file-set per agent at a time.** Never have two agents editing the same files.
- **Scope discipline.** An agent implements exactly its spec; new questions come
  back to the orchestrator, they are not improvised.
- **Green before handoff.** No agent reports "done" without passing lint + tests.
- **Attribution rule** (`CLAUDE.md`): never add Claude/AI co-author or
  "generated with" lines to commits or PRs.

## Quick commands

```bash
# run the app locally
pwsh scripts/dev.ps1        # Windows: backend :8800 + frontend :5173 + open UI
make dev-be / make dev-fe   # cross-platform, two terminals

# the full gate (what CI enforces)
make lint && make test && make build-fe

# usage: /usage (plan limits left) · /cost (this session) · status line (live)
```
