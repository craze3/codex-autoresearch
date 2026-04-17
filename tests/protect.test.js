import test from 'node:test';
import assert from 'node:assert/strict';

import { getProtectedMatches } from '../packages/core/protect.js';

test('protected path matching finds control-plane edits', () => {
  const matches = getProtectedMatches(
    ['.codex-autoresearch/config.toml', 'src/index.ts'],
    ['.codex-autoresearch/**'],
  );

  assert.deepEqual(matches, [
    {
      path: '.codex-autoresearch/config.toml',
      glob: '.codex-autoresearch/**',
    },
  ]);
});
