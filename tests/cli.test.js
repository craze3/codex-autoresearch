import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { createReadyAdapter, createTempRepo } from './helpers.js';

const cliPath = path.resolve('bin/codex-autoresearch.js');

test('CLI status emits structured JSON for initialized repos', async () => {
  const repoRoot = await createTempRepo();
  await createReadyAdapter(repoRoot);

  const result = spawnSync('node', [cliPath, 'status', '--repo', repoRoot, '--json'], {
    cwd: path.resolve('.'),
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.initialized, true);
  assert.equal(payload.action, 'idle');
  assert.equal(typeof payload.summaryLine, 'string');
});
