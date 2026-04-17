# Autoresearch Playbook

This repo was initialized for Codex Autoresearch.

## Goal

Improve the repo's real product behavior while protecting the evaluator contract.

## Control Plane

Do not edit these in normal `optimize` mode:

- `.codex-autoresearch/**`
- generated benchmark/check scripts
- controller state or logs

Use `repair-evaluator` only when the benchmark contract itself is broken.

## Current Wiring

- Benchmark delegate: `__BENCHMARK_DELEGATE_DISPLAY__`
- Checks delegate: `__CHECKS_DELEGATE_DISPLAY__`
- Existing playbook source: `__PLAYBOOK_DELEGATE_DISPLAY__`

## Summary Contract

The benchmark command must write JSON to `.codex-autoresearch/state/latest-summary.json` with:

```json
{
  "status": "ok",
  "metric": {
    "name": "your_metric_name",
    "direction": "lower",
    "value": 1.23
  },
  "summary": "What changed and how the run behaved"
}
```

`status` may also be `error`, `checks_failed`, or `crash`.

## Suggested Init Workflow

1. Inspect the real repo entrypoints.
2. Customize `.codex-autoresearch/benchmark.sh` or its delegate.
3. Customize `.codex-autoresearch/checks.sh` or its delegate.
4. Rerun `$autoresearch init` until preflight passes.
