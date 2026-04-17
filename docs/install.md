# Install

V1 ships as a local Codex plugin plus a local CLI/controller.

## Codex app/plugin install

If you open this repo in Codex, the repo already contains:

- `.codex-plugin/plugin.json`
- `.agents/plugins/marketplace.json`

That gives Codex the plugin metadata and a repo-local marketplace entry that points to the repo root.

Install flow:

1. Clone the repo somewhere stable, for example `/Users/me/dev/codex-autoresearch`.
2. Open the repo in Codex.
3. Ensure Codex sees the repo-local marketplace entry in `.agents/plugins/marketplace.json`.
4. Install the `codex-autoresearch` plugin from the repo marketplace.
5. Restart Codex if the skill list does not refresh automatically.
6. In another repo, invoke `$autoresearch`.

## Local CLI/controller install

If you want the same controller outside the plugin flow:

1. Clone the repo.
2. From the repo root, run `npm link` or `pnpm link --global`.
3. Use:
   - `codex-autoresearch init`
   - `codex-autoresearch start --goal "..." `
   - `codex-autoresearch status`
   - `codex-autoresearch serve-mcp`

The CLI uses the same controller state machine as the plugin.

## Runtime requirements

- Node.js must be available on `PATH`.
- The plugin runs its bundled MCP server via `node ./mcp/server.js`.
- The CLI runs via `node ./bin/codex-autoresearch.js` or the linked `codex-autoresearch` binary.

## Verification

After install, in any repo:

- run bare `$autoresearch`
- confirm the skill is explicit-only and not injected implicitly
- confirm an uninitialized repo routes into init
- optionally run `codex-autoresearch status --json` in a terminal and confirm the controller responds
