#!/usr/bin/env node
import path from 'node:path';

import { AutoresearchController } from '../packages/core/index.js';

const HELP_TEXT = `codex-autoresearch

Usage:
  codex-autoresearch <command> [options]

Commands:
  init                     Initialize the current repo for autoresearch
  start                    Start or resume autoresearch
  status                   Show current status
  stop                     Stop the active experiment
  keep                     Keep the completed winning experiment
  discard                  Discard the current experiment
  set-polling <mode>       Set polling mode: auto | on | off
  bind-automation          Persist a heartbeat automation id in controller state
  clear-automation         Clear stored heartbeat automation metadata
  finalize                 Create lightweight review branches from kept commits
  repair-evaluator         Enter evaluator repair mode
  serve-mcp                Run the bundled MCP server

Options:
  --repo <path>            Repo root (defaults to current working directory)
  --goal <text>            Optimization goal for start
  --polling <mode>         Polling override for start
  --id <value>             Automation id for bind-automation
  --name <text>            Automation name for bind-automation
  --status <text>          Automation status for bind-automation
  --interval <minutes>     Automation interval for bind-automation
  --label <text>           Label for finalize branch names
  --note <text>            Note for keep
  --reason <text>          Reason for discard or repair-evaluator
  --json                   Print full JSON result
  -h, --help               Show this help
`;

function parseArgs(argv) {
  const parsed = {
    command: '',
    positionals: [],
    flags: {},
  };

  const args = [...argv];
  parsed.command = args.shift() || '';

  while (args.length) {
    const current = args.shift();
    if (!current) {
      continue;
    }
    if (current === '--json' || current === '--help' || current === '-h') {
      parsed.flags[current.replace(/^-+/, '')] = true;
      continue;
    }
    if (current.startsWith('--')) {
      parsed.flags[current.slice(2)] = args.shift() ?? '';
      continue;
    }
    parsed.positionals.push(current);
  }

  return parsed;
}

function getRepoRoot(flags) {
  return path.resolve(flags.repo || process.cwd());
}

function printResult(result, asJson) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  const lines = [result.summaryLine || 'ok'];
  if (result.message) {
    lines.push(result.message);
  }
  if (result.nextAction) {
    lines.push(`next: ${result.nextAction}`);
  }
  if (result.automationPlan?.desired) {
    lines.push(`automation: ${result.automationPlan.name} every ${result.automationPlan.intervalMinutes} min`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const command = parsed.command;
  const flags = parsed.flags;

  if (!command || flags.help || command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(HELP_TEXT);
    return;
  }

  if (command === 'serve-mcp') {
    await import('../mcp/server.js');
    return;
  }

  const controller = new AutoresearchController(getRepoRoot(flags));
  let result;

  switch (command) {
    case 'init':
      result = await controller.init();
      break;
    case 'start':
      result = await controller.start({
        goal: flags.goal || parsed.positionals.join(' '),
        pollingMode: flags.polling || '',
      });
      break;
    case 'status':
      result = await controller.status();
      break;
    case 'stop':
      result = await controller.stop();
      break;
    case 'keep':
      result = await controller.keep(flags.note || parsed.positionals.join(' '));
      break;
    case 'discard':
      result = await controller.discard(flags.reason || parsed.positionals.join(' '));
      break;
    case 'set-polling':
      result = await controller.setPolling(parsed.positionals[0] || flags.mode || flags.polling || 'auto');
      break;
    case 'repair-evaluator':
      result = await controller.repairEvaluator(flags.reason || parsed.positionals.join(' '));
      break;
    case 'bind-automation':
      result = await controller.bindAutomation({
        id: flags.id || '',
        name: flags.name || '',
        status: flags.status || 'active',
        intervalMinutes: flags.interval ? Number(flags.interval) : null,
      });
      break;
    case 'clear-automation':
      result = await controller.clearAutomation(flags.note || flags.reason || parsed.positionals.join(' '));
      break;
    case 'finalize':
      result = await controller.finalize({
        label: flags.label || parsed.positionals.join(' '),
      });
      break;
    default:
      process.stderr.write(`Unknown command: ${command}\n\n${HELP_TEXT}`);
      process.exitCode = 1;
      return;
  }

  printResult(result, Boolean(flags.json));
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exitCode = 1;
});
