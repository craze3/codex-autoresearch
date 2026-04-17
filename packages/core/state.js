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
      automation: {
        desired: false,
        status: 'idle',
        id: '',
        name: '',
        intervalMinutes: 3,
        lastSyncedAt: null,
      },
    },
    counters: {
      total: 0,
      kept: 0,
      discarded: 0,
      crashed: 0,
      checksFailed: 0,
    },
    stats: {
      confidence: null,
    },
    baseline: null,
    bestRun: null,
    activeExperiment: null,
    history: [],
    lastUpdatedAt: nowIso(),
    paths: {
      configPath: paths.configPath,
      summaryPath: paths.summaryPath,
    },
  };
}

export function normalizeState(repoRoot, input = {}) {
  const defaults = createDefaultState(repoRoot);
  return {
    ...defaults,
    ...input,
    setup: {
      ...defaults.setup,
      ...(input.setup ?? {}),
    },
    session: {
      ...defaults.session,
      ...(input.session ?? {}),
      automation: {
        ...defaults.session.automation,
        ...(input.session?.automation ?? {}),
      },
    },
    counters: {
      ...defaults.counters,
      ...(input.counters ?? {}),
    },
    stats: {
      ...defaults.stats,
      ...(input.stats ?? {}),
    },
    paths: {
      ...defaults.paths,
      ...(input.paths ?? {}),
    },
    history: Array.isArray(input.history) ? input.history : defaults.history,
  };
}

export async function loadState(repoRoot) {
  const paths = getRepoPaths(repoRoot);
  const state = await readJson(paths.latestStatePath, createDefaultState(repoRoot));
  return normalizeState(repoRoot, state ?? {});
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
