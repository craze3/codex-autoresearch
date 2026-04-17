---
name: autoresearch
description: Use for evaluator-driven optimization loops inside Codex Desktop. Invoke with `$autoresearch` to initialize a repo, start or resume a guarded optimization run, inspect status, control polling, or enter evaluator-repair mode. Use whenever the user wants Codex to iteratively improve a repo based on benchmark results without improvising the experiment control flow.
---

# Autoresearch

Use the `codex-autoresearch` MCP tools for all stateful control. Do not freehand the experiment lifecycle.

## Entry points

- Bare `$autoresearch` is a smart router:
  - if the repo is not initialized, initialize it
  - if an experiment is active, show status
  - if the repo is initialized and idle, begin or resume optimization
- Explicit commands:
  - `$autoresearch init`
  - `$autoresearch optimize`
  - `$autoresearch status`
  - `$autoresearch stop`
  - `$autoresearch finalize`
  - `$autoresearch settings polling auto`
  - `$autoresearch settings polling on`
  - `$autoresearch settings polling off`
  - `$autoresearch repair-evaluator`

## Required behavior

1. Always call an MCP tool before assuming the current lifecycle state.
2. Never improvise the experiment loop yourself when an MCP tool exists for the action.
3. In `optimize` mode, never edit protected control-plane files:
   - `.codex-autoresearch/**`
   - generated evaluator scripts or playbooks
   - controller state/log files
4. The target repo's real application/agent/harness code may be edited in `optimize`.
5. Only `init` or `repair-evaluator` may edit the evaluator contract.

## Smart router

When the user enters bare `$autoresearch`:

1. Call `autoresearch_status`.
2. If the tool says the repo is uninitialized, call `autoresearch_init`.
3. If the tool says a run is active, return status and next action guidance.
4. If the tool says the repo is initialized and idle, call `autoresearch_start`.

## Optimize loop

When optimizing:

1. Call `autoresearch_start` with the user goal when provided.
2. If the result is `needs_init` or `needs_evaluator_repair`, stop and fix the evaluator in the allowed mode.
3. If the result is `awaiting_changes`, make exactly one focused product change outside protected paths, then call `autoresearch_start` again to evaluate it.
4. If the result is `benchmark_running`, summarize the run, respect the current polling mode, and do not keep editing unrelated code while the benchmark is active.
5. If the result is `recommended_keep`, call `autoresearch_keep`.
6. If the result is `recommended_discard`, call `autoresearch_discard`.
7. After `keep` or `discard`, continue the loop by calling `autoresearch_start` again unless:
   - the user asked to stop
   - the controller reports `max_iterations_reached`
   - polling/automation will wake the thread back up later

Treat the controller as the source of truth for the next step. Always follow `nextAction` and `automationPlan` when they are present.

## Polling

- Respect polling modifiers like "with polling off", "keep Codex active", or "don't use thread automation".
- Use `autoresearch_set_polling` for controller state.
- If the environment exposes `automation_update` and `automationPlan.desired` is true:
  1. create or update a thread heartbeat automation using the controller-provided name, interval, and prompt
  2. after the automation call succeeds, persist the returned automation id with `autoresearch_bind_automation`
- If `automationPlan.action` is `delete_or_pause` and the controller already has an automation id, prefer deleting or pausing that heartbeat with `automation_update`, then call `autoresearch_clear_automation`.
- Do not use automation to modify code. Heartbeats should only wake the thread to check status and continue the guarded loop.

## Evaluator creation and repair

Use `repair-evaluator` when:

- the generated benchmark/check scripts do not match the repo
- adopted scripts need wrapper integration
- the preflight contract fails

In `repair-evaluator`, inspect the repo and make the minimum evaluator changes necessary, then rerun `autoresearch_init` or `autoresearch_status` to confirm readiness.

## Finalize

Use `autoresearch_finalize` when the user wants cleaner review branches from the kept wins.

- Finalize is best-effort and does not use worktrees.
- It groups kept commits by overlapping files and creates lightweight branches from the baseline commit.
- Treat it as a review-helper, not a proof of semantic independence.
