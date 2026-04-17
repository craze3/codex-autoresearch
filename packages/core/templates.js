import path from 'node:path';

import { getTemplatePath } from './paths.js';
import { readText } from './utils.js';

function replaceAll(template, replacements) {
  return Object.entries(replacements).reduce(
    (output, [key, value]) => output.replaceAll(`__${key}__`, value),
    template,
  );
}

export async function renderBenchmarkTemplate({ benchmarkDelegate, metricName, metricDirection }) {
  const template = await readText(getTemplatePath('benchmark.sh'));
  return replaceAll(template, {
    BENCHMARK_DELEGATE: benchmarkDelegate,
    METRIC_NAME: metricName,
    METRIC_DIRECTION: metricDirection,
  });
}

export async function renderChecksTemplate({ checksDelegate }) {
  const template = await readText(getTemplatePath('checks.sh'));
  return replaceAll(template, {
    CHECKS_DELEGATE: checksDelegate,
  });
}

export async function renderPlaybookTemplate({ benchmarkDelegate, checksDelegate, playbookDelegate }) {
  const template = await readText(getTemplatePath('playbook.md'));
  const display = (value) => (value ? `\`${value}\`` : '_none detected_');
  return replaceAll(template, {
    BENCHMARK_DELEGATE_DISPLAY: display(benchmarkDelegate),
    CHECKS_DELEGATE_DISPLAY: display(checksDelegate),
    PLAYBOOK_DELEGATE_DISPLAY: display(playbookDelegate),
  });
}

export function shellPath(relativePath) {
  return relativePath.split(path.sep).join('/');
}
