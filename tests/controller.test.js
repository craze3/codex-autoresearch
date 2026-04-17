import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { AutoresearchController } from '../packages/core/controller.js';
import { createReadyAdapter, createTempRepo, waitForControllerAction } from './helpers.js';
import { getRepoPaths } from '../packages/core/paths.js';
import { loadState, saveState } from '../packages/core/state.js';
import { branchExists, getCurrentBranch, getHeadCommit } from '../packages/core/git.js';
import { readText } from '../packages/core/utils.js';
import { writeConfig } from '../packages/core/config.js';

test('status reports initialized idle repos', async () => {
  const repoRoot = await createTempRepo();
  await createReadyAdapter(repoRoot);
  const controller = new AutoresearchController(repoRoot);
  const status = await controller.status();
  assert.equal(status.initialized, true);
  assert.equal(status.action, 'idle');
});

test('start blocks protected-path edits in optimize mode', async () => {
  const repoRoot = await createTempRepo();
  await createReadyAdapter(repoRoot);
  const paths = getRepoPaths(repoRoot);
  const state = await loadState(repoRoot);
  state.baseline = {
    metricName: 'score',
    metricValue: 10,
    measuredAt: new Date().toISOString(),
    commit: getHeadCommit(repoRoot),
  };
  state.bestRun = {
    experimentId: 'baseline',
    metricName: 'score',
    metricValue: 10,
    commit: getHeadCommit(repoRoot),
    note: 'baseline',
    measuredAt: new Date().toISOString(),
  };
  await saveState(repoRoot, state);
  await fs.writeFile(paths.playbookPath, 'changed\n', 'utf8');

  const controller = new AutoresearchController(repoRoot);
  const result = await controller.start({ goal: 'Improve this repo' });

  assert.equal(result.action, 'blocked_protected_paths');
  assert.match(result.message, /Protected paths were modified/);
});

test('controller supports baseline, keep, and discard through a real fixture lifecycle', async () => {
  const repoRoot = await createTempRepo();
  await createReadyAdapter(repoRoot);
  const controller = new AutoresearchController(repoRoot);

  const baselineStart = await controller.start({ goal: 'Improve the fixture' });
  assert.equal(baselineStart.action, 'benchmark_running');
  assert.equal(baselineStart.automationPlan.desired, true);

  const baselineDone = await waitForControllerAction(controller, 'idle');
  assert.equal(baselineDone.state.baseline.metricValue, 10);
  assert.equal(baselineDone.state.bestRun.metricValue, 10);

  const awaiting = await controller.start({ goal: 'Improve the fixture' });
  assert.equal(awaiting.action, 'awaiting_changes');

  await fs.writeFile(path.join(repoRoot, 'target.txt'), 'better\n', 'utf8');
  await fs.writeFile(path.join(repoRoot, '.codex-autoresearch/state/fixture-score.txt'), '7\n', 'utf8');

  const keepRun = await controller.start({ goal: 'Improve the fixture' });
  assert.equal(keepRun.action, 'benchmark_running');

  const keepReady = await waitForControllerAction(controller, 'recommended_keep');
  assert.equal(keepReady.state.activeExperiment.result.metricValue, 7);
  assert.equal(keepReady.state.activeExperiment.result.recommendation, 'keep');

  const kept = await controller.keep('fixture improvement');
  assert.equal(kept.action, 'kept');
  const afterKeep = await controller.status();
  assert.equal(afterKeep.state.bestRun.metricValue, 7);

  const awaitingAfterKeep = await controller.start({ goal: 'Improve the fixture' });
  assert.equal(awaitingAfterKeep.action, 'awaiting_changes');

  await fs.writeFile(path.join(repoRoot, 'target.txt'), 'worse\n', 'utf8');
  await fs.writeFile(path.join(repoRoot, '.codex-autoresearch/state/fixture-score.txt'), '11\n', 'utf8');

  const discardRun = await controller.start({ goal: 'Improve the fixture' });
  assert.equal(discardRun.action, 'benchmark_running');

  const discardReady = await waitForControllerAction(controller, 'recommended_discard');
  assert.equal(discardReady.state.activeExperiment.result.recommendation, 'discard');

  const discarded = await controller.discard('fixture regression');
  assert.equal(discarded.action, 'discarded');
  assert.equal(await readText(path.join(repoRoot, 'target.txt')), 'better\n');

  const finalState = await loadState(repoRoot);
  assert.equal(finalState.counters.kept, 1);
  assert.equal(finalState.counters.discarded, 1);
  assert.equal(finalState.bestRun.metricValue, 7);
  assert.equal(finalState.stats.confidence >= 3, true);
  assert.equal(finalState.history.some((entry) => entry.decision === 'kept'), true);
  assert.equal(finalState.history.some((entry) => entry.decision === 'discarded'), true);
});

test('equal primary metrics use verification weighted score as a keep tie-breaker', async () => {
  const repoRoot = await createTempRepo();
  await createReadyAdapter(repoRoot);
  const controller = new AutoresearchController(repoRoot);

  await controller.start({ goal: 'Verifier tie-break fixture' });
  const baselineDone = await waitForControllerAction(controller, 'idle');
  assert.equal(baselineDone.state.baseline.metricValue, 10);
  assert.equal(baselineDone.state.bestRun.verification.weightedScore, 4);

  await controller.start({ goal: 'Verifier tie-break fixture' });
  await fs.writeFile(path.join(repoRoot, 'target.txt'), 'same metric, better verifier\n', 'utf8');
  await fs.writeFile(path.join(repoRoot, '.codex-autoresearch/state/fixture-score.txt'), '10\n', 'utf8');
  await fs.writeFile(
    path.join(repoRoot, '.codex-autoresearch/state/fixture-verification.json'),
    '{"rubric_score":6,"weighted_score":5.2,"score_logprobs":{"5":0.2,"6":0.5,"7":0.3}}\n',
    'utf8',
  );

  await controller.start({ goal: 'Verifier tie-break fixture' });
  const ready = await waitForControllerAction(controller, 'recommended_keep');
  assert.equal(ready.state.activeExperiment.result.metricValue, 10);
  assert.equal(ready.state.activeExperiment.result.verification.weightedScore, 5.2);

  const kept = await controller.keep('verifier tie break');
  assert.equal(kept.state.bestRun.metricValue, 10);
  assert.equal(kept.state.bestRun.verification.weightedScore, 5.2);
});

test('controller stops launching new runs when max iterations is reached', async () => {
  const repoRoot = await createTempRepo();
  const { config } = await createReadyAdapter(repoRoot);
  config.limits.max_iterations = 1;
  await writeConfig(repoRoot, config);

  const controller = new AutoresearchController(repoRoot);
  await controller.start({ goal: 'One shot only' });
  const baselineDone = await waitForControllerAction(controller, 'idle');
  assert.equal(baselineDone.state.baseline.metricValue, 10);

  const blocked = await controller.start({ goal: 'Should not continue' });
  assert.equal(blocked.action, 'max_iterations_reached');
});

test('controller can bind and clear heartbeat automation metadata', async () => {
  const repoRoot = await createTempRepo();
  await createReadyAdapter(repoRoot);
  const controller = new AutoresearchController(repoRoot);

  const bound = await controller.bindAutomation({
    id: 'auto-123',
    name: 'Autoresearch Watch',
    status: 'active',
    intervalMinutes: 3,
  });
  assert.equal(bound.action, 'automation_bound');
  assert.equal(bound.state.session.automation.id, 'auto-123');
  assert.equal(bound.state.session.automation.status, 'cleanup_needed');
  assert.equal(bound.automationPlan.action, 'delete_or_pause');

  const cleared = await controller.clearAutomation('user disabled polling');
  assert.equal(cleared.action, 'automation_cleared');
  assert.equal(cleared.state.session.automation.id, '');
  assert.equal(cleared.state.session.automation.status, 'idle');
});

test('finalize creates lightweight review branches from kept commits', async () => {
  const repoRoot = await createTempRepo();
  await createReadyAdapter(repoRoot);
  const controller = new AutoresearchController(repoRoot);

  await controller.start({ goal: 'Finalize fixture' });
  await waitForControllerAction(controller, 'idle');

  await controller.start({ goal: 'Finalize fixture' });
  await fs.writeFile(path.join(repoRoot, 'target.txt'), 'first win\n', 'utf8');
  await fs.writeFile(path.join(repoRoot, '.codex-autoresearch/state/fixture-score.txt'), '7\n', 'utf8');
  await controller.start({ goal: 'Finalize fixture' });
  await waitForControllerAction(controller, 'recommended_keep');
  await controller.keep('first fixture win');

  await controller.start({ goal: 'Finalize fixture' });
  await fs.writeFile(path.join(repoRoot, 'other.txt'), 'second win\n', 'utf8');
  await fs.writeFile(path.join(repoRoot, '.codex-autoresearch/state/fixture-score.txt'), '6\n', 'utf8');
  await controller.start({ goal: 'Finalize fixture' });
  await waitForControllerAction(controller, 'recommended_keep');
  await controller.keep('second fixture win');

  const originalBranch = getCurrentBranch(repoRoot);
  const finalized = await controller.finalize({ label: 'fixture' });
  assert.equal(finalized.action, 'finalized');
  assert.equal(finalized.finalize.groups.length, 2);
  assert.equal(getCurrentBranch(repoRoot), originalBranch);
  for (const group of finalized.finalize.groups) {
    assert.equal(branchExists(repoRoot, group.branch), true);
  }
});
