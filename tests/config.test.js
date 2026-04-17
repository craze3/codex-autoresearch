import test from 'node:test';
import assert from 'node:assert/strict';

import { createDefaultConfig, normalizeConfig } from '../packages/core/config.js';
import { parseToml, stringifyToml } from '../packages/core/toml.js';

test('config roundtrips through TOML', () => {
  const config = normalizeConfig(createDefaultConfig());
  const parsed = parseToml(stringifyToml(config));
  assert.deepEqual(parsed.metric, config.metric);
  assert.deepEqual(parsed.polling, config.polling);
  assert.deepEqual(parsed.automation, config.automation);
  assert.deepEqual(parsed.limits, config.limits);
  assert.deepEqual(parsed.protected_paths, config.protected_paths);
});
