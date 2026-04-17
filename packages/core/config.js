import path from 'node:path';

import { parseToml, stringifyToml } from './toml.js';
import { getRepoPaths, ADAPTER_DIR } from './paths.js';
import { exists, readText, writeText } from './utils.js';

export const DEFAULT_METRIC_NAME = 'score';
export const DEFAULT_METRIC_DIRECTION = 'lower';
export const DEFAULT_POLLING_MODE = 'auto';
export const DEFAULT_AUTOMATION_INTERVAL_MINUTES = 3;
export const DEFAULT_MAX_ITERATIONS = 25;

export function createDefaultConfig() {
  return {
    version: 1,
    protected_paths: [
      `${ADAPTER_DIR}/**`,
    ],
    metric: {
      name: DEFAULT_METRIC_NAME,
      direction: DEFAULT_METRIC_DIRECTION,
    },
    benchmark: {
      command: `bash ${ADAPTER_DIR}/benchmark.sh`,
      expected_duration_seconds: 600,
    },
    checks: {
      command: `bash ${ADAPTER_DIR}/checks.sh`,
    },
    polling: {
      mode: DEFAULT_POLLING_MODE,
    },
    automation: {
      interval_minutes: DEFAULT_AUTOMATION_INTERVAL_MINUTES,
      name: 'Autoresearch Watch',
      prompt: 'Check $autoresearch status in this thread. If a benchmark is still running, summarize progress only. If a run completed, continue the guarded keep/discard loop without editing protected evaluator files.',
    },
    limits: {
      max_iterations: DEFAULT_MAX_ITERATIONS,
    },
    artifacts: {
      summary_file: `${ADAPTER_DIR}/state/latest-summary.json`,
    },
    git: {
      commit_mode: 'auto_commit',
    },
    session: {
      default_goal: 'Improve the target system using the existing evaluator contract.',
      last_goal: '',
    },
  };
}

export async function loadConfig(repoRoot) {
  const paths = getRepoPaths(repoRoot);
  const raw = await readText(paths.configPath, '');
  if (!raw) {
    return null;
  }
  return normalizeConfig(parseToml(raw));
}

export async function writeConfig(repoRoot, config) {
  const paths = getRepoPaths(repoRoot);
  await writeText(paths.configPath, stringifyToml(config));
}

export function normalizeConfig(input) {
  const config = createDefaultConfig();
  return {
    ...config,
    ...input,
    metric: {
      ...config.metric,
      ...(input.metric ?? {}),
    },
    benchmark: {
      ...config.benchmark,
      ...(input.benchmark ?? {}),
    },
    checks: {
      ...config.checks,
      ...(input.checks ?? {}),
    },
    polling: {
      ...config.polling,
      ...(input.polling ?? {}),
    },
    automation: {
      ...config.automation,
      ...(input.automation ?? {}),
    },
    limits: {
      ...config.limits,
      ...(input.limits ?? {}),
    },
    artifacts: {
      ...config.artifacts,
      ...(input.artifacts ?? {}),
    },
    git: {
      ...config.git,
      ...(input.git ?? {}),
    },
    session: {
      ...config.session,
      ...(input.session ?? {}),
    },
    protected_paths: Array.isArray(input.protected_paths)
      ? input.protected_paths
      : config.protected_paths,
  };
}

export async function detectDelegates(repoRoot) {
  const candidates = {
    benchmark: 'autoresearch.sh',
    checks: 'autoresearch.checks.sh',
    playbook: 'autoresearch.md',
  };

  const result = {};
  for (const [key, relativePath] of Object.entries(candidates)) {
    result[key] = (await exists(path.join(repoRoot, relativePath))) ? relativePath : '';
  }
  return result;
}
