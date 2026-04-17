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
  await writeText(paths.adapterGitignorePath, 'state/\n*.log\n');
  await writeText(path.join(paths.stateRoot, 'fixture-score.txt'), '10\n');
  await writeText(path.join(paths.stateRoot, 'fixture-verification.json'), '{"rubric_score":4,"weighted_score":4}\n');
  await writeText(path.join(repoRoot, 'target.txt'), 'baseline\n');
  await writeText(paths.benchmarkPath, `#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")/.." && pwd)"
SUMMARY="$ROOT/.codex-autoresearch/state/latest-summary.json"
SCORE_FILE="$ROOT/.codex-autoresearch/state/fixture-score.txt"
VERIFICATION_FILE="$ROOT/.codex-autoresearch/state/fixture-verification.json"
if [[ "\${1:-run}" == "preflight" ]]; then
  exit 0
fi
python3 - "$SUMMARY" "$SCORE_FILE" "$VERIFICATION_FILE" <<'PY'
import json, sys
summary_path, score_path, verification_path = sys.argv[1:4]
with open(score_path, "r", encoding="utf-8") as source:
    score = float(source.read().strip())
verification = None
try:
    with open(verification_path, "r", encoding="utf-8") as source:
        verification = json.load(source)
except FileNotFoundError:
    verification = None
with open(summary_path, "w", encoding="utf-8") as handle:
    payload = {
        "status": "ok",
        "metric": {
            "name": "score",
            "direction": "lower",
            "value": score
        },
        "secondary_metrics": {
            "latency_ms": score * 10
        },
        "summary": f"fixture benchmark score={score:g}"
    }
    if verification:
        payload["verification"] = verification
    json.dump(payload, handle)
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
  runCommand('git add .codex-autoresearch target.txt', { cwd: repoRoot });
  runCommand('git commit -m "add autoresearch adapter"', { cwd: repoRoot });
  return { paths, state, config };
}

export async function waitForControllerAction(controller, actions, { attempts = 40, delayMs = 50 } = {}) {
  const accepted = new Set(Array.isArray(actions) ? actions : [actions]);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = await controller.status();
    if (accepted.has(result.action)) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  throw new Error(`Timed out waiting for actions: ${[...accepted].join(', ')}`);
}
