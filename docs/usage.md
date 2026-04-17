# Usage

## Entry points

- `$autoresearch`
- `$autoresearch init`
- `$autoresearch optimize`
- `$autoresearch status`
- `$autoresearch stop`
- `$autoresearch settings polling auto`
- `$autoresearch settings polling on`
- `$autoresearch settings polling off`
- `$autoresearch repair-evaluator`

## Smart router

Bare `$autoresearch` behaves as:

- uninitialized repo -> init
- active run -> status
- initialized idle repo -> optimize

## Long-running benchmarks

The controller runs benchmarks in the background and writes state under:

- `.codex-autoresearch/state/latest.json`
- `.codex-autoresearch/state/experiments.jsonl`
- `.codex-autoresearch/state/latest-summary.json`

Polling modes:

- `auto`: recommend thread polling only for long runs
- `on`: always recommend polling
- `off`: never recommend polling

## Evaluator contract

Each target repo uses:

- `.codex-autoresearch/config.toml`
- `.codex-autoresearch/benchmark.sh`
- `.codex-autoresearch/checks.sh`
- `.codex-autoresearch/playbook.md`

`optimize` mode protects these files. Use `repair-evaluator` to change them.
