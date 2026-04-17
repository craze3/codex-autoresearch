# codex-autoresearch

Codex Autoresearch is a Codex plugin, bundled MCP controller, and local CLI for evaluator-driven self-improvement loops.

It is designed to:

- initialize any repo with a hidden `.codex-autoresearch/` benchmark contract
- keep optimization inside Codex through explicit `$autoresearch`
- protect evaluator/control-plane files during normal optimize runs
- run long benchmarks in the background and summarize results in-thread
- recommend heartbeat polling only when long runs justify it
- track confidence and max-iteration limits across a session
- auto-commit measured wins and discard losers
- optionally split kept wins into lightweight review branches with `finalize`

Primary surfaces:

- Codex plugin experience: `$autoresearch`
- Local controller/CLI: `codex-autoresearch`
- Bundled MCP server: `codex-autoresearch serve-mcp`

See [docs/install.md](./docs/install.md) to install the plugin or CLI and [docs/usage.md](./docs/usage.md) for the lifecycle.
