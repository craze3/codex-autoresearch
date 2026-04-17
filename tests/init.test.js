import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { AutoresearchController } from '../packages/core/controller.js';
import { getRepoPaths } from '../packages/core/paths.js';
import { createTempRepo } from './helpers.js';
import { readText } from '../packages/core/utils.js';
import { loadConfig } from '../packages/core/config.js';

test('init scaffolds the hidden adapter contract', async () => {
  const repoRoot = await createTempRepo();
  const controller = new AutoresearchController(repoRoot);
  const result = await controller.init();
  const paths = getRepoPaths(repoRoot);

  assert.equal(result.initialized, true);
  assert.equal(await readText(paths.benchmarkPath).then(Boolean), true);
  assert.equal(await readText(paths.checksPath).then(Boolean), true);
  assert.equal(await readText(paths.playbookPath).then(Boolean), true);
  assert.ok((await loadConfig(repoRoot)).benchmark.command.includes('.codex-autoresearch/benchmark.sh'));
});

test('init detects existing autoresearch delegates', async () => {
  const repoRoot = await createTempRepo();
  const controller = new AutoresearchController(repoRoot);
  await readText(path.join(repoRoot, 'README.md'));
  await import('node:fs/promises').then(({ writeFile }) => writeFile(path.join(repoRoot, 'autoresearch.sh'), '#!/usr/bin/env bash\n'));
  await import('node:fs/promises').then(({ writeFile }) => writeFile(path.join(repoRoot, 'autoresearch.checks.sh'), '#!/usr/bin/env bash\n'));
  await import('node:fs/promises').then(({ writeFile }) => writeFile(path.join(repoRoot, 'autoresearch.md'), '# Existing\n'));
  const result = await controller.init();

  assert.equal(result.delegates.benchmark, 'autoresearch.sh');
  assert.equal(result.delegates.checks, 'autoresearch.checks.sh');
  assert.equal(result.delegates.playbook, 'autoresearch.md');
});
