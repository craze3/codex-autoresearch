import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

import { AutoresearchController } from '../packages/core/controller.js';
import { createReadyAdapter, createTempRepo } from './helpers.js';
import { getRepoPaths } from '../packages/core/paths.js';
import { loadState, saveState } from '../packages/core/state.js';
import { getHeadCommit } from '../packages/core/git.js';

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
