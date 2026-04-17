import test from 'node:test';
import assert from 'node:assert/strict';

import { decideSmartRoute } from '../packages/core/router.js';

test('smart router chooses init when the repo is not initialized', () => {
  assert.equal(decideSmartRoute({ initialized: false, activeExperiment: null }), 'init');
});

test('smart router chooses status when an experiment is active', () => {
  assert.equal(
    decideSmartRoute({ initialized: true, activeExperiment: { phase: 'benchmark_running' } }),
    'status',
  );
});

test('smart router chooses optimize when initialized and idle', () => {
  assert.equal(decideSmartRoute({ initialized: true, activeExperiment: null }), 'optimize');
});
