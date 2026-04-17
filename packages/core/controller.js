import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDefaultConfig, detectDelegates, loadConfig, normalizeConfig, writeConfig } from './config.js';
import {
  abortCherryPick,
  branchExists,
  cherryPick,
  commitAll,
  checkoutBranch,
  createBranchAt,
  deleteBranch,
  getChangedFilesForCommit,
  getCurrentBranch,
  getHeadCommit,
  listStatusEntries,
  restoreTrackedPaths,
  stageAll,
} from './git.js';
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

function readSummaryMetric(summary) {
  const metricValue = summary?.metric?.value;
  return typeof metricValue === 'number' && Number.isFinite(metricValue) ? metricValue : null;
}

function readVerification(summary) {
  if (!summary?.verification || typeof summary.verification !== 'object') {
    return null;
  }

  const weightedScore = summary.verification.weighted_score;
  const rubricScore = summary.verification.rubric_score;
  const scoreLogprobs = summary.verification.score_logprobs;

  return {
    weightedScore: typeof weightedScore === 'number' && Number.isFinite(weightedScore) ? weightedScore : null,
    rubricScore: typeof rubricScore === 'number' && Number.isFinite(rubricScore) ? rubricScore : null,
    scoreLogprobs: scoreLogprobs && typeof scoreLogprobs === 'object' ? scoreLogprobs : null,
  };
}

function compareExperimentResult(direction, candidateMetric, bestMetric, candidateVerification, bestVerification) {
  if (bestMetric === null || bestMetric === undefined) {
    return true;
  }
  if (candidateMetric === null || candidateMetric === undefined) {
    return false;
  }

  if (direction === 'lower') {
    if (candidateMetric < bestMetric) return true;
    if (candidateMetric > bestMetric) return false;
  } else {
    if (candidateMetric > bestMetric) return true;
    if (candidateMetric < bestMetric) return false;
  }

  const candidateWeighted = candidateVerification?.weightedScore;
  const bestWeighted = bestVerification?.weightedScore;
  if (candidateWeighted !== null && candidateWeighted !== undefined) {
    if (bestWeighted === null || bestWeighted === undefined) {
      return true;
    }
    if (candidateWeighted !== bestWeighted) {
      return candidateWeighted > bestWeighted;
    }
  }

  const candidateRubric = candidateVerification?.rubricScore;
  const bestRubric = bestVerification?.rubricScore;
  if (candidateRubric !== null && candidateRubric !== undefined) {
    if (bestRubric === null || bestRubric === undefined) {
      return true;
    }
    if (candidateRubric !== bestRubric) {
      return candidateRubric > bestRubric;
    }
  }

  return false;
}

function formatMetric(value) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return 'n/a';
  }
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(3).replace(/\.?0+$/, '');
}

function median(values) {
  if (!values.length) {
    return null;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }
  return sorted[middle];
}

function computeConfidence(state) {
  const baselineMetric = state.baseline?.metricValue;
  if (baselineMetric === null || baselineMetric === undefined) {
    return null;
  }

  const values = state.history
    .filter((entry) => entry.status === 'ok' && typeof entry.metricValue === 'number')
    .map((entry) => entry.metricValue);

  if (values.length < 3) {
    return null;
  }

  const med = median(values);
  if (med === null) {
    return null;
  }
  const deviations = values.map((value) => Math.abs(value - med));
  const mad = median(deviations);
  const bestMetric = state.bestRun?.metricValue;
  if (mad === null || bestMetric === null || bestMetric === undefined) {
    return null;
  }

  const improvement = Math.abs(baselineMetric - bestMetric);
  if (improvement <= 0) {
    return 0;
  }
  if (mad === 0) {
    return 999;
  }
  return Number((improvement / mad).toFixed(2));
}

function buildAutomationPlan(config, state) {
  const shouldPoll =
    state.activeExperiment?.phase === 'benchmark_running' &&
    (
      state.session.pollingMode === 'on' ||
      (state.session.pollingMode === 'auto' && config.benchmark.expected_duration_seconds >= 300)
    );

  const existingName = state.session.automation?.name || config.automation.name;
  const intervalMinutes = state.session.automation?.intervalMinutes || config.automation.interval_minutes;
  const automationId = state.session.automation?.id || '';

  let action = 'none';
  if (shouldPoll && automationId) {
    action = 'update';
  } else if (shouldPoll) {
    action = 'create';
  } else if (automationId) {
    action = 'delete_or_pause';
  }

  return {
    desired: Boolean(shouldPoll),
    action,
    reason: shouldPoll
      ? 'Benchmark is long-running and polling is enabled.'
      : 'Polling is disabled or the benchmark is short enough to watch manually.',
    id: automationId || null,
    name: existingName,
    kind: 'heartbeat',
    destination: 'thread',
    intervalMinutes,
    prompt: config.automation.prompt,
  };
}

function syncAutomationState(config, state) {
  const plan = buildAutomationPlan(config, state);
  state.session.automationRecommended = plan.desired;
  state.session.automation = {
    ...(state.session.automation ?? {}),
    desired: plan.desired,
    status: plan.action === 'create' || plan.action === 'update'
      ? 'recommended'
      : plan.action === 'delete_or_pause'
        ? 'cleanup_needed'
        : 'idle',
    id: plan.id ?? '',
    name: plan.name,
    intervalMinutes: plan.intervalMinutes,
  };
  return plan;
}

function appendHistoryEntry(state, entry) {
  const existingIndex = state.history.findIndex((candidate) => candidate.experimentId === entry.experimentId);
  if (existingIndex >= 0) {
    state.history[existingIndex] = {
      ...state.history[existingIndex],
      ...entry,
    };
    return;
  }
  state.history.push(entry);
}

function updateHistoryEntry(state, experimentId, updates) {
  const index = state.history.findIndex((candidate) => candidate.experimentId === experimentId);
  if (index === -1) {
    return;
  }
  state.history[index] = {
    ...state.history[index],
    ...updates,
  };
}

function summarize(state, message = '') {
  const bestMetric = state.bestRun?.metricValue;
  const bestText = formatMetric(bestMetric);
  const phase = state.activeExperiment?.phase ?? 'idle';
  const active = state.activeExperiment ? 1 : 0;
  const confidence = state.stats?.confidence;
  const confidenceText = confidence === null || confidence === undefined ? 'n/a' : `${formatMetric(confidence)}x`;
  const summaryLine = `${state.counters.total} runs | ${state.counters.kept} kept | ${state.counters.discarded} discarded | ${state.counters.crashed} crashed | best ${state.activeExperiment?.metricName ?? state.bestRun?.metricName ?? 'metric'}=${bestText} | conf=${confidenceText} | phase=${phase} | polling=${state.session.pollingMode} | active=${active}`;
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
  const verification = readVerification(summary);
  const status = summary?.status ?? 'crash';
  const direction = config.metric.direction;
  const betterThanBest = status === 'ok' && compareExperimentResult(
    direction,
    metricValue,
    state.bestRun?.metricValue ?? null,
    verification,
    state.bestRun?.verification ?? null,
  );
  const recommendation = status === 'ok' ? (betterThanBest ? 'keep' : 'discard') : 'discard';

  state.activeExperiment = {
    ...experiment,
    phase: 'complete',
    completedAt: nowIso(),
    result: {
      status,
      metricValue,
      verification,
      summary: summary?.summary ?? '',
      raw: summary,
      recommendation,
    },
  };
  appendHistoryEntry(state, {
    experimentId: experiment.id,
    kind: experiment.kind,
    goal: experiment.goal,
    status,
    metricName: experiment.metricName,
    metricValue,
    summary: summary?.summary ?? '',
    secondaryMetrics: summary?.secondary_metrics ?? {},
    verification,
    recommendation,
    decision: experiment.kind === 'baseline' ? 'baseline' : 'pending',
    startCommit: experiment.startCommit,
    completedAt: state.activeExperiment.completedAt,
  });
  state.counters.total += 1;
  if (status === 'checks_failed') {
    state.counters.checksFailed += 1;
  } else if (status !== 'ok') {
    state.counters.crashed += 1;
  }
  state.stats.confidence = computeConfidence(state);
  syncAutomationState(config, state);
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

function decideControllerNextAction(state) {
  if (!state.initialized) {
    return 'init';
  }
  if (!state.setup.ready) {
    return 'repair_evaluator';
  }
  if (state.activeExperiment?.phase === 'benchmark_running') {
    return 'wait_for_benchmark';
  }
  if (state.activeExperiment?.phase === 'complete') {
    return state.activeExperiment.result?.recommendation === 'keep' ? 'keep' : 'discard';
  }
  if (state.activeExperiment?.phase === 'awaiting_changes') {
    return 'make_change';
  }
  return 'start_or_resume';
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
    confidence: state.stats?.confidence ?? null,
    automationPlan: extra.automationPlan ?? null,
    nextAction: extra.nextAction ?? decideControllerNextAction(state),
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
    verification: state.activeExperiment.result?.verification ?? null,
    measuredAt: state.activeExperiment.completedAt,
    commit: state.activeExperiment.startCommit,
  };
  state.bestRun = {
    experimentId: state.activeExperiment.id,
    metricName: state.activeExperiment.metricName,
    metricValue,
    verification: state.activeExperiment.result?.verification ?? null,
    commit: state.activeExperiment.startCommit,
    note: 'baseline',
    measuredAt: state.activeExperiment.completedAt,
  };
  updateHistoryEntry(state, state.activeExperiment.id, {
    decision: 'baseline',
    note: 'baseline',
    commit: state.bestRun.commit,
  });
  state.stats.confidence = computeConfidence(state);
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

function uniqueBranchName(repoRoot, baseName) {
  if (!branchExists(repoRoot, baseName)) {
    return baseName;
  }

  let index = 2;
  while (branchExists(repoRoot, `${baseName}-${index}`)) {
    index += 1;
  }
  return `${baseName}-${index}`;
}

function groupKeptExperiments(keptEntries) {
  const groups = [];

  for (const entry of keptEntries) {
    const matchingGroups = groups.filter((group) =>
      entry.changedFiles.some((file) => group.files.has(file)),
    );

    if (!matchingGroups.length) {
      groups.push({
        entries: [entry],
        files: new Set(entry.changedFiles),
      });
      continue;
    }

    const primaryGroup = matchingGroups[0];
    primaryGroup.entries.push(entry);
    for (const file of entry.changedFiles) {
      primaryGroup.files.add(file);
    }

    for (const group of matchingGroups.slice(1)) {
      primaryGroup.entries.push(...group.entries);
      for (const file of group.files) {
        primaryGroup.files.add(file);
      }
      groups.splice(groups.indexOf(group), 1);
    }
  }

  return groups.map((group, index) => ({
    index: index + 1,
    entries: group.entries.sort((left, right) => new Date(left.measuredAt || 0) - new Date(right.measuredAt || 0)),
    files: [...group.files].sort(),
  }));
}

function getUnprotectedDirtyEntries(entries, protectedPaths) {
  const protectedMatches = getProtectedMatches(entries.map((entry) => entry.path), protectedPaths);
  const protectedSet = new Set(protectedMatches.map((entry) => entry.path));
  return entries.filter((entry) => !protectedSet.has(entry.path));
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
    state.session.automation.name = config.automation.name;
    state.session.automation.intervalMinutes = config.automation.interval_minutes;
    syncAutomationState(config, state);
    await saveState(this.repoRoot, state);

    return createStatusResponse(state, {
      action: preflight.ok ? 'initialized' : 'needs_evaluator_repair',
      message: preflight.ok
        ? 'Repo initialized for autoresearch.'
        : `Repo initialized, but the evaluator contract still needs repair: ${preflight.message}`,
      delegates,
      nextAction: preflight.ok ? 'start_or_resume' : 'repair_evaluator',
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
    const automationPlan = syncAutomationState(config, state);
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
      automationPlan,
    });
  }

  async setPolling(mode) {
    const config = normalizeConfig((await loadConfig(this.repoRoot)) ?? createDefaultConfig());
    config.polling.mode = mode;
    await writeConfig(this.repoRoot, config);

    const state = await loadState(this.repoRoot);
    state.session.pollingMode = mode;
    const automationPlan = syncAutomationState(config, state);
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'polling_updated',
      message: `Polling mode set to ${mode}.`,
      automationPlan,
    });
  }

  async bindAutomation({ id = '', name = '', status = 'active', intervalMinutes = null } = {}) {
    if (!id) {
      throw new Error('Automation id is required.');
    }

    const config = normalizeConfig((await loadConfig(this.repoRoot)) ?? createDefaultConfig());
    const state = await loadState(this.repoRoot);
    state.session.automation = {
      ...state.session.automation,
      id,
      name: name || state.session.automation.name || config.automation.name,
      status,
      intervalMinutes: intervalMinutes || state.session.automation.intervalMinutes || config.automation.interval_minutes,
      lastSyncedAt: nowIso(),
    };
    const automationPlan = syncAutomationState(config, state);
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'automation_bound',
      message: `Bound heartbeat automation ${id}.`,
      automationPlan,
    });
  }

  async clearAutomation(note = '') {
    const config = normalizeConfig((await loadConfig(this.repoRoot)) ?? createDefaultConfig());
    const state = await loadState(this.repoRoot);
    state.session.automation = {
      ...state.session.automation,
      id: '',
      status: 'idle',
      lastSyncedAt: nowIso(),
    };
    const automationPlan = syncAutomationState(config, state);
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'automation_cleared',
      message: note ? `Cleared heartbeat automation: ${note}` : 'Cleared heartbeat automation state.',
      automationPlan,
    });
  }

  async finalize({ label = '' } = {}) {
    const state = await loadState(this.repoRoot);
    if (state.activeExperiment) {
      throw new Error('Stop or resolve the active experiment before finalizing.');
    }
    if (!state.baseline?.commit) {
      throw new Error('A baseline commit is required before finalize can create review branches.');
    }

    const keptEntries = state.history
      .filter((entry) => entry.kind !== 'baseline' && entry.decision === 'kept' && entry.commit)
      .map((entry) => ({
        ...entry,
        changedFiles: getChangedFilesForCommit(this.repoRoot, entry.commit),
      }))
      .filter((entry) => entry.changedFiles.length > 0);

    if (!keptEntries.length) {
      throw new Error('No kept commits were found to finalize.');
    }

    const dirtyEntries = listStatusEntries(this.repoRoot);
    if (dirtyEntries.length) {
      throw new Error('Worktree must be clean before finalize can create review branches.');
    }

    const groups = groupKeptExperiments(keptEntries);
    const originalBranch = getCurrentBranch(this.repoRoot);
    const baseCommit = state.baseline.commit;
    const goalSlug = slugify(label || state.session.goal || state.session.lastGoal || 'finalized');
    const manifest = {
      generatedAt: nowIso(),
      baseCommit,
      sourceBranch: originalBranch,
      groups: [],
      failures: [],
    };

    for (const group of groups) {
      const branchName = uniqueBranchName(this.repoRoot, `autoresearch/finalized-${goalSlug}-${String(group.index).padStart(2, '0')}`);
      let created = false;
      try {
        createBranchAt(this.repoRoot, branchName, baseCommit);
        created = true;
        checkoutBranch(this.repoRoot, branchName);
        cherryPick(this.repoRoot, group.entries.map((entry) => entry.commit));
        manifest.groups.push({
          branch: branchName,
          commits: group.entries.map((entry) => entry.commit),
          files: group.files,
          notes: group.entries.map((entry) => entry.note || entry.summary || ''),
        });
      } catch (error) {
        abortCherryPick(this.repoRoot);
        manifest.failures.push({
          branch: branchName,
          commits: group.entries.map((entry) => entry.commit),
          files: group.files,
          error: error instanceof Error ? error.message : String(error),
        });
        if (created) {
          checkoutBranch(this.repoRoot, originalBranch);
          deleteBranch(this.repoRoot, branchName);
        }
        continue;
      } finally {
        if (getCurrentBranch(this.repoRoot) !== originalBranch) {
          checkoutBranch(this.repoRoot, originalBranch);
        }
      }
    }

    await writeJson(this.paths.finalizePath, manifest);
    await recordExperiment(this.repoRoot, {
      action: 'finalized',
      baseCommit,
      branches: manifest.groups.map((group) => group.branch),
      failures: manifest.failures.length,
    });

    const action = manifest.failures.length ? 'finalize_partial' : 'finalized';
    return createStatusResponse(state, {
      action,
      message: manifest.failures.length
        ? `Created ${manifest.groups.length} finalized branch(es) with ${manifest.failures.length} failure(s).`
        : `Created ${manifest.groups.length} finalized branch(es).`,
      finalize: manifest,
      nextAction: 'review_finalized_branches',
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
      nextAction: 'repair_evaluator',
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
      state.session.lastGoal = goal;
    }

    if (!state.setup.ready) {
      return createStatusResponse(state, {
        action: 'needs_evaluator_repair',
        message: state.setup.lastPreflightMessage || 'Evaluator must pass preflight before optimize can run.',
        nextAction: 'repair_evaluator',
      });
    }

    await refreshActiveExperiment(this.repoRoot, config, state);
    await persistBaselineIfNeeded(this.repoRoot, state);

    if (state.counters.total >= config.limits.max_iterations && !state.activeExperiment) {
      state.session.mode = 'idle';
      const automationPlan = syncAutomationState(config, state);
      await saveState(this.repoRoot, state);
      return createStatusResponse(state, {
        action: 'max_iterations_reached',
        message: `Reached the configured max iterations (${config.limits.max_iterations}). Reinitialize or raise the limit to continue.`,
        automationPlan,
        nextAction: 'stop',
      });
    }

    if (state.activeExperiment?.phase === 'benchmark_running') {
      const automationPlan = syncAutomationState(config, state);
      await saveState(this.repoRoot, state);
      return createStatusResponse(state, {
        action: 'benchmark_running',
        message: 'Benchmark is still running.',
        automationPlan,
        nextAction: 'wait_for_benchmark',
      });
    }

    if (state.activeExperiment?.phase === 'complete') {
      const automationPlan = syncAutomationState(config, state);
      return createStatusResponse(state, {
        action: state.activeExperiment.result?.recommendation === 'keep' ? 'recommended_keep' : 'recommended_discard',
        message: state.activeExperiment.result?.summary || 'Experiment completed.',
        automationPlan,
      });
    }

    if (!state.baseline) {
      const dirtyEntries = listStatusEntries(this.repoRoot);
      const nonProtectedEntries = getUnprotectedDirtyEntries(dirtyEntries, config.protected_paths);
      if (nonProtectedEntries.length) {
        const automationPlan = syncAutomationState(config, state);
        return createStatusResponse(state, {
          action: 'blocked_dirty_worktree',
          message: `Commit or revert product changes before the baseline run: ${nonProtectedEntries.map((entry) => entry.path).join(', ')}`,
          automationPlan,
          nextAction: 'clean_product_worktree',
        });
      }

      const goalText = goal || state.session.lastGoal || config.session.default_goal;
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
      const automationPlan = syncAutomationState(config, state);
      return createStatusResponse(state, {
        action: 'benchmark_running',
        message: 'Baseline benchmark started.',
        automationPlan,
        nextAction: 'wait_for_benchmark',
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
          goal: goal || state.session.lastGoal || config.session.default_goal,
          changedPaths: [],
          untrackedPaths: [],
        };
        state.session.goal = state.activeExperiment.goal;
        const automationPlan = syncAutomationState(config, state);
        await saveState(this.repoRoot, state);
        return createStatusResponse(state, {
          action: 'awaiting_changes',
          message: 'Make one focused change outside protected paths, then run $autoresearch again to evaluate it.',
          automationPlan,
          nextAction: 'make_change',
        });
      }

      state.activeExperiment = {
        id: nextExperimentId(state),
        kind: 'candidate',
        phase: 'awaiting_changes',
        metricName: config.metric.name,
        startedAt: nowIso(),
        startCommit: state.bestRun?.commit ?? getHeadCommit(this.repoRoot),
        goal: goal || state.session.lastGoal || config.session.default_goal,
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
        nextAction: 'repair_or_revert_protected_changes',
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
        verification: null,
        summary: error instanceof Error ? error.message : String(error),
        recommendation: 'discard',
      };
      appendHistoryEntry(state, {
        experimentId: state.activeExperiment.id,
        kind: state.activeExperiment.kind,
        goal: state.activeExperiment.goal,
        status: 'checks_failed',
        metricName: state.activeExperiment.metricName,
        metricValue: null,
        summary: state.activeExperiment.result.summary,
        secondaryMetrics: {},
        verification: null,
        recommendation: 'discard',
        decision: 'pending',
        startCommit: state.activeExperiment.startCommit,
        completedAt: state.activeExperiment.completedAt,
      });
      state.counters.total += 1;
      state.counters.checksFailed += 1;
      state.stats.confidence = computeConfidence(state);
      const automationPlan = syncAutomationState(config, state);
      await saveState(this.repoRoot, state);
      await recordExperiment(this.repoRoot, {
        experimentId: state.activeExperiment.id,
        action: 'checks_failed',
        summary: state.activeExperiment.result.summary,
      });
      return createStatusResponse(state, {
        action: 'recommended_discard',
        message: state.activeExperiment.result.summary,
        automationPlan,
      });
    }

    await startBenchmark(this.repoRoot, config, state, state.activeExperiment);
    const automationPlan = syncAutomationState(config, state);
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'benchmark_running',
      message: 'Benchmark started for the current candidate change.',
      automationPlan,
      nextAction: 'wait_for_benchmark',
    });
  }

  async keep(note = '') {
    const config = normalizeConfig((await loadConfig(this.repoRoot)) ?? createDefaultConfig());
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

    updateHistoryEntry(state, state.activeExperiment.id, {
      decision: 'kept',
      note: note || state.activeExperiment.result.summary || 'kept',
      commit,
    });
    state.bestRun = {
      experimentId: state.activeExperiment.id,
      metricName: state.activeExperiment.metricName,
      metricValue: state.activeExperiment.result.metricValue,
      verification: state.activeExperiment.result?.verification ?? null,
      commit,
      note: note || state.activeExperiment.result.summary || 'kept',
      measuredAt: nowIso(),
    };
    state.stats.confidence = computeConfidence(state);
    state.session.mode = 'optimize';
    state.activeExperiment = null;
    const automationPlan = syncAutomationState(config, state);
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
      automationPlan,
      nextAction: 'start_or_resume',
    });
  }

  async discard(reason = '') {
    const config = normalizeConfig((await loadConfig(this.repoRoot)) ?? createDefaultConfig());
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

    updateHistoryEntry(state, state.activeExperiment.id, {
      decision: 'discarded',
      note: reason || state.activeExperiment.result?.summary || 'discarded',
    });
    state.counters.discarded += 1;
    await recordExperiment(this.repoRoot, {
      action: 'discarded',
      reason: reason || state.activeExperiment.result?.summary || 'not kept',
      experimentId: state.activeExperiment.id,
    });
    state.activeExperiment = null;
    state.session.mode = 'optimize';
    const automationPlan = syncAutomationState(config, state);
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'discarded',
      message: 'Discarded the current experiment and restored the worktree.',
      automationPlan,
      nextAction: 'start_or_resume',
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
    const automationPlan = syncAutomationState(config, state);
    await saveState(this.repoRoot, state);
    return createStatusResponse(state, {
      action: 'stopped',
      message: 'Stopped the active experiment.',
      automationPlan,
      nextAction: 'start_or_resume',
    });
  }
}

function configMetric(state) {
  return state.bestRun?.metricName ?? state.baseline?.metricName ?? 'metric';
}
