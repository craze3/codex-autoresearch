import { getRepoPaths } from './paths.js';
import { nowIso, readJson, writeJson, appendJsonl } from './utils.js';

export function createDefaultState(repoRoot) {
  const paths = getRepoPaths(repoRoot);
  return {
    version: 1,
    repoRoot,
    initialized: false,
    setup: {
      ready: false,
      lastPreflightOk: false,
      lastPreflightAt: null,
      lastPreflightMessage: '',
    },
    session: {
      mode: 'idle',
      goal: '',
      branch: '',
      pollingMode: 'auto',
      automationRecommended: false,
      lastGoal: '',
    },
    counters: {
      total: 0,
      kept: 0,
      discarded: 0,
      crashed: 0,
      checksFailed: 0,
    },
    baseline: null,
    bestRun: null,
    activeExperiment: null,
    lastUpdatedAt: nowIso(),
    paths: {
      configPath: paths.configPath,
      summaryPath: paths.summaryPath,
    },
  };
}

export async function loadState(repoRoot) {
  const paths = getRepoPaths(repoRoot);
  return (await readJson(paths.latestStatePath, createDefaultState(repoRoot))) ?? createDefaultState(repoRoot);
}

export async function saveState(repoRoot, state) {
  const paths = getRepoPaths(repoRoot);
  state.lastUpdatedAt = nowIso();
  await writeJson(paths.latestStatePath, state);
}

export async function recordExperiment(repoRoot, record) {
  const paths = getRepoPaths(repoRoot);
  await appendJsonl(paths.experimentsPath, {
    recordedAt: nowIso(),
    ...record,
  });
}
