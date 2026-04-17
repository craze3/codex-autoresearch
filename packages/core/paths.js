import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ADAPTER_DIR = '.codex-autoresearch';

const moduleFile = fileURLToPath(import.meta.url);
const moduleDir = path.dirname(moduleFile);
export const pluginRoot = path.resolve(moduleDir, '..', '..');

export function getRepoPaths(repoRoot) {
  const adapterRoot = path.join(repoRoot, ADAPTER_DIR);
  const stateRoot = path.join(adapterRoot, 'state');

  return {
    repoRoot,
    adapterRoot,
    stateRoot,
    configPath: path.join(adapterRoot, 'config.toml'),
    benchmarkPath: path.join(adapterRoot, 'benchmark.sh'),
    checksPath: path.join(adapterRoot, 'checks.sh'),
    playbookPath: path.join(adapterRoot, 'playbook.md'),
    adapterGitignorePath: path.join(adapterRoot, '.gitignore'),
    latestStatePath: path.join(stateRoot, 'latest.json'),
    experimentsPath: path.join(stateRoot, 'experiments.jsonl'),
    summaryPath: path.join(stateRoot, 'latest-summary.json'),
    finalizePath: path.join(stateRoot, 'finalize.json'),
  };
}

export function getTemplatePath(name) {
  return path.join(pluginRoot, 'templates', 'repo-adapter', name);
}
