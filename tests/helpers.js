import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runCommand, writeText } from '../packages/core/utils.js';
import { getRepoPaths } from '../packages/core/paths.js';
import { createDefaultConfig, writeConfig } from '../packages/core/config.js';
import { createDefaultState, saveState } from '../packages/core/state.js';

export async function createTempRepo() {
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-autoresearch-'));
  runCommand('git init', { cwd: repoRoot });
  runCommand('git config user.email "autoresearch@example.com"', { cwd: repoRoot });
  runCommand('git config user.name "Codex Autoresearch"', { cwd: repoRoot });
  await writeText(path.join(repoRoot, 'README.md'), '# fixture\n');
  runCommand('git add README.md', { cwd: repoRoot });
  runCommand('git commit -m "initial"', { cwd: repoRoot });
  return repoRoot;
}

export async function createReadyAdapter(repoRoot) {
  const paths = getRepoPaths(repoRoot);
  await fs.mkdir(paths.adapterRoot, { recursive: true });
  await fs.mkdir(paths.stateRoot, { recursive: true });
  await writeText(paths.benchmarkPath, `#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")/.." && pwd)"
SUMMARY="$ROOT/.codex-autoresearch/state/latest-summary.json"
if [[ "\${1:-run}" == "preflight" ]]; then
  exit 0
fi
python3 - "$SUMMARY" <<'PY'
import json, sys
with open(sys.argv[1], "w", encoding="utf-8") as handle:
    json.dump({
        "status": "ok",
        "metric": {
            "name": "score",
            "direction": "lower",
            "value": 10
        },
        "summary": "fixture benchmark"
    }, handle)
    handle.write("\\n")
PY
`);
  await writeText(paths.checksPath, '#!/usr/bin/env bash\nset -euo pipefail\nexit 0\n');
  await fs.chmod(paths.benchmarkPath, 0o755);
  await fs.chmod(paths.checksPath, 0o755);

  const config = createDefaultConfig();
  await writeConfig(repoRoot, config);

  const state = createDefaultState(repoRoot);
  state.initialized = true;
  state.setup.ready = true;
  state.setup.lastPreflightOk = true;
  await saveState(repoRoot, state);
  runCommand('git add .codex-autoresearch', { cwd: repoRoot });
  runCommand('git commit -m "add autoresearch adapter"', { cwd: repoRoot });
  return { paths, state, config };
}
