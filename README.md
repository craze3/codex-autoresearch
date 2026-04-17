# codex-autoresearch

Codex Autoresearch is a Codex Desktop plugin plus bundled MCP controller for evaluator-driven self-improvement loops.

It is designed to:

- initialize any repo with a hidden `.codex-autoresearch/` benchmark contract
- keep optimization inside Codex Desktop through `$autoresearch`
- protect evaluator/control-plane files during normal optimize runs
- run long benchmarks in the background and summarize results in-thread
- auto-commit measured wins and discard losers

See [docs/install.md](./docs/install.md) to install the plugin locally and [docs/usage.md](./docs/usage.md) for the lifecycle.
