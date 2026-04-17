import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDefaultConfig, detectDelegates, loadConfig, normalizeConfig, writeConfig } from './config.js';
import { commitAll, checkoutBranch, ensureCleanWorktree, getCurrentBranch, getHeadCommit, listStatusEntries, restoreTrackedPaths, stageAll } from './git.js';
import { getRepoPaths, ADAPTER_DIR } from './paths.js';
import { getProtectedMatches } from './protect.js';
import { decideSmartRoute } from './router.js';
import { createDefaultState, loadState, recordExperiment, saveState } from './state.js';
import { renderBenchmarkTemplate, renderChecksTemplate, renderPlaybookTemplate } from './templates.js';
import { ensureDir, exists, isProcessRunning, nowIso, readJson, readText, removePaths, runCommand, slugify, writeJson, writeText } from './utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function relativeRepoPath(repoRoot, targetPath) {
  return path.relative(repoRoot, targetPath).split(path.sep).join('/');
}

function buildBranchName(goal) {
  return `autoresearch/${new Date().toISOString().slice(0, 10)}-${slugify(goal)}`;
}

function nextExperimentId(state) {
  return `exp-${String(state.counters.total + 1).padStart(4, '0')}`;
}

function appendMode(command, mode) {
  return `${command} ${mode}`.trim();
}

function safeMetricCompare(direction, candidate, best) {
  if (best === null || best === undefined) {
    return true;
  }
  if (candidate === null || candidate === undefined) {
    return false;
  }
  return direction === 'lower' ? candidate < best : candidate > best;
}

function readSummaryMetric(summary) {
  const metricValue = summary?.metric?.value;
  return typeof metricValue === 'number' && Number.isFinite(metricValue) ? metricValue : null;
}

function summarize(state, message = '') {
  const bestMetric = state.bestRun?.metricValue;
  const bestText = bestMetric === undefined || bestMetric === null ? 'n/a' : String(bestMetric);
  const phase = state.activeExperiment?.phase ?? 'idle';
  const active = state.activeExperiment ? 1 : 0;
  const summaryLine = `${state.counters.total} runs | ${state.counters.kept} kept | ${state.counters.crashed} crashed | best ${state.activeExperiment?.metricName ?? state.bestRun?.metricName ?? 'metric'}=${bestText} | phase=${phase} | polling=${state.session.pollingMode} | active=${active}`;
  return {
    summaryLine,
    message,
  };
}

async function ensureAdapterFiles(repoRoot, delegates) {
  const paths = getRepoPaths(repoRoot);
  await ensureDir(paths.adapterRoot);
  await ensureDir(paths.stateRoot);
  await writeText(paths.adapterGitignorePath, 'state/\n*.log\n');

  const benchmarkTemplate = await renderBenchmarkTemplate({
    benchmarkDelegate: delegates.benchmark,
    metricName: 'score',
    metricDirection: 'lower',
  });
  const checksTemplate = await renderChecksTemplate({
    checksDelegate: delegates.checks,
  });
  const playbookTemplate = await renderPlaybookTemplate({
    benchmarkDelegate: delegates.benchmark,
    checksDelegate: delegates.checks,
    playbookDelegate: delegates.playbook,
  });

  if (!(await exists(paths.benchmarkPath))) {
    await writeText(paths.benchmarkPath, benchmarkTemplate);
  }
  if (!(await exists(paths.checksPath))) {
    await writeText(paths.checksPath, checksTemplate);
  }
  if (!(await exists(paths.playbookPath))) {
    await writeText(paths.playbookPath, playbookTemplate);
  }
}

async function runPreflight(repoRoot, config) {
  try {
    runCommand(appendMode(config.benchmark.command, 'preflight'), { cwd: repoRoot });
    runCommand(appendMode(config.checks.command, 'preflight'), { cwd: repoRoot });
    return {
      ok: true,
      message: 'Preflight passed.',
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

async function refreshActiveExperiment(repoRoot, config, state) {
  const experiment = state.activeExperiment;
  if (!experiment || experiment.phase !== 'benchmark_running') {
    return state;
  }

  if (isProcessRunning(experiment.benchmark?.pid)) {
    return state;
  }

  const summary = await readJson(experiment.benchmark.summaryPath, null);
  const metricValue = readSummaryMetric(summary);
  const status = summary?.status ?? 'crash';
  const direction = config.metric.direction;
  const betterThanBest = status === 'ok' && safeMetricCompare(direction, metricValue, state.bestRun?.metricValue ?? null);
  const recommendation = status === 'ok' ? (betterThanBest ? 'keep' : 'discard') : 'discard';

  state.activeExperiment = {
    ...experiment,
    phase: 'complete',
    completedAt: nowIso(),
    result: {
      status,
      metricValue,
      summary: summary?.summary ?? '',
      raw: summary,
      recommendation,
    },
  };
  state.counters.total += 1;
  if (status === 'checks_failed') {
    state.counters.checksFailed += 1;
  } else if (status !== 'ok') {
    state.counters.crashed += 1;
  }
  await saveState(repoRoot, state);
  await recordExperiment(repoRoot, {
    experimentId: experiment.id,
    action: 'completed',
    status,
    metricValue,
    recommendation,
  });
  return state;
}

function collectChangedPaths(repoRoot) {
  return listStatusEntries(repoRoot).map((entry) => entry.path);
}

function createStatusResponse(state, extra = {}) {
  const smartRoute = decideSmartRoute({
    initialized: state.initialized,
    activeExperiment: state.activeExperiment,
  });
  const { summaryLine, message } = summarize(state, extra.message ?? '');

  return {
    ok: true,
    initialized: state.initialized,
    ready: state.setup.ready,
    smartRoute,
    summaryLine,
    message,
    state,
    ...extra,
  };
}

async function persistBaselineIfNeeded(repoRoot, state) {
  if (state.baseline || !state.activeExperiment || state.activeExperiment.kind !== 'baseline') {
    return state;
  }

  if (state.activeExperiment.phase !== 'complete') {
    return state;
  }

  const metricValue = state.activeExperiment.result?.metricValue;
  state.baseline = {
    metricName: state.activeExperiment.metricName,
    metricValue,
    measuredAt: state.activeExperiment.completedAt,
    commit: state.activeExperiment.startCommit,
  };
  state.bestRun = {
    experimentId: state.activeExperiment.id,
    metricName: state.activeExperiment.metricName,
    metricValue,
    commit: state.activeExperiment.startCommit,
    note: 'baseline',
    measuredAt: state.activeExperiment.completedAt,
  };
  state.activeExperiment = null;
  await saveState(repoRoot, state);
  await recordExperiment(repoRoot, {
    action: 'baseline_kept',
    metricValue,
    commit: state.bestRun.commit,
  });
  return state;
}

function collectExperimentPaths(entries) {
  return {
    tracked: entries.filter((entry) => !entry.untracked).map((entry) => entry.path),
    untracked: entries.filter((entry) => entry.untracked).map((entry) => entry.path),
  };
}

async function startBenchmark(repoRoot, config, state, experiment) {
  const paths = getRepoPaths(repoRoot);
  const logPath = path.join(paths.stateRoot, `${experiment.id}.log`);
  const summaryPath = paths.summaryPath;

  await fs.rm(summaryPath, { force: true });
  const fileHandle = await fs.open(logPath, 'w');
  const child = (await import('node:child_process')).spawn('bash', ['-lc', appendMode(config.benchmark.command, 'run')], {
    cwd: repoRoot,
    env: { ...process.env },
    detached: true,
    stdio: ['ignore', fileHandle.fd, fileHandle.fd],
  });
  child.unref();
  await fileHandle.close();

  state.activeExperiment = {
    ...experiment,
    phase: 'benchmark_running',
    benchmark: {
      pid: child.pid,
      logPath: relativeRepoPath(repoRoot, logPath),
      summaryPath,
      startedAt: nowIso(),
    },
  };
  await saveState(repoRoot, state);
  await recordExperiment(repoRoot, {
    experimentId: experiment.id,
    action: 'benchmark_started',
    pid: child.pid,
    logPath: relativeRepoPath(repoRoot, logPath),
  });
  return state;
}

export class AutoresearchController {
  constructor(repoRoot) {
    this.repoRoot = path.resolve(repoRoot);
    this.paths = getRepoPaths(this.repoRoot);
  }

  async init({ mode = 'init' } = {}) {
    const delegates = await detectDelegates(this.repoRoot);
    await ensureAdapterFiles(this.repoRoot, delegates);

    const config = normalizeConfig((await loadConfig(this.repoRoot)) ?? createDefaultConfig());
    config.session.last_goal = config.session.last_goal ?? '';
    await writeConfig(this.repoRoot, config);

    const preflight = await runPreflight(this.repoRoot, config);
    const state = createDefaultState(this.repoRoot);
    state.initialized = true;
    state.setup.ready = preflight.ok;
    state.setup.lastPreflightOk = preflight.ok;
    state.setup.lastPreflightAt = nowIso();
    state.setup.lastPreflightMessage = preflight.message;
    state.session.mode = mode;
    state.session.pollingMode = config.polling.mode;
    await saveState(this.repoRoot, state);

    return createStatusResponse(state, {
      action: preflight.ok ? 'initialized' : 'needs_evaluator_repair',
      message: preflight.ok
        ? 'Repo initialized for autoresearch.'
        : `Repo initialized, but the evaluator contract still needs repair: ${preflight.message}`,
      delegates,
    });
  }

  async status() {
    const config = await loadConfig(this.repoRoot);
    const state = await loadState(this.repoRoot);
    if (!config || !state.initialized) {
      return {
        ok: true,
        initialized: false,
        ready: false,
        smartRoute: 'init',
        summaryLine: 'not initialized',
        message: 'Run $autoresearch to initialize this repo.',
      };
    }

    await refreshActiveExperiment(this.repoRoot, config, state);
    await persistBaselineIfNeeded(this.repoRoot, state);
    return createStatusResponse(state, {
      action: state.activeExperiment?.phase === 'complete'
        ? state.activeExperiment.result?.recommendation === 'keep'
          ? 'recommended_keep'
          : 'recommended_discard'
        : state.activeExperiment?.phase === 'benchmark_running'
          ? 'benchmark_running'
          : state.activeExperiment?.phase === 'awaiting_changes'
            ? 'awaiting_changes'
            : 'idle',
      message: state.setup.ready
        ? 'Autoresearch is ready.'
        : state.setup.lastPreflightMessage || 'Evaluator needs repair.',
    });
  }

  async setPolling(mode) {
    const config = normalizeConfig((await loadConfig(this.repoRoot)) ?? createDefaultConfig());
    config.polling.mode = mode;
    await writeConfig(this.repoRoot, config);

    const state = await loadState(this.repoRoot);
    state.session.pollingMode = mode;
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'polling_updated',
      message: `Polling mode set to ${mode}.`,
    });
  }

  async repairEvaluator(issueSummary = '') {
    const state = await loadState(this.repoRoot);
    state.session.mode = 'repair-evaluator';
    state.setup.ready = false;
    state.setup.lastPreflightMessage = issueSummary || state.setup.lastPreflightMessage;
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'repair_evaluator',
      message: issueSummary
        ? `Evaluator repair mode enabled: ${issueSummary}`
        : 'Evaluator repair mode enabled.',
    });
  }

  async start({ goal = '', pollingMode = '', repoPath = '' } = {}) {
    if (repoPath && path.resolve(repoPath) !== this.repoRoot) {
      throw new Error('Controller repo path mismatch.');
    }

    const config = await loadConfig(this.repoRoot);
    if (!config) {
      return {
        ok: true,
        action: 'needs_init',
        initialized: false,
        summaryLine: 'not initialized',
        message: 'Run $autoresearch to initialize this repo first.',
      };
    }

    const state = await loadState(this.repoRoot);
    if (!state.initialized) {
      return {
        ok: true,
        action: 'needs_init',
        initialized: false,
        summaryLine: 'not initialized',
        message: 'Run $autoresearch to initialize this repo first.',
      };
    }

    if (pollingMode) {
      config.polling.mode = pollingMode;
      await writeConfig(this.repoRoot, config);
      state.session.pollingMode = pollingMode;
    }

    if (goal) {
      config.session.last_goal = goal;
      await writeConfig(this.repoRoot, config);
      state.session.lastGoal = goal;
    }

    if (!state.setup.ready) {
      return createStatusResponse(state, {
        action: 'needs_evaluator_repair',
        message: state.setup.lastPreflightMessage || 'Evaluator must pass preflight before optimize can run.',
      });
    }

    await refreshActiveExperiment(this.repoRoot, config, state);
    await persistBaselineIfNeeded(this.repoRoot, state);

    if (state.activeExperiment?.phase === 'benchmark_running') {
      state.session.automationRecommended =
        (state.session.pollingMode === 'on') ||
        (state.session.pollingMode === 'auto' && config.benchmark.expected_duration_seconds >= 300);
      await saveState(this.repoRoot, state);
      return createStatusResponse(state, {
        action: 'benchmark_running',
        message: 'Benchmark is still running.',
      });
    }

    if (state.activeExperiment?.phase === 'complete') {
      return createStatusResponse(state, {
        action: state.activeExperiment.result?.recommendation === 'keep' ? 'recommended_keep' : 'recommended_discard',
        message: state.activeExperiment.result?.summary || 'Experiment completed.',
      });
    }

    if (!state.baseline) {
      ensureCleanWorktree(this.repoRoot);
      const goalText = goal || config.session.last_goal || config.session.default_goal;
      const branchName = buildBranchName(goalText);
      checkoutBranch(this.repoRoot, branchName);
      state.session.branch = branchName;
      state.session.goal = goalText;
      state.session.mode = 'optimize';

      const baselineExperiment = {
        id: nextExperimentId(state),
        kind: 'baseline',
        phase: 'benchmark_pending',
        metricName: config.metric.name,
        startedAt: nowIso(),
        startCommit: getHeadCommit(this.repoRoot),
        goal: goalText,
        changedPaths: [],
        untrackedPaths: [],
      };
      await startBenchmark(this.repoRoot, config, state, baselineExperiment);
      return createStatusResponse(state, {
        action: 'benchmark_running',
        message: 'Baseline benchmark started.',
      });
    }

    if (!state.activeExperiment) {
      state.session.mode = 'optimize';
      if (!state.session.branch) {
        state.session.branch = getCurrentBranch(this.repoRoot);
      }

      const dirtyEntries = listStatusEntries(this.repoRoot);
      if (!dirtyEntries.length) {
        state.activeExperiment = {
          id: nextExperimentId(state),
          kind: 'candidate',
          phase: 'awaiting_changes',
          metricName: config.metric.name,
          startedAt: nowIso(),
          startCommit: getHeadCommit(this.repoRoot),
          goal: goal || config.session.last_goal || config.session.default_goal,
          changedPaths: [],
          untrackedPaths: [],
        };
        state.session.goal = state.activeExperiment.goal;
        await saveState(this.repoRoot, state);
        return createStatusResponse(state, {
          action: 'awaiting_changes',
          message: 'Make one focused change outside protected paths, then run $autoresearch again to evaluate it.',
        });
      }

      state.activeExperiment = {
        id: nextExperimentId(state),
        kind: 'candidate',
        phase: 'awaiting_changes',
        metricName: config.metric.name,
        startedAt: nowIso(),
        startCommit: state.bestRun?.commit ?? getHeadCommit(this.repoRoot),
        goal: goal || config.session.last_goal || config.session.default_goal,
        changedPaths: [],
        untrackedPaths: [],
      };
    }

    const dirtyEntries = listStatusEntries(this.repoRoot);
    const { tracked, untracked } = collectExperimentPaths(dirtyEntries);
    const protectedMatches = getProtectedMatches([...tracked, ...untracked], config.protected_paths);
    if (protectedMatches.length && state.session.mode === 'optimize') {
      return createStatusResponse(state, {
        action: 'blocked_protected_paths',
        message: `Protected paths were modified in optimize mode: ${protectedMatches.map((entry) => entry.path).join(', ')}`,
        protectedMatches,
      });
    }

    state.activeExperiment.changedPaths = tracked;
    state.activeExperiment.untrackedPaths = untracked;

    try {
      runCommand(appendMode(config.checks.command, 'run'), { cwd: this.repoRoot });
    } catch (error) {
      state.activeExperiment.phase = 'complete';
      state.activeExperiment.completedAt = nowIso();
      state.activeExperiment.result = {
        status: 'checks_failed',
        metricValue: null,
        summary: error instanceof Error ? error.message : String(error),
        recommendation: 'discard',
      };
      state.counters.total += 1;
      state.counters.checksFailed += 1;
      await saveState(this.repoRoot, state);
      await recordExperiment(this.repoRoot, {
        experimentId: state.activeExperiment.id,
        action: 'checks_failed',
        summary: state.activeExperiment.result.summary,
      });
      return createStatusResponse(state, {
        action: 'recommended_discard',
        message: state.activeExperiment.result.summary,
      });
    }

    await startBenchmark(this.repoRoot, config, state, state.activeExperiment);
    state.session.automationRecommended =
      (state.session.pollingMode === 'on') ||
      (state.session.pollingMode === 'auto' && config.benchmark.expected_duration_seconds >= 300);
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'benchmark_running',
      message: 'Benchmark started for the current candidate change.',
    });
  }

  async keep(note = '') {
    const state = await loadState(this.repoRoot);
    if (!state.activeExperiment || state.activeExperiment.phase !== 'complete') {
      throw new Error('No completed experiment is ready to keep.');
    }

    if (state.activeExperiment.result?.recommendation !== 'keep') {
      throw new Error('The current experiment is not marked as a keep candidate.');
    }

    let commit = state.activeExperiment.startCommit;
    if (state.activeExperiment.kind !== 'baseline') {
      stageAll(this.repoRoot);
      const before = state.bestRun?.metricValue;
      const after = state.activeExperiment.result.metricValue;
      const reason = note || state.activeExperiment.result.summary || 'measured improvement';
      const message = `autoresearch: keep ${reason} [${configMetric(state)} ${before ?? 'n/a'} -> ${after ?? 'n/a'}]`;
      commit = commitAll(this.repoRoot, message);
      state.counters.kept += 1;
    }

    state.bestRun = {
      experimentId: state.activeExperiment.id,
      metricName: state.activeExperiment.metricName,
      metricValue: state.activeExperiment.result.metricValue,
      commit,
      note: note || state.activeExperiment.result.summary || 'kept',
      measuredAt: nowIso(),
    };
    state.session.mode = 'optimize';
    state.activeExperiment = null;
    await saveState(this.repoRoot, state);
    await recordExperiment(this.repoRoot, {
      action: 'kept',
      commit,
      note: state.bestRun.note,
      metricValue: state.bestRun.metricValue,
    });
    return createStatusResponse(state, {
      action: 'kept',
      message: `Kept experiment at ${commit}.`,
    });
  }

  async discard(reason = '') {
    const state = await loadState(this.repoRoot);
    if (!state.activeExperiment) {
      throw new Error('No experiment is active or completed to discard.');
    }

    const startCommit = state.activeExperiment.startCommit || state.bestRun?.commit;
    if (!startCommit) {
      throw new Error('Cannot discard without a recorded start commit.');
    }

    const tracked = state.activeExperiment.changedPaths ?? collectChangedPaths(this.repoRoot);
    const untracked = state.activeExperiment.untrackedPaths ?? [];
    restoreTrackedPaths(this.repoRoot, startCommit, tracked);
    await removePaths(this.repoRoot, untracked);

    state.counters.discarded += 1;
    await recordExperiment(this.repoRoot, {
      action: 'discarded',
      reason: reason || state.activeExperiment.result?.summary || 'not kept',
      experimentId: state.activeExperiment.id,
    });
    state.activeExperiment = null;
    state.session.mode = 'optimize';
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'discarded',
      message: 'Discarded the current experiment and restored the worktree.',
    });
  }

  async stop() {
    const config = await loadConfig(this.repoRoot);
    const state = await loadState(this.repoRoot);
    if (!config || !state.activeExperiment) {
      return createStatusResponse(state, {
        action: 'idle',
        message: 'No active experiment to stop.',
      });
    }

    if (state.activeExperiment.benchmark?.pid && isProcessRunning(state.activeExperiment.benchmark.pid)) {
      process.kill(state.activeExperiment.benchmark.pid, 'SIGTERM');
    }

    state.activeExperiment = null;
    state.session.mode = 'idle';
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'stopped',
      message: 'Stopped the active experiment.',
    });
  }
}

function configMetric(state) {
  return state.bestRun?.metricName ?? state.baseline?.metricName ?? 'metric';
}
