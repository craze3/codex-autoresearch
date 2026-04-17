# Install

V1 is a local plugin install.

## Repo-local marketplace

If you open this repo in Codex, the repo already contains:

- `.codex-plugin/plugin.json`
- `.agents/plugins/marketplace.json`

That gives Codex the plugin metadata and a repo-local marketplace entry that points to the repo root.

## Manual local install

1. Clone the repo somewhere stable, for example `/Users/me/dev/codex-autoresearch`.
2. Open the repo in Codex Desktop.
3. Ensure Codex sees the repo-local marketplace entry in `.agents/plugins/marketplace.json`.
4. Install the `codex-autoresearch` plugin from the repo marketplace.
5. Restart Codex Desktop if the skill list does not refresh automatically.
6. In another repo, invoke `$autoresearch`.

## Runtime requirements

- Node.js must be available on `PATH`.
- The plugin runs its bundled MCP server via `node ./mcp/server.js`.

## Verification

After install, in any repo:

- run bare `$autoresearch`
- confirm the skill is explicit-only and not injected implicitly
- confirm an uninitialized repo routes into init
