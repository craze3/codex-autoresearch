# Usage

## Entry points

- `$autoresearch`
- `$autoresearch init`
- `$autoresearch optimize`
- `$autoresearch status`
- `$autoresearch stop`
- `$autoresearch finalize`
- `$autoresearch settings polling auto`
- `$autoresearch settings polling on`
- `$autoresearch settings polling off`
- `$autoresearch repair-evaluator`
- `codex-autoresearch <command>` for direct controller usage

## Smart router

Bare `$autoresearch` behaves as:

- uninitialized repo -> init
- active run -> status
- initialized idle repo -> optimize

## Core loop

The intended loop is:

1. initialize the repo contract
2. run the baseline benchmark
3. make one focused product change
4. run checks
5. run the benchmark in the background
6. keep measured wins and auto-commit them
7. discard regressions and restore the worktree
8. continue until stopped or the max-iteration limit is reached

The controller exposes the next action explicitly through `nextAction`, so the skill should not improvise the lifecycle.

## Finalize

`finalize` is a lightweight review-helper:

- it reads kept commits from the session history
- groups them by overlapping changed files
- creates review branches from the baseline commit
- writes a manifest to `.codex-autoresearch/state/finalize.json`

It does not use worktrees and does not guarantee semantic independence across branches. It is meant to help you split obvious wins for review.

## Long-running benchmarks

The controller runs benchmarks in the background and writes state under:

- `.codex-autoresearch/state/latest.json`
- `.codex-autoresearch/state/experiments.jsonl`
- `.codex-autoresearch/state/latest-summary.json`

Polling modes:

- `auto`: recommend thread polling only for long runs
- `on`: always recommend polling
- `off`: never recommend polling

Default polling is `auto`, not `off`.

When a benchmark is active, the controller also emits an `automationPlan` with:

- desired state
- action: `create`, `update`, `delete_or_pause`, or `none`
- recommended heartbeat name
- interval
- prompt
- existing automation id when one has already been bound

The skill may use that to create, update, or remove a thread heartbeat when the environment supports automations.

## Status fields

Status responses include:

- summary line with runs, kept/discarded/crashed, best metric, confidence, phase, and polling mode
- `nextAction` so the skill knows whether to wait, keep, discard, or make a change
- `automationPlan` for long-running benchmark polling
- persisted history in `.codex-autoresearch/state/experiments.jsonl`

## Limits and confidence

Default config includes:

- `limits.max_iterations = 25`
- confidence scoring derived from the baseline improvement versus the session noise floor

If the iteration limit is reached, the controller returns `max_iterations_reached` and will not start another candidate run until the repo is reinitialized or the limit is raised.

## Evaluator contract

Each target repo uses:

- `.codex-autoresearch/config.toml`
- `.codex-autoresearch/benchmark.sh`
- `.codex-autoresearch/checks.sh`
- `.codex-autoresearch/playbook.md`

`optimize` mode protects these files. Use `repair-evaluator` to change them.

The target repo's actual agent, workflows, prompts, and product harness are fair game in `optimize`. Only the hidden evaluator/control plane is protected.

## Optional verifier payload

Benchmarks may include an optional `verification` object in the summary artifact. When the primary metric is tied, the controller will prefer the result with the higher `verification.weighted_score`. This is intended for LLM-as-a-verifier style scoring without replacing the primary benchmark metric.

## CLI commands

The local controller exposes:

- `codex-autoresearch init`
- `codex-autoresearch start --goal "..."`
- `codex-autoresearch status`
- `codex-autoresearch keep --note "..."`
- `codex-autoresearch discard --reason "..."`
- `codex-autoresearch finalize --label "..."`
- `codex-autoresearch set-polling <auto|on|off>`
- `codex-autoresearch bind-automation --id "..." --name "..." --status active --interval 3`
- `codex-autoresearch clear-automation`
- `codex-autoresearch repair-evaluator --reason "..."`
- `codex-autoresearch serve-mcp`
